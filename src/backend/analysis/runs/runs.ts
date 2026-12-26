// Gives the work of the analysis to agents and takes in what they hand in (docs/modules/analysis/runs.md).
//
// - **A run** is one go of an agent at the sources that wait: it takes up to so many of them, and no other run takes those meanwhile. A
//   source is cut into **pieces** when it is taken; a piece goes through the steps of its stream, each a **work** given to one agent.
// - **The database decides**, not this process: who has a piece and what is done are rows that can be there once only. So a kill at any point
//   leaves a work given and not handed in, or one that was being written, and either is gone on with.
// - **A run ends** when its agent says so, when that agent's session ends, or when nothing was heard of it for `SILENT_MS`. What it had given
//   out and did not get back is stopped, and given out anew by the next run.
// - **Tries.** What an agent gives up is not given again in the same run; after `TRIES` goes without success it is failed until the user says so.
// - **Read is what is done.** `read_through` moves when all the pieces of a source are done, so one that leaves Done or fails in the middle goes on from there.

import type { JsonValue } from "pomade-kit/protocol";
import type { DatabaseSync } from "node:sqlite";

import type { Stream } from "../../../shared/analysis.ts";
import { ALL_THAT_WAIT, RUN_LIMIT, RUN_LIMIT_MAX, type AskParams, type Asked, type Assignment, type Failed, type HandInAnswer, type HandInParams, type NextAnswer, type RunStarted, type SourceRef, type StartRunParams, type WorkAnswer } from "../../../shared/analysis-runs.ts";
import type { Spent } from "../../../shared/usage-by-day.ts";
import { inTransaction, type AnalysisDatabase } from "../database.ts";
import { IN_LAST_READING } from "./again.ts";
import { NO_FAILURE, pieceOf, progressIn, progressOf, row, rows, run as execute, runOf, setProgress, sourceKey, workOf, type ProgressRow, type RunRow, type WorkRow } from "./rows.ts";
import type { Accepted, Candidate, PieceRow, SourceDef, StepContext, StepDef, StreamDef } from "./streams.ts";

/** How often a step is tried. */
export const TRIES = 3;
/** No step takes an agent this long. */
export const SILENT_MS = 2 * 60 * 60_000;
/** How long `next` looks for a source that is worth an agent; past it the caller asks again. */
const LOOK_MS = 30_000;
const NOTIFY_MS = 150;
/** How long after a run it is still tried to learn what its agents spent. */
const SPENT_WITHIN_MS = 7 * 24 * 60 * 60_000;
const GONE = "its agent was gone before it handed anything in";

