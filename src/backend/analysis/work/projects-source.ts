// The projects as a source of the analysis: what is read of one is the row of its sessions that became Done, and a session is a line of it. So the
// frame of the runs counts lines here as it does in a transcript: what was looked at is behind the last line read, and nothing is taken twice.
//
// - **A session gets its line when a run opens its project** (`text`), in the order of becoming Done. The line is there before the project's progress says
//   so; a kill in between leaves lines nobody read yet, which the next text begins with.
// - **One session, one line,** until it becomes Done once more with something new in it. Moved to another project it keeps the line it has.
// - **Which sessions** is the sessions' source's to say: Done since the app analyses, of the kinds the stream reads, none of the analysis itself.
// - **Not before the knowledge stream is through with it** as it is now, read or skipped: what the user said about working comes from there. Until
//   then a session has no line, and `waiting` counts it as unread.

import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type { Stream } from "../../../shared/analysis.ts";
import type { Unread } from "../../../shared/suggestions.ts";
import type { AnalysisDatabase } from "../database.ts";
import { inTransaction } from "../database.ts";
import { progressIn, progressOf, rows, run as execute } from "../runs/rows.ts";
import type { Candidate, SourceDef } from "../runs/streams.ts";
import { groupBy } from "./group-by.ts";

/** Sessions one agent looks at at one go. */
export const SESSIONS_AT_ONCE = 20;
/** What is told of one, estimated: its numbers, what stands out, its costly sub-agents with their tasks. */
const TOKENS_EACH = 1200;
const RULES = 1;
const STREAM: Stream = "work";

export interface LookedSession {
  project: string;
  line: number;
  session: string;
  version: string;
  doneAt: string;
}

export interface ProjectsSource extends SourceDef {
  /** The sessions a piece covers, by its lines; one that got another line since is left to that one. */
  covered(db: DatabaseSync, project: string, from: number, through: number): LookedSession[];
  /** Every session a suggestion may take its proof from. */
  known(): Promise<ReadonlySet<string>>;
  /** Sessions not looked at yet, by project, the longest wait first; and those the knowledge stream has to read before. */
  waiting(): Promise<{ waiting: { project: string; sessions: number; failed?: string }[]; unread: Omit<Unread, "why"> }>;
}

export interface ProjectsSourceOptions {
  database: AnalysisDatabase;
  sessions: SourceDef;
  /** The project a session belongs to now. */
  projectOf: (session: string) => string;
  /** Why these sessions are not worth an agent; `null`: they are. */
  notWorth: (project: string, sessions: readonly LookedSession[]) => Promise<string | null>;
  now: () => Date;
}

const lookedOf = (r: Record<string, unknown>): LookedSession => ({ project: String(r.project), line: Number(r.line), session: String(r.session), version: String(r.version), doneAt: String(r.done_at) });

