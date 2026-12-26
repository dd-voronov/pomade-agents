// What there is to see of the analysis: the list of what waits, runs, is read, failed or was skipped, and all that came of one source.

import type { DatabaseSync } from "node:sqlite";

import type { SessionFacts, Stream } from "../../../shared/analysis.ts";
import {
  SOURCE_STATES,
  type AnalysisGlance,
  type AnalysisList,
  type AnalysisListParams,
  type AnalysisResults,
  type KnowledgeFind,
  type ListItem,
  type RunTold,
  type SourceKind,
  type SourceRef,
  type SourceState,
  type StepTold,
  type StreamState,
} from "../../../shared/analysis-runs.ts";
import type { TokenTotals } from "../../../shared/sessions.ts";
import type { Spent } from "../../../shared/usage-by-day.ts";
import type { AnalysisDatabase } from "../database.ts";
import { suggestionsOf } from "../work/suggestions.ts";
import { READING, readingShown, readingsOf } from "./again.ts";
import type { GraphNow } from "./graph-now.ts";
import { languageFindOf, markOf, parsed, pieceOf, progressOf, row, rows, runOf, sourceKey, text, type ProgressRow } from "./rows.ts";
import { RunError, type AnalysisRuns, type Due } from "./runs.ts";
import type { Counts, PieceRow } from "./streams.ts";

const LIST_MAX = 200;

export interface ReadsOptions {
  database: AnalysisDatabase;
  runs: AnalysisRuns;
  /** What to call a source and where it belongs. */
  about: (source: SourceRef) => { title: string | null; project: string | null };
  /** What a session spent from one time to another, its sub-agents included; `null`: not known. */
  spentBetween: (session: string, from: string, to: string) => Spent | null;
  /** What the graph in `folder` has of finds now; `null`: it is not the one the settings name, or cannot be read. */
  known: (folder: string) => Promise<GraphNow | null>;
  since: () => string;
  now: () => Date;
}

export interface AnalysisReads {
  list(params: AnalysisListParams): Promise<Omit<AnalysisList, "skillNotes" | "next">>;
  results(source: SourceRef): Promise<AnalysisResults>;
  glance(source: SourceRef): Promise<Omit<AnalysisGlance, "next">>;
  /** The last run of a stream, and one of it that goes on. */
  runsOf(stream: Stream): { lastRun: RunTold | null; running: RunTold | null };
}

export function sumSpent(all: readonly Spent[]): Spent | null {
  if (all.length === 0) return null;
  const tokens: TokenTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let costUsd: number | null = 0;
  for (const spent of all) {
    for (const key of Object.keys(tokens) as (keyof TokenTotals)[]) tokens[key] += spent.tokens[key];
    costUsd = costUsd === null || spent.costUsd === null ? null : costUsd + spent.costUsd;
  }
  return { tokens, costUsd };
}

function bySource<T extends { source: SourceRef }>(all: readonly T[]): Map<string, T[]> {
  const found = new Map<string, T[]>();
  for (const one of all) found.set(sourceKey(one.source), [...(found.get(sourceKey(one.source)) ?? []), one]);
  return found;
}

interface Known {
  progress: ProgressRow[];
  pieces: PieceRow[];
  /** Live works, by piece. */
  live: Map<number, string>;
  spent: Map<string, Spent[]>;
  counts: Map<string, Counts>;
  due: Map<string, Due>;
  /** Those a run that goes on has begun with and has more to give out of. */
  goingOn: ReadonlySet<string>;
}