/** What was asked for cannot be done; the message says why, for the agent or the user. */
export class RunError extends Error {
  readonly code: "unknown" | "not-now" | "invalid";
  constructor(code: RunError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

export interface AnalysisRunsOptions {
  database: AnalysisDatabase;
  streams: readonly StreamDef[];
  /** What the sub-agents of a session spent on works, by the works' ids. */
  spentOnWork: (session: string, works: readonly number[]) => Promise<ReadonlyMap<number, Spent>>;
  /** The `SKILL.md` of a step's skill; `null`: there is none. */
  skillPath: (skill: string) => string | null;
  now: () => Date;
  log: (line: string) => void;
}

/** What a run over some streams would find now. */
export interface Outlook {
  /** Those it would take. */
  streams: Stream[];
  /** Those that cannot run now. */
  left: RunStarted["left"];
  /** Sources it could take. */
  waiting: number;
  /** Runs that go on and take the same streams. */
  running: { run: number; startedAt: string }[];
  /** The last run that took any of them; 0: none. */
  last: number;
}

export interface AnalysisRuns {
  readonly streams: readonly StreamDef[];
  start(params: Omit<StartRunParams, "tabId">): Promise<Omit<RunStarted, "skillNotes">>;
  /** `named`: as in `start`, and it fails as that does when none can run. */
  outlook(named?: readonly Stream[]): Promise<Outlook>;
  next(run: number): Promise<NextAnswer>;
  work(work: number): Promise<WorkAnswer>;
  handIn(params: HandInParams): Promise<HandInAnswer>;
  fail(work: number, reason: string): Failed;
  end(run: number): void;
  ask(params: AskParams): Promise<Asked>;
  /** Try again what failed. */
  retry(params: AskParams): Asked;
  /** The session `id` has ended: a run it led has too. */
  sessionEnded(id: string): void;
  /** What waits for a stream: due by itself, asked for, or left in the middle. */
  due(def: StreamDef): Promise<Due[]>;
  /** Go on with what the last backend left. */
  resume(): Promise<void>;
  /** Something the reads tell of changed; also called by those who change it elsewhere. */
  changed(): void;
  onChange(listener: () => void): () => void;
  stop(): void;
}

export interface Due {
  source: SourceRef;
  stream: Stream;
  def: SourceDef;
  candidate: Candidate;
  progress: ProgressRow | null;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The version of a source is settled for a stream: nothing of it is left to read. */
const isSettled = (progress: ProgressRow | null, version: string): boolean => progress !== null && progress.version === version && (progress.state === "read" || progress.state === "skipped");

export function createAnalysisRuns({ database, streams, spentOnWork, skillPath, now, log }: AnalysisRunsOptions): AnalysisRuns {
  const listeners = new Set<() => void>();
  let notifyTimer: NodeJS.Timeout | null = null;
  let stopped = false;
  const changed = (): void => {
    if (stopped) return;
    notifyTimer ??= setTimeout(() => {
      notifyTimer = null;
      for (const listener of listeners) listener();
    }, NOTIFY_MS);
  };
  const change = <T>(work: (db: DatabaseSync) => T): T => {
    const result = database.use((db) => inTransaction(db, () => work(db)));
    changed();
    return result;
  };

  const defOf = (stream: Stream): StreamDef => {
    const def = streams.find((one) => one.stream === stream);
    if (def === undefined) throw new RunError("invalid", `The app has no steps for the stream ${stream}; it has ${streams.map((one) => one.stream).join(", ")}`);
    return def;
  };
  const stepOf = (stream: Stream, name: string): StepDef => {
    const step = defOf(stream).steps.find((one) => one.step === name);
    if (step === undefined) throw new RunError("not-now", `The stream ${stream} has no step ${name} any more`);
    return step;
  };
  const sourceDef = (def: StreamDef, { kind }: SourceRef): SourceDef | undefined => def.sources.find((one) => one.kind === kind);

  /** One after another: several agents ask at the same time, and taking a source takes a while. */
  let taking: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const done = taking.then(work, work);
    taking = done.catch(() => undefined);
    return done;
  };

  // ── Rows with their meaning ──────────────────────────────────────────────

  const runIn = (db: DatabaseSync, id: number): RunRow => {
    const found = row(db, "SELECT * FROM runs WHERE id = ?", id);
    if (found === undefined) throw new RunError("unknown", `There is no run ${id}`);
    return runOf(found);
  };
  const workIn = (db: DatabaseSync, id: number): { work: WorkRow; piece: PieceRow; run: RunRow } => {
    const found = row(db, "SELECT * FROM work WHERE id = ?", id);
    if (found === undefined) throw new RunError("unknown", `There is no work ${id}`);
    const work = workOf(found);
    return { work, piece: pieceOf(row(db, "SELECT * FROM pieces WHERE id = ?", work.piece) ?? {}), run: runIn(db, work.run) };
  };
  const heard = (db: DatabaseSync, id: number): void => void execute(db, "UPDATE runs SET heard_at = ? WHERE id = ? AND ended_at IS NULL", now().toISOString(), id);

  /** A go at a step came to nothing. `givenUp`: the agent said so, and this run does not try it again. */
  const count = (db: DatabaseSync, piece: PieceRow, run: number, failure: string, givenUp: boolean): Failed => {
    const attempts = piece.attempts + 1;
    const final = attempts >= TRIES;
    execute(db, "UPDATE pieces SET attempts = ?, failure = ?, failed = ?, failed_run = coalesce(?, failed_run) WHERE id = ?", attempts, failure, Number(final), givenUp ? run : null, piece.id);
    return { final };
  };

  const endRun = (db: DatabaseSync, id: number, how: "ended" | "closed" | "silent"): void => {
    const at = now().toISOString();
    if (execute(db, "UPDATE runs SET ended_at = ?, ended_how = ? WHERE id = ? AND ended_at IS NULL", at, how, id).changes === 0) return;
    // One that is being written is gone on with here: its agent has done its part.
    for (const work of rows(db, "SELECT * FROM work WHERE run = ? AND state = 'given'", id).map(workOf)) {
      execute(db, "UPDATE work SET state = 'stopped', ended_at = ?, failure = ? WHERE id = ?", at, GONE, work.id);
      count(db, workIn(db, work.id).piece, id, GONE, false);
    }
  };
  const ended = (ids: readonly number[]): void => {
    for (const id of ids) void learnSpent(id);
  };
  const endSilent = (): void => {
    const before = new Date(now().getTime() - SILENT_MS).toISOString();
    const silent = database.use((db) => rows(db, "SELECT id FROM runs WHERE ended_at IS NULL AND heard_at < ?", before).map(({ id }) => Number(id)));
    if (silent.length === 0) return;
    change((db) => silent.forEach((id) => endRun(db, id, "silent")));
    ended(silent);
  };

  /** What the agents of a run spent, from their transcripts. */
  const learnSpent = async (id: number): Promise<void> => {
    try {
      const { session, works } = database.use((db) => ({ session: runIn(db, id).session, works: rows(db, "SELECT id FROM work WHERE run = ? AND spent IS NULL", id).map((r) => Number(r.id)) }));
      if (session === null || works.length === 0) return;
      const spent = await spentOnWork(session, works);
      if (spent.size > 0 && !stopped) change((db) => spent.forEach((one, work) => execute(db, "UPDATE work SET spent = ? WHERE id = ?", JSON.stringify(one), work)));
    } catch (err) {
      log(`analysis: it is not known what the agents of run ${id} spent: ${message(err)}`);
    }
  };

  // ── What waits ───────────────────────────────────────────────────────────

  const due = async (def: StreamDef): Promise<Due[]> => {
    const found = (await Promise.all(def.sources.map(async (from) => (await from.candidates(def.stream)).map((candidate) => ({ from, candidate }))))).flat();
    const progress = database.use((db) => new Map(rows(db, "SELECT * FROM progress WHERE stream = ?", def.stream).map(progressOf).map((one) => [sourceKey(one.source), one])));
    return found.flatMap(({ from, candidate }): Due[] => {
      const source = { kind: from.kind, id: candidate.id };
      const its = progress.get(sourceKey(source)) ?? null;
      const wanted = candidate.readyAt !== null || its?.askedAt != null;
      if (!wanted || its?.failed === true || (its?.askedAt == null && isSettled(its, candidate.version))) return [];
      return [{ source, stream: def.stream, def: from, candidate, progress: its }];
    });
  };

  /** Asked for first, then what was begun, then what waits longest. */
  const rank = ({ progress }: Due): number => (progress?.askedAt != null ? 0 : progress?.state === "open" ? 1 : 2);

  type Waiting = Map<Stream, Due[]>;
  const waitingFor = async (run: RunRow): Promise<Waiting> => {
    const waiting: Waiting = new Map();
    const only = run.only === null ? null : new Set(run.only.map(sourceKey));
    for (const stream of run.streams) {
      const all = await due(defOf(stream));
      waiting.set(stream, only === null ? all : all.filter(({ source }) => only.has(sourceKey(source))));
    }
    return waiting;
  };
  /** Its pieces that can still be done are left. */
  const hasLeft = (db: DatabaseSync, { kind, id }: SourceRef, stream: Stream, run: number): boolean =>
    row(db, "SELECT 1 FROM pieces WHERE source_kind = ? AND source_id = ? AND stream = ? AND step IS NOT NULL AND failed = 0 AND (failed_run IS NULL OR failed_run <> ?) LIMIT 1", kind, id, stream, run) !== undefined;

  /** The sources a run can take, the next one first, each with what of it waits. */
  const pick = (run: RunRow, waiting: Waiting): Due[][] =>
    database.use((db) => {
      const taken = new Set(rows(db, "SELECT s.* FROM run_sources s JOIN runs r ON r.id = s.run WHERE r.ended_at IS NULL").map((r) => `${String(r.source_kind)} ${String(r.source_id)}`));
      const own = new Set(rows(db, "SELECT * FROM run_sources WHERE run = ?", run.id).map((r) => `${String(r.source_kind)} ${String(r.source_id)}`));
      const bySource = new Map<string, Due[]>();
      for (const [stream, all] of waiting) {
        for (const one of all) {
          const key = sourceKey(one.source);
          if (taken.has(key) || own.has(key) || one.progress?.failedRun === run.id) continue;
          if (one.progress?.state === "open" && !hasLeft(db, one.source, stream, run.id)) continue;
          bySource.set(key, [...(bySource.get(key) ?? []), one]);
        }
      }
      const order = (some: Due[]): [number, string] => [Math.min(...some.map(rank)), some[0]?.candidate.readyAt ?? ""];
      return [...bySource.values()].sort((a, b) => {
        const [x, y] = [order(a), order(b)];
        return x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0);
      });
    });

  /** Read what is new of a source for a stream and cut it into pieces; the rows to write. */
  const open = async (run: RunRow, { source, stream, def, candidate, progress }: Due): Promise<(db: DatabaseSync) => boolean> => {
    if (progress?.state === "open") return () => true;
    const from = def.whole === true ? 0 : (progress?.readThrough ?? 0);
    const at = now();
    try {
      const { version } = candidate;
      const read = await def.text(source.id, stream, from, { version });
      if (read.pieces.length === 0) {
        return (db) => (setProgress(db, source, stream, { ...NO_FAILURE, state: "read", version, reason: null, read_through: read.through, read_at: at.toISOString(), asked_at: null }, at), false);
      }
      if (read.skip !== undefined && progress?.askedAt == null) {
        const { skip } = read;
        return (db) => (setProgress(db, source, stream, { ...NO_FAILURE, state: "skipped", version, reason: skip }, at), false);
      }
      return (db) => {
        const first = defOf(stream).steps[0].step;
        const last = Number(row(db, "SELECT coalesce(max(number), 0) AS n FROM pieces WHERE source_kind = ? AND source_id = ? AND stream = ?", source.kind, source.id, stream)?.n);
        for (const [i, piece] of read.pieces.entries()) {
          execute(
            db,
            "INSERT INTO pieces (source_kind, source_id, stream, number, read_from, read_through, rules, version, part, parts, line_from, line_through, tokens, step, made_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            source.kind, source.id, stream, last + i + 1, from, read.through, read.rules, version, i + 1, read.pieces.length, piece.from, piece.through, piece.tokens, first, at.toISOString(),
          );
        }
        setProgress(db, source, stream, { ...NO_FAILURE, state: "open", version, reason: null }, at);
        return true;
      };
    } catch (err) {
      const attempts = (progress?.attempts ?? 0) + 1;
      return (db) => (setProgress(db, source, stream, { attempts, failed_run: run.id, failure: message(err), failed: Number(attempts >= TRIES) }, at), false);
    }
  };

  /** Take the next source into a run; false: there is none, or the run has its fill. */
  const take = async (run: RunRow): Promise<boolean> => {
    const has = database.use((db) => Number(row(db, "SELECT count(*) AS n FROM run_sources WHERE run = ?", run.id)?.n));
    if (run.most !== null && has >= run.most) return false;
    const [some] = pick(run, await waitingFor(run));
    if (some === undefined) return false;
    const opened: ((db: DatabaseSync) => boolean)[] = [];
    for (const one of some) opened.push(await open(run, one));
    change((db) => {
      const work = opened.map((write) => write(db)).some(Boolean);
      const [{ source }] = some as [Due];
      if (work) execute(db, "INSERT INTO run_sources (run, source_kind, source_id, taken_at) VALUES (?, ?, ?, ?)", run.id, source.kind, source.id, now().toISOString());
    });
    return true;
  };

  // ── Giving out ───────────────────────────────────────────────────────────

  const assignmentOf = (work: number, piece: PieceRow, step: string): Assignment => {
    const { skill } = stepOf(piece.stream, step);
    return {
      work,
      stream: piece.stream,
      step,
      skill,
      skillPath: skillPath(skill),
      source: piece.source,
      piece: { number: piece.number, part: piece.part, parts: piece.parts, from: piece.from, through: piece.through, tokens: piece.tokens },
    };
  };

  /** Give a piece of the run's sources to its agent. `ready`: the sources that may be read now. `wait`: one is only held up by another run. */
  const give = (db: DatabaseSync, run: RunRow, ready: ReadonlySet<string>): Assignment | "wait" | null => {
    const left = rows(
      db,
      `SELECT p.* FROM pieces p JOIN run_sources s ON s.run = ?1 AND s.source_kind = p.source_kind AND s.source_id = p.source_id
       WHERE p.step IS NOT NULL AND p.failed = 0 AND (p.failed_run IS NULL OR p.failed_run <> ?1)
         AND NOT EXISTS (SELECT 1 FROM work w WHERE w.piece = p.id AND w.state IN ('given', 'writing'))
       ORDER BY s.taken_at, p.number`,
      run.id,
    )
      .map(pieceOf)
      .filter((piece) => run.streams.includes(piece.stream) && ready.has(`${piece.stream} ${sourceKey(piece.source)}`));
    const at = (piece: PieceRow): number => defOf(piece.stream).steps.findIndex(({ step }) => step === piece.step);
    // What is nearest to its end first.
    left.sort((a, b) => at(b) - at(a));
    let wait = false;
    for (const piece of left) {
      const step = piece.step ?? "";
      if (stepOf(piece.stream, step).oneAtATime === true) {
        if (row(db, "SELECT 1 FROM work w JOIN pieces p ON p.id = w.piece WHERE p.stream = ? AND w.step = ? AND w.state IN ('given', 'writing') LIMIT 1", piece.stream, step) !== undefined) {
          wait = true;
          continue;
        }
        if (row(db, "SELECT 1 FROM pieces WHERE source_kind = ? AND source_id = ? AND stream = ? AND number < ? AND step IS NOT NULL AND failed = 0 LIMIT 1", piece.source.kind, piece.source.id, piece.stream, piece.number) !== undefined) continue;
      }
      const { id } = execute(db, "INSERT INTO work (piece, step, run, state, given_at) VALUES (?, ?, ?, 'given', ?)", piece.id, step, run.id, now().toISOString());
      return assignmentOf(id, piece, step);
    }
    return wait ? "wait" : null;
  };

  const next = async (id: number): Promise<NextAnswer> => {
    const run = change((db) => {
      heard(db, id);
      return runIn(db, id);
    });
    endSilent();
    if (run.endedAt !== null) throw new RunError("not-now", `Run ${id} is over; start another one`);
    await finishWriting();
    const until = Date.now() + LOOK_MS;
    const runningIn = (db: DatabaseSync): number => Number(row(db, "SELECT count(*) AS n FROM work WHERE run = ? AND state IN ('given', 'writing')", id)?.n);
    for (;;) {
      const ready = new Set([...(await waitingFor(run))].flatMap(([stream, all]) => all.map(({ source }) => `${stream} ${sourceKey(source)}`)));
      const given = change((db) => give(db, run, ready));
      if (given !== null && given !== "wait") return { assignment: given, running: database.use(runningIn), then: "do" };
      if (await take(run)) {
        if (Date.now() < until) continue;
        return { assignment: null, running: database.use(runningIn), then: "again" };
      }
      const running = database.use(runningIn);
      return { assignment: null, running, then: running > 0 || given === "wait" ? "wait" : "end" };
    }
  };

  // ── Taking in ────────────────────────────────────────────────────────────

  const contextOf = ({ work, piece, run }: { work: WorkRow; piece: PieceRow; run: RunRow }): StepContext => ({
    work: work.id,
    piece,
    database,
    options: run.options,
    now: now(),
    async text() {
      const def = sourceDef(defOf(piece.stream), piece.source);
      if (def === undefined) throw new RunError("not-now", `The stream ${piece.stream} reads no ${piece.source.kind} any more`);
      const { version, source: { id } } = piece;
      const whole = await def.text(id, piece.stream, piece.readFrom, { version, through: piece.readThrough });
      const same = whole.rules === piece.rules && whole.pieces.length === piece.parts ? whole.pieces[piece.part - 1] : undefined;
      if (same !== undefined && same.from === piece.from && same.through === piece.through) return same.text;
      // The app cuts texts in another way since: its lines, however they are cut now.
      return (await def.text(id, piece.stream, piece.from - 1, { version, through: piece.through })).pieces.map((one) => one.text).join("");
    },
  });

  /** Who has the piece of a work that is not given any more, when somebody has it or had it since. */
  const takenSince = (db: DatabaseSync, { work, piece }: { work: WorkRow; piece: PieceRow }): boolean =>
    piece.step !== work.step || row(db, "SELECT 1 FROM work WHERE piece = ? AND step = ? AND id > ? LIMIT 1", piece.id, work.step, work.id) !== undefined;

  /** End a step with its result, and the reading of the source with its last piece. */
  const finish = (db: DatabaseSync, id: number, accepted: Pick<Accepted, "keep" | "over">): void => {
    const { work, piece } = workIn(db, id);
    const at = now();
    if (work.state === "done") return;
    accepted.keep?.(db);
    execute(db, "UPDATE work SET state = 'done', ended_at = ?, failure = NULL, result = NULL WHERE id = ?", at.toISOString(), id);
    const { steps } = defOf(piece.stream);
    const step = accepted.over === true ? null : (steps[steps.findIndex((one) => one.step === work.step) + 1]?.step ?? null);
    execute(db, "UPDATE pieces SET step = ?, attempts = 0, failed_run = NULL, failure = NULL, failed = 0, done_at = ? WHERE id = ?", step, step === null ? at.toISOString() : null, piece.id);
    const { kind, id: source } = piece.source;
    const all = row(db, `SELECT count(p.step) AS n, max(p.read_through) AS through FROM pieces p WHERE p.source_kind = ? AND p.source_id = ? AND p.stream = ? AND ${IN_LAST_READING}`, kind, source, piece.stream);
    if (step === null && all?.n === 0) setProgress(db, piece.source, piece.stream, { ...NO_FAILURE, state: "read", read_through: Number(all.through), read_at: at.toISOString(), asked_at: null }, at);
  };

  /** Works being written by this process. */
  const writing = new Set<number>();
  const write = async (id: number, what: JsonValue): Promise<HandInAnswer> => {
    const held = database.use((db) => workIn(db, id));
    const step = stepOf(held.piece.stream, held.work.step);
    if (step.write === undefined) throw new Error(`the step ${step.step} writes nothing`);
    writing.add(id);
    try {
      const done = await step.write(contextOf(held), what);
      if (!done.ok) {
        // What it was written into changed since it was checked: it is the agent's again.
        change((db) => execute(db, "UPDATE work SET state = 'given', result = NULL WHERE id = ? AND state = 'writing'", id));
        return done;
      }
      change((db) => finish(db, id, done.value));
      return { ok: true, told: done.value.told ?? {} };
    } finally {
      writing.delete(id);
    }
  };
  /** Go on with what was being written when a backend was killed, or could not be written then. */
  const finishWriting = async (): Promise<void> => {
    const left = database.use((db) => rows(db, "SELECT * FROM work WHERE state = 'writing'").map(workOf)).filter(({ id }) => !writing.has(id));
    for (const { id, result } of left) {
      if (writing.has(id)) continue;
      try {
        const done = await write(id, JSON.parse(result ?? "null") as JsonValue);
        if (done.ok) continue;
        const problem = "problems" in done ? done.problems.join("; ") : done.gone;
        change((db) => {
          const { piece, run } = workIn(db, id);
          execute(db, "UPDATE work SET state = 'stopped', ended_at = ?, failure = ? WHERE id = ? AND state = 'given'", now().toISOString(), problem, id);
          count(db, piece, run.id, problem, false);
        });
      } catch (err) {
        log(`analysis: the result of work ${id} is not written yet: ${message(err)}`);
      }
    }
  };

  const handIn = async ({ work: id, result, skill }: HandInParams): Promise<HandInAnswer> => {
    const held = change((db): ReturnType<typeof workIn> | HandInAnswer => {
      const found = workIn(db, id);
      const { work, run } = found;
      heard(db, run.id);
      if (work.state === "done" || work.state === "writing") return { ok: true, already: true, told: {} };
      if (work.state !== "given") {
        if (work.state === "failed" || takenSince(db, found)) return { ok: false, gone: `Work ${id} is not yours any more: ${work.state === "failed" ? "it was given up" : "nothing was heard of you, and it was given to another agent"}. Nothing was kept` };
        // Late, and nobody else began: it counts after all.
        execute(db, "UPDATE work SET state = 'given', ended_at = NULL, failure = NULL WHERE id = ?", id);
      }
      if (skill !== undefined) execute(db, "UPDATE work SET skill = ? WHERE id = ?", skill, id);
      return found;
    });
    if ("ok" in held) return held;
    const late = (): void => {
      // Its run is over, so nobody would ever give it out again.
      if (held.run.endedAt !== null) change((db) => execute(db, "UPDATE work SET state = 'stopped', ended_at = ?, failure = ? WHERE id = ? AND state = 'given'", now().toISOString(), GONE, id));
    };
    try {
      const checked = await stepOf(held.piece.stream, held.work.step).accept(contextOf(held), result);
      if (!checked.ok) {
        late();
        return checked;
      }
      const { value } = checked;
      const mine = change((db) => {
        // It may have been taken from its agent while it was checked.
        const found = workIn(db, id);
        if (found.work.state === "done" || found.work.state === "writing") return "before";
        if (found.work.state !== "given" && takenSince(db, found)) return "gone";
        if (value.write === undefined) finish(db, id, value);
        else execute(db, "UPDATE work SET state = 'writing', ended_at = NULL, failure = NULL, result = ? WHERE id = ?", JSON.stringify(value.write), id);
        return "mine";
      });
      if (mine === "before") return { ok: true, already: true, told: {} };
      if (mine === "gone") return { ok: false, gone: `Work ${id} was given to another agent meanwhile. Nothing was kept` };
      if (value.write === undefined) return { ok: true, told: value.told ?? {} };
      let written: HandInAnswer;
      try {
        written = await write(id, value.write);
      } catch (err) {
        // The result is kept, and `finishWriting` goes on with it.
        log(`analysis: the result of work ${id} is not written yet: ${message(err)}`);
        return { ok: true, told: { notWrittenYet: message(err) } };
      }
      if (!written.ok) late();
      return written;
    } catch (err) {
      late();
      throw err;
    }
  };

  // ── The user's ───────────────────────────────────────────────────────────

  const streamsFor = (source: SourceRef, among: readonly StreamDef[]): StreamDef[] => among.filter((def) => sourceDef(def, source) !== undefined);
  /** The streams of a usual run, or those that are named. */
  const defsFor = (named: readonly Stream[] | undefined): StreamDef[] => (named === undefined ? streams.filter((def) => def.alone !== true) : [...new Set(named)].map(defOf));
  const clear = (db: DatabaseSync, source: SourceRef, stream: Stream): boolean => {
    const pieces = execute(db, "UPDATE pieces SET attempts = 0, failed_run = NULL, failure = NULL, failed = 0 WHERE source_kind = ? AND source_id = ? AND stream = ? AND attempts > 0", source.kind, source.id, stream).changes;
    const failed = (progressIn(db, source, stream)?.attempts ?? 0) > 0;
    if (failed) setProgress(db, source, stream, NO_FAILURE, now());
    return pieces > 0 || failed;
  };

  const ask = async ({ sources, streams: named }: AskParams): Promise<Asked> => {
    const answer: Asked["sources"] = [];
    for (const source of sources) {
      const asked: Stream[] = [];
      const left: { stream: Stream; why: string }[] = [];
      for (const def of streamsFor(source, defsFor(named))) {
        const from = sourceDef(def, source);
        const why = (await from?.ask(source.id, def.stream)) ?? null;
        const candidate = why === null ? (await from?.candidates(def.stream))?.find(({ id }) => id === source.id) : undefined;
        const progress = database.use((db) => progressIn(db, source, def.stream));
        if (why !== null) left.push({ stream: def.stream, why });
        else if (candidate !== undefined && progress?.state === "read" && progress.version === candidate.version) left.push({ stream: def.stream, why: "it was read to its end, and nothing is new since" });
        else {
          change((db) => {
            clear(db, source, def.stream);
            setProgress(db, source, def.stream, { asked_at: now().toISOString() }, now());
          });
          asked.push(def.stream);
        }
      }
      const why = left.length > 0 ? left.map((one) => `${one.stream}: ${one.why}`).join("; ") : `no stream reads a ${source.kind}`;
      answer.push(asked.length === 0 ? { source, asked, why } : { source, asked, why: null, ...(left.length === 0 ? {} : { left }) });
    }
    return { sources: answer };
  };

  /** The streams a run over `named` can take now, and those that cannot run. One that was named is wanted, not only whatever can run. */
  const ready = async (named: readonly Stream[] | undefined): Promise<{ defs: StreamDef[]; left: RunStarted["left"] }> => {
    const defs: StreamDef[] = [];
    const left: RunStarted["left"] = [];
    for (const def of defsFor(named)) {
      const why = (await def.blocked?.()) ?? null;
      if (why === null) defs.push(def);
      else left.push({ stream: def.stream, why });
    }
    const [first] = left;
    if (first !== undefined && (named !== undefined || defs.length === 0)) throw new RunError("not-now", first.why);
    return { defs, left };
  };

  return {
    streams,
    due,

    async outlook(named) {
      const { defs, left } = await ready(named);
      endSilent();
      const its = defs.map(({ stream }) => stream);
      const wanted = defsFor(named).map(({ stream }) => stream);
      const same = database.use((db) => rows(db, "SELECT * FROM runs ORDER BY id DESC").map(runOf)).filter((run) => run.streams.some((stream) => wanted.includes(stream)));
      // As a run that is not there yet would find it.
      const run: RunRow = { id: 0, session: null, streams: its, options: {}, only: null, most: 1, startedAt: "", heardAt: "", endedAt: null };
      return { streams: its, left, waiting: pick(run, await waitingFor(run)).length, running: same.filter(({ endedAt }) => endedAt === null).map(({ id, startedAt }) => ({ run: id, startedAt })), last: same[0]?.id ?? 0 };
    },
    changed,
    ask,
    next: (id) => inTurn(() => next(id)),
    handIn,

    async start({ limit, sources, streams: named, options = {}, session }) {
      const wanted = defsFor(named);
      const apart = wanted.find((def) => def.alone === true);
      if (apart !== undefined && wanted.length > 1) throw new RunError("invalid", `The stream ${apart.stream} runs apart: start a run with only that stream`);
      for (const def of wanted) {
        const wrong = def.wrongOptions?.(options) ?? null;
        if (wrong !== null) throw new RunError("invalid", wrong);
      }
      const { defs, left } = await ready(named);
      // One that runs apart covers all there is since its last run.
      const most = limit ?? (apart === undefined ? RUN_LIMIT : RUN_LIMIT_MAX);
      if (sources !== undefined) {
        const { sources: asked } = await ask({ sources, streams: defs.map(({ stream }) => stream) });
        if (asked.every(({ why }) => why !== null)) throw new RunError("not-now", asked.map(({ source, why }) => `${source.kind} ${source.id}: ${why ?? ""}`).join("\n"));
      }
      endSilent();
      const { id, before } = change((db) => {
        // An agent leads one run at a time.
        const old = session === undefined ? [] : rows(db, "SELECT id FROM runs WHERE session = ? AND ended_at IS NULL", session).map((r) => Number(r.id));
        for (const one of old) endRun(db, one, "ended");
        const at = now().toISOString();
        const made = execute(db, "INSERT INTO runs (session, streams, options, only_sources, most, started_at, heard_at) VALUES (?, ?, ?, ?, ?, ?, ?)", session ?? null, JSON.stringify(defs.map(({ stream }) => stream)), JSON.stringify(options), sources === undefined ? null : JSON.stringify(sources), most === ALL_THAT_WAIT ? null : most, at, at);
        return { id: made.id, before: old };
      });
      ended(before);
      const run = database.use((db) => runIn(db, id));
      const waiting = pick(run, await waitingFor(run)).flatMap(([one]) => (one === undefined ? [] : [one.source]));
      // What becomes due from now on is for the next run: a run over all would else go on for as long as sessions become Done.
      if (most === ALL_THAT_WAIT && sources === undefined) change((db) => execute(db, "UPDATE runs SET only_sources = ? WHERE id = ?", JSON.stringify(waiting), id));
      return { run: id, streams: run.streams, limit: most, waiting: waiting.length, left, options: run.options };
    },

    async work(id) {
      const held = change((db) => {
        const found = workIn(db, id);
        heard(db, found.run.id);
        return found;
      });
      const { work, piece, run } = held;
      if (work.state !== "given") throw new RunError("not-now", `Work ${id} is not given to anyone now (${work.state})`);
      const { material, files } = await stepOf(piece.stream, work.step).material(contextOf(held));
      return { assignment: assignmentOf(id, piece, work.step), options: run.options, material, files };
    },

    fail(id, reason) {
      return change((db) => {
        const { work, piece, run } = workIn(db, id);
        heard(db, run.id);
        if (work.state !== "given") throw new RunError("not-now", `Work ${id} is not given to anyone now (${work.state})`);
        execute(db, "UPDATE work SET state = 'failed', ended_at = ?, failure = ? WHERE id = ?", now().toISOString(), reason, id);
        return count(db, piece, run.id, reason, true);
      });
    },

    end(id) {
      change((db) => {
        runIn(db, id);
        endRun(db, id, "ended");
      });
      ended([id]);
    },

    retry({ sources, streams: named }) {
      return {
        sources: sources.map((source) => {
          const again = change((db) => streamsFor(source, named === undefined ? streams : defsFor(named)).filter(({ stream }) => clear(db, source, stream)).map(({ stream }) => stream));
          return { source, asked: again, why: again.length > 0 ? null : "nothing of it failed" };
        }),
      };
    },

    sessionEnded(id) {
      const led = database.use((db) => rows(db, "SELECT id FROM runs WHERE session = ? AND ended_at IS NULL", id).map((r) => Number(r.id)));
      if (led.length === 0) return;
      change((db) => led.forEach((one) => endRun(db, one, "closed")));
      ended(led);
    },

    async resume() {
      endSilent();
      await finishWriting();
      const since = new Date(now().getTime() - SPENT_WITHIN_MS).toISOString();
      ended(database.use((db) => rows(db, "SELECT DISTINCT r.id FROM runs r JOIN work w ON w.run = r.id WHERE r.ended_at > ? AND r.session IS NOT NULL AND w.spent IS NULL", since).map((r) => Number(r.id))));
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      stopped = true;
      if (notifyTimer !== null) clearTimeout(notifyTimer);
    },
  };
}