export function projectsSource({ database, sessions, projectOf, notWorth, now }: ProjectsSourceOptions): ProjectsSource {
  const looked = (db: DatabaseSync): LookedSession[] => rows(db, "SELECT * FROM looked_sessions ORDER BY project, line").map(lookedOf);
  type Fresh = Omit<LookedSession, "line">;
  /** Done and without a line, in the order they became Done. */
  const freshIn = (done: readonly Candidate[], held: readonly LookedSession[]): Fresh[] => {
    const lines = groupBy(held, ({ session }) => session);
    return done.flatMap(({ id, version, readyAt }) => {
      if (readyAt === null || lines.get(id)?.some((line) => line.version === version || line.doneAt >= readyAt) === true) return [];
      return [{ project: projectOf(id), session: id, version, doneAt: readyAt }];
    });
  };
  /** Of the fresh ones those the knowledge stream is through with as they are now, those it is not, and how many of these it gave up. */
  const readIn = (db: DatabaseSync, fresh: readonly Fresh[]): { ready: Fresh[]; unread: Fresh[]; failed: number } => {
    const progress = new Map(rows(db, "SELECT * FROM progress WHERE source_kind = 'session' AND stream = 'knowledge'").map(progressOf).map((one) => [one.source.id, one]));
    const gaveUp = new Set(rows(db, "SELECT DISTINCT source_id FROM pieces WHERE source_kind = 'session' AND stream = 'knowledge' AND step IS NOT NULL AND failed = 1").map((r) => String(r.source_id)));
    const isRead = ({ session, version }: Fresh): boolean => {
      const its = progress.get(session);
      return its?.version === version && (its.state === "read" || its.state === "skipped");
    };
    const unread = fresh.filter((one) => !isRead(one));
    return { ready: fresh.filter(isRead), unread, failed: unread.filter(({ session }) => gaveUp.has(session) || progress.get(session)?.failed === true).length };
  };
  const doneNow = async (): Promise<Candidate[]> => (await sessions.candidates(STREAM)).filter(({ readyAt }) => readyAt !== null);

  return {
    kind: "project",

    async candidates() {
      const done = await doneNow();
      const all = database.use((db) => {
        const held = looked(db);
        return [...held, ...readIn(db, freshIn(done, held)).ready];
      });
      const byProject = groupBy<string, Fresh>(all, ({ project }) => project);
      return [...byProject]
        .map(([id, its]): Candidate => {
          // The same before and after its sessions got their lines.
          const version = createHash("sha256").update(JSON.stringify(its.map(({ session, doneAt }) => `${session} ${doneAt}`).sort())).digest("hex");
          return { id, version, readyAt: its.at(-1)?.doneAt ?? null };
        })
        .sort((a, b) => ((a.readyAt ?? "") < (b.readyAt ?? "") ? -1 : 1));
    },

    async ask(id) {
      const candidate = (await this.candidates(STREAM)).find((one) => one.id === id);
      const done = await doneNow();
      const { unread, settled } = database.use((db) => {
        const progress = progressIn(db, { kind: "project", id }, STREAM);
        return { unread: readIn(db, freshIn(done, looked(db))).unread.filter(({ project }) => project === id).length, settled: progress?.state === "read" && progress.version === candidate?.version };
      });
      if (unread > 0 && (candidate === undefined || settled)) return `${unread === 1 ? "1 session of it that is Done waits" : `${unread} sessions of it that are Done wait`} for the analysis of sessions, which has to read them first`;
      return candidate === undefined ? "no session of it became Done since the app analyzes them" : null;
    },

    async text(id, _stream, from, { through }) {
      if (through === undefined) {
        const done = await doneNow();
        database.use((db) =>
          inTransaction(db, () => {
            const held = looked(db);
            let line = held.findLast(({ project }) => project === id)?.line ?? 0;
            for (const { project, session, version, doneAt } of readIn(db, freshIn(done, held)).ready) {
              if (project === id) execute(db, "INSERT INTO looked_sessions (project, line, session, version, done_at, added_at) VALUES (?, ?, ?, ?, ?, ?)", id, (line += 1), session, version, doneAt, now().toISOString());
            }
          }),
        );
      }
      const all = database.use(looked).filter(({ project, line }) => project === id && line <= (through ?? Infinity));
      const its = all.filter(({ line }) => line > from);
      const pieces = [];
      for (let i = 0; i < its.length; i += SESSIONS_AT_ONCE) {
        const some = its.slice(i, i + SESSIONS_AT_ONCE);
        pieces.push({ from: from + i + 1, through: from + i + some.length, tokens: some.length * TOKENS_EACH, text: some.map(({ line, session }) => `L${line} ${session}\n`).join("") });
      }
      const skip = its.length === 0 || through !== undefined ? null : await notWorth(id, its);
      return { rules: RULES, through: Math.max(from, all.at(-1)?.line ?? 0), pieces, ...(skip === null ? {} : { skip }) };
    },

    covered(db, project, from, through) {
      const its = looked(db).filter((one) => one.project === project);
      return its.filter(({ line, session }, i) => line >= from && line <= through && !its.some((other, j) => j > i && other.session === session));
    },

    async known() {
      return new Set([...(await doneNow()).map(({ id }) => id), ...database.use(looked).map(({ session }) => session)]);
    },

    async waiting() {
      const done = await doneNow();
      return database.use((db) => {
        const held = looked(db);
        const progress = new Map(rows(db, "SELECT * FROM progress WHERE source_kind = 'project' AND stream = ?", STREAM).map(progressOf).map((one) => [one.source.id, one]));
        const failed = new Map(rows(db, "SELECT source_id, failure FROM pieces WHERE source_kind = 'project' AND stream = ? AND step IS NOT NULL AND failed = 1", STREAM).map((r) => [String(r.source_id), String(r.failure)]));
        const { ready, unread, failed: gaveUp } = readIn(db, freshIn(done, held));
        const left = [...held.filter(({ project, line }) => line > (progress.get(project)?.readThrough ?? 0)), ...ready].sort((a, b) => (a.doneAt < b.doneAt ? -1 : 1));
        const waiting = [...groupBy<string, Fresh>(left, ({ project }) => project)].map(([project, its]) => {
          const at = progress.get(project);
          const why = failed.get(project) ?? (at?.failed === true ? (at.failure ?? "it could not be read") : undefined);
          return { project, sessions: new Set(its.map(({ session }) => session)).size, ...(why === undefined ? {} : { failed: why }) };
        });
        return { waiting, unread: { sessions: unread.length, failed: gaveUp } };
      });
    },
  };
}