export function createAnalysisReads({ database, runs, about, spentBetween, known: graphOf, since, now }: ReadsOptions): AnalysisReads {
  const dueNow = async (): Promise<Map<string, Due>> => {
    // What runs apart waits for nobody until it is asked for or begun.
    const all = (await Promise.all(runs.streams.map(async (def) => (await runs.due(def)).filter(({ progress }) => def.alone !== true || progress?.askedAt != null || progress?.state === "open")))).flat();
    return new Map(all.map((one) => [`${one.stream} ${sourceKey(one.source)}`, one]));
  };

  const look = (db: DatabaseSync, due: Map<string, Due>, only: SourceRef | null): Known => {
    const where = only === null ? "" : "AND p.source_kind = ? AND p.source_id = ?";
    const its = only === null ? [] : [only.kind, only.id];
    const spent = new Map<string, Spent[]>();
    for (const r of rows(db, `SELECT p.source_kind, p.source_id, w.spent FROM work w JOIN pieces p ON p.id = w.piece WHERE w.spent IS NOT NULL ${where}`, ...its)) {
      const key = `${String(r.source_kind)} ${String(r.source_id)}`;
      const one = parsed<Spent>(r.spent);
      if (one !== null) spent.set(key, [...(spent.get(key) ?? []), one]);
    }
    const kinds = new Set(runs.streams.flatMap((def) => def.sources.map(({ kind }) => ({ def, kind }))));
    return {
      progress: rows(db, `SELECT * FROM progress p WHERE 1 ${where}`, ...its).map(progressOf),
      pieces: rows(db, `SELECT * FROM pieces p WHERE p.step IS NOT NULL ${where} ORDER BY p.number`, ...its).map(pieceOf),
      live: new Map(rows(db, "SELECT piece, step FROM work WHERE state IN ('given', 'writing')").map((r) => [Number(r.piece), String(r.step)])),
      spent,
      counts: new Map([...kinds].map(({ def, kind }) => [`${def.stream} ${kind}`, def.counts(db, kind)])),
      due,
      goingOn: new Set(
        rows(
          db,
          `SELECT DISTINCT p.source_kind, p.source_id FROM pieces p JOIN run_sources s ON s.source_kind = p.source_kind AND s.source_id = p.source_id JOIN runs r ON r.id = s.run
           WHERE r.ended_at IS NULL AND EXISTS (SELECT 1 FROM json_each(r.streams) WHERE value = p.stream) AND p.step IS NOT NULL AND p.failed = 0 AND (p.failed_run IS NULL OR p.failed_run <> r.id)
             AND EXISTS (SELECT 1 FROM work w JOIN pieces b ON b.id = w.piece WHERE w.run = r.id AND b.source_kind = p.source_kind AND b.source_id = p.source_id) ${where}`,
          ...its,
        ).map((r) => `${String(r.source_kind)} ${String(r.source_id)}`),
      ),
    };
  };

  /** `null`: there is nothing to tell of the stream. */
  const stateOf = (known: Known, source: SourceRef, stream: Stream, progress: ProgressRow | undefined, pieces: readonly PieceRow[]): StreamState | null => {
    const due = known.due.get(`${stream} ${sourceKey(source)}`);
    if (progress === undefined && due === undefined) return null;
    const base = { stream, readAt: progress?.readAt ?? null, counts: known.counts.get(`${stream} ${source.kind}`)?.get(source.id) ?? {} };
    const at = (piece: PieceRow): Pick<StreamState, "step" | "piece"> => ({ ...(piece.step === null ? {} : { step: piece.step }), piece: { part: piece.part, parts: piece.parts } });
    const tried = (one: { attempts: number; failure: string | null } | undefined): Pick<StreamState, "attempts" | "reason"> => (one === undefined || one.attempts === 0 ? {} : { attempts: one.attempts, ...(one.failure === null ? {} : { reason: one.failure }) });
    const running = pieces.find(({ id }) => known.live.has(id));
    if (running !== undefined) return { ...base, state: "running", ...at(running) };
    const failed = pieces.find((piece) => piece.failed);
    if (failed !== undefined) return { ...base, state: "failed", ...at(failed), ...tried(failed) };
    if (progress?.failed === true) return { ...base, state: "failed", ...tried(progress) };
    const [left] = pieces;
    if (left !== undefined) return { ...base, state: "waiting", ...at(left), ...tried(left), ...(due === undefined ? { reason: source.kind === "document" ? "its file is gone: the rest is read when it is back" : "it is not Done any more, or its project is switched off for this stream: the rest is read when that changes" } : {}) };
    if (due !== undefined) return { ...base, state: "waiting", ...tried(progress) };
    if (progress?.state === "skipped") return { ...base, state: "skipped", ...(progress.reason === null ? {} : { reason: progress.reason }) };
    return progress?.readAt == null ? null : { ...base, state: "analysed" };
  };

  const shownIn = (db: DatabaseSync, source: SourceRef): AnalysisResults["shown"] =>
    Object.fromEntries(
      runs.streams.flatMap(({ stream }) => {
        const reading = readingShown(db, source, stream);
        return reading === null ? [] : [[stream, reading]];
      }),
    );

  const itemOf = (known: Known, source: SourceRef, progress: readonly ProgressRow[], pieces: readonly PieceRow[]): ListItem | null => {
    const streams = runs.streams.flatMap(({ stream }) => stateOf(known, source, stream, progress.find((one) => one.stream === stream), pieces.filter((piece) => piece.stream === stream)) ?? []);
    const facts = progress.find(({ stream }) => stream === "facts");
    // That the facts are counted is no news; that they could not be is.
    if (facts?.failed === true) streams.push({ stream: "facts", state: "failed", ...(facts.failure === null ? {} : { reason: facts.failure }), attempts: facts.attempts, readAt: facts.readAt, counts: {} });
    if (streams.length === 0) return null;
    const waits = runs.streams.flatMap(({ stream }) => known.due.get(`${stream} ${sourceKey(source)}`) ?? []);
    const state = SOURCE_STATES.find((one) => streams.some((stream) => stream.state === one)) ?? "waiting";
    // Facts are counted again with every copy, which changes nothing of what was found.
    const changedAt = progress.filter(({ stream, failed }) => stream !== "facts" || failed).map(({ updatedAt }) => updatedAt).sort().at(-1) ?? null;
    return {
      source,
      ...about(source),
      state,
      asked: progress.some(({ askedAt }) => askedAt !== null),
      ...(known.goingOn.has(sourceKey(source)) ? { goesOn: true as const } : {}),
      at: state === "waiting" ? (waits[0]?.candidate.readyAt ?? changedAt) : changedAt,
      streams,
      spent: sumSpent(known.spent.get(sourceKey(source)) ?? []),
    };
  };

  const runTold = (db: DatabaseSync, r: Record<string, unknown>): RunTold => {
    const { id, session, streams, options, startedAt, endedAt } = runOf(r);
    const failed = Number(row(db, "SELECT count(DISTINCT p.source_kind || ' ' || p.source_id) AS n FROM work w JOIN pieces p ON p.id = w.piece WHERE w.run = ? AND w.state = 'failed'", id)?.n);
    const works = new Map(rows(db, "SELECT CASE state WHEN 'writing' THEN 'given' ELSE state END AS state, count(*) AS n FROM work WHERE run = ? GROUP BY 1", id).map((one) => [String(one.state), Number(one.n)]));
    return {
      run: id,
      session,
      streams,
      options,
      startedAt,
      endedAt,
      endedHow: text(r.ended_how) as RunTold["endedHow"],
      sources: Object.fromEntries(rows(db, "SELECT source_kind, count(*) AS n FROM run_sources WHERE run = ? GROUP BY source_kind", id).map((one) => [String(one.source_kind), Number(one.n)])),
      ...(failed === 0 ? {} : { failedSources: failed }),
      steps: { done: works.get("done") ?? 0, failed: works.get("failed") ?? 0, stopped: works.get("stopped") ?? 0, running: works.get("given") ?? 0 },
      spent: session === null ? null : spentBetween(session, startedAt, endedAt ?? now().toISOString()),
    };
  };

  /** Whether a run reads sources of one of `kinds`. */
  const reads = ({ streams }: RunTold, kinds: readonly SourceKind[]): boolean => runs.streams.some((def) => streams.includes(def.stream) && def.sources.some(({ kind }) => kinds.includes(kind)));

  const lastOf = (db: DatabaseSync, kinds: readonly SourceKind[] | undefined): RunTold | null => {
    const wanted = runs.streams.filter((def) => kinds === undefined || def.sources.some(({ kind }) => kinds.includes(kind))).map(({ stream }) => stream);
    const last = row(db, "SELECT * FROM runs WHERE EXISTS (SELECT 1 FROM json_each(streams) WHERE value IN (SELECT value FROM json_each(?))) ORDER BY id DESC LIMIT 1", JSON.stringify(wanted));
    return last === undefined ? null : runTold(db, last);
  };

  return {
    async list({ states, kinds, limit = LIST_MAX }) {
      const due = await dueNow();
      return database.use((db): Omit<AnalysisList, "skillNotes" | "next"> => {
        const known = look(db, due, null);
        const sources = new Map<string, SourceRef>();
        const progress = bySource(known.progress);
        const pieces = bySource(known.pieces);
        for (const { source } of [...known.progress, ...due.values()]) if (kinds?.includes(source.kind) !== false) sources.set(sourceKey(source), source);
        const items = [...sources].flatMap(([key, source]) => itemOf(known, source, progress.get(key) ?? [], pieces.get(key) ?? []) ?? []);
        const totals = Object.fromEntries(SOURCE_STATES.map((state) => [state, items.filter((item) => item.state === state).length])) as Record<SourceState, number>;
        const order = (item: ListItem): number => SOURCE_STATES.indexOf(item.state);
        items.sort((a, b) => {
          if (a.state !== b.state) return order(a) - order(b);
          if (a.state === "waiting" && a.asked !== b.asked) return a.asked ? -1 : 1;
          const [x, y] = [a.at ?? "", b.at ?? ""];
          return (x < y ? -1 : x > y ? 1 : 0) * (a.state === "waiting" ? 1 : -1);
        });
        return {
          totals,
          lastRun: lastOf(db, kinds),
          running: rows(db, "SELECT * FROM runs WHERE ended_at IS NULL ORDER BY id DESC")
            .map((r) => runTold(db, r))
            .filter((run) => kinds === undefined || reads(run, kinds)),
          items: items.filter((item) => states === undefined || states.includes(item.state)).slice(0, limit),
          since: since(),
        };
      });
    },

    runsOf(stream) {
      return database.use((db) => {
        const [last] = rows(db, "SELECT * FROM runs WHERE EXISTS (SELECT 1 FROM json_each(streams) WHERE value = ?) ORDER BY id DESC LIMIT 1", stream);
        const [live] = rows(db, "SELECT * FROM runs WHERE ended_at IS NULL AND EXISTS (SELECT 1 FROM json_each(streams) WHERE value = ?) ORDER BY id DESC LIMIT 1", stream);
        return { lastRun: last === undefined ? null : runTold(db, last), running: live === undefined ? null : runTold(db, live) };
      });
    },

    async results(source) {
      const due = await dueNow();
      const folders = new Map<number, string>();
      const results = database.use((db): AnalysisResults => {
        const known = look(db, due, source);
        const item = itemOf(known, source, known.progress, known.pieces);
        const facts = source.kind !== "session" ? null : parsed<SessionFacts>(row(db, "SELECT details FROM session_facts WHERE session = ?", source.id)?.details);
        if (item === null && facts === null) throw new RunError("unknown", `Nothing is known of the ${source.kind} ${source.id} in the analysis`);
        return {
          item: item ?? { source, ...about(source), state: "analysed", asked: false, at: null, streams: [], spent: null },
          facts,
          readings: readingsOf(db, source),
          shown: shownIn(db, source),
          knowledge: rows(
            db,
            `SELECT f.*, p.number, ${READING} AS reading, m.note, m.marked_at FROM finds f JOIN pieces p ON p.id = f.piece
             LEFT JOIN marks m ON (m.kind = 'knowledge' AND m.id = CAST(f.id AS TEXT)) OR (m.kind = 'signal' AND m.id = f.signal AND m.graph = f.graph)
             WHERE p.source_kind = ? AND p.source_id = ? ORDER BY p.number, f.id`,
            source.kind,
            source.id,
          ).map(
            (r): KnowledgeFind => {
              if (r.graph !== null) folders.set(Number(r.id), String(r.graph));
              return {
                id: Number(r.id),
                piece: Number(r.number),
                reading: Number(r.reading),
                find: String(r.find),
                type: String(r.type),
                text: String(r.text),
                quote: String(r.quote),
                line: Number(r.line),
                saidAt: text(r.said_at),
                decision: text(r.decision) as KnowledgeFind["decision"],
                decisionReason: text(r.decision_reason),
                sameAs: text(r.same_as),
                verdict: text(r.verdict) as KnowledgeFind["verdict"],
                target: text(r.verdict_target),
                verdictReason: text(r.verdict_reason),
                signal: text(r.signal),
                graph: null,
                mark: markOf(r.note, r.marked_at),
              };
            },
          ),
          language: rows(db, `SELECT l.*, ${READING} AS reading, m.note, m.marked_at FROM language_finds l JOIN pieces p ON p.id = l.piece LEFT JOIN marks m ON m.kind = 'language' AND m.id = CAST(l.id AS TEXT) WHERE l.source_kind = ? AND l.source_id = ? ORDER BY reading, l.line, l.id`, source.kind, source.id).map(
            languageFindOf,
          ),
          suggestions: source.kind === "session" ? suggestionsOf(db, source.id) : [],
          steps: rows(db, "SELECT w.*, p.stream, p.number FROM work w JOIN pieces p ON p.id = w.piece WHERE p.source_kind = ? AND p.source_id = ? ORDER BY w.id", source.kind, source.id).map(
            (r): StepTold => ({
              work: Number(r.id),
              run: Number(r.run),
              stream: r.stream as Stream,
              step: String(r.step),
              piece: Number(r.number),
              state: r.state === "given" || r.state === "writing" ? "running" : (r.state as StepTold["state"]),
              startedAt: String(r.given_at),
              endedAt: text(r.ended_at),
              failure: text(r.failure),
              skill: text(r.skill),
              spent: parsed<Spent>(r.spent),
            }),
          ),
        };
      });
      const graphs = new Map<string, GraphNow | null>();
      for (const folder of new Set(folders.values())) graphs.set(folder, await graphOf(folder));
      const knowledge: KnowledgeFind[] = [];
      for (const find of results.knowledge) knowledge.push({ ...find, graph: (await graphs.get(folders.get(find.id) ?? "")?.(find)) ?? null });
      return { ...results, knowledge };
    },

    async glance(source) {
      const due = await dueNow();
      const left = (await Promise.all(runs.streams.map(async ({ stream, alone, blocked }) => ({ stream, why: alone === true ? null : ((await blocked?.()) ?? null) })))).flatMap(({ stream, why }) => (why === null ? [] : [{ stream, why }]));
      return database.use((db) => {
        const known = look(db, due, source);
        const shown = shownIn(db, source);
        const count = (sql: string, stream: Stream): number => Number(row(db, `SELECT count(*) AS n FROM ${sql} AND p.source_kind = ? AND p.source_id = ? AND ${READING} = ?`, source.kind, source.id, shown[stream] ?? 0)?.n);
        return {
          item: itemOf(known, source, known.progress, known.pieces),
          gave: {
            pieces: count("finds f JOIN pieces p ON p.id = f.piece WHERE f.decision = 'keep'", "knowledge"),
            language: count("language_finds l JOIN pieces p ON p.id = l.piece WHERE 1", "language"),
            suggestions: source.kind === "session" ? suggestionsOf(db, source.id).length : 0,
          },
          failedAt: text(row(db, "SELECT max(w.ended_at) AS at FROM work w JOIN pieces p ON p.id = w.piece WHERE w.state = 'failed' AND p.source_kind = ? AND p.source_id = ?", source.kind, source.id)?.at),
          left,
          since: since(),
        };
      });
    },
  };
}
