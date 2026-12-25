// The facts of the sessions in the analysis database: a row each, replaced when they are counted again; and how their counting stands, which is
// their row in `progress`, as of any other stream.

import { isSessionFacts, type ActivityFacts, type SessionFacts } from "../../shared/analysis.ts";
import { inTransaction, type AnalysisDatabase } from "./database.ts";
import { FACTS_RULES } from "./facts.ts";
import { NO_FAILURE, progressIn, setProgress } from "./runs/rows.ts";
import { TRIES } from "./runs/runs.ts";

/** What the numbers over many sessions need of one's facts (`numbers.ts`). */
export interface Counted {
  /** The last record of the copy they were counted from. */
  endedAt: string | null;
  time: SessionFacts["time"];
  activity: ActivityFacts[];
  compactions: number;
  subAgents: number;
}

export const countedOf = ({ endedAt, time, activity, compactions, subAgents }: SessionFacts): Counted => ({ endedAt, time, activity, compactions: compactions.length, subAgents: subAgents.length });

export interface FactsStore {
  /** The facts counted from `source` by the rules of now; `null`: there are none. */
  get(session: string, source: string): SessionFacts | null;
  set(facts: SessionFacts, source: string, now: Date): void;
  /** What there is of `sessions` by the rules of now, and what it was counted from. */
  counted(sessions: readonly string[]): Map<string, { source: string; counted: Counted }>;
  /** How many tries to count a session from `source` by the rules of now did not come to an end; `set` takes them back. `failure`: why, as the last that said so. */
  tries(session: string, source: string): { count: number; failure: string | null; failed: boolean };
  /** Keep that number, and why the last one failed; without a reason it goes on, or was stopped. With `TRIES` of them it has failed. */
  setTries(session: string, source: string, tries: number, now: Date, failure?: string): void;
  /** Forget the tries of a session; false: there were none. */
  tryAgain(session: string, now: Date): boolean;
}

const COUNTED_SQL = `SELECT session, source, json_object(
    'endedAt', ended_at,
    'time', json_extract(details, '$.time'),
    'activity', json_extract(details, '$.activity'),
    'compactions', json_array_length(details, '$.compactions'),
    'subAgents', json_array_length(details, '$.subAgents')
  ) AS counted
  FROM session_facts WHERE rules = ? AND session IN (SELECT value FROM json_each(?))`;

const progressOf = (id: string) => ({ kind: "session", id }) as const;
/** What was counted, or tried to be, as `progress.version`. */
const versionOf = (source: string): string => `${FACTS_RULES} ${source}`;

export function factsStore(database: AnalysisDatabase): FactsStore {
  return {
    get(session, source) {
      const row = database.use((db) => db.prepare("SELECT details FROM session_facts WHERE session = ? AND source = ? AND rules = ?").get(session, source, FACTS_RULES));
      if (typeof row?.details !== "string") return null;
      const facts: unknown = JSON.parse(row.details);
      return isSessionFacts(facts) ? facts : null;
    },
    set(facts, source, now) {
      const { time, tokens } = facts;
      const row: Record<string, string | number | null> = {
        session: facts.id,
        provider: facts.provider,
        source,
        rules: facts.rules,
        counted_at: now.toISOString(),
        started_at: facts.startedAt,
        ended_at: facts.endedAt,
        worked_ms: time.workedMs,
        waited_for_user_ms: time.waitedForUserMs,
        tokens_input: tokens.input,
        tokens_output: tokens.output,
        tokens_cache_read: tokens.cacheRead,
        tokens_cache_write: tokens.cacheWrite,
        cost_usd: facts.costUsd,
        turns: facts.turns.length,
        user_words: facts.user.words,
        details: JSON.stringify(facts),
      };
      const columns = Object.keys(row);
      database.use((db) =>
        inTransaction(db, () => {
          db.prepare(`INSERT OR REPLACE INTO session_facts (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...Object.values(row));
          setProgress(db, progressOf(facts.id), "facts", { ...NO_FAILURE, state: "read", version: versionOf(source), read_through: facts.transcript.lines, read_at: now.toISOString() }, now);
        }),
      );
    },
    counted(sessions) {
      const rows = database.use((db) => db.prepare(COUNTED_SQL).all(FACTS_RULES, JSON.stringify(sessions)));
      return new Map(rows.map(({ session, source, counted }) => [String(session), { source: String(source), counted: JSON.parse(String(counted)) as Counted }]));
    },
    tries(session, source) {
      const progress = database.use((db) => progressIn(db, progressOf(session), "facts"));
      return progress?.version === versionOf(source) ? { count: progress.attempts, failure: progress.failure, failed: progress.failed } : { count: 0, failure: null, failed: false };
    },
    setTries(session, source, tries, now, failure) {
      const why = failure === undefined ? (tries <= 1 ? { failure: null } : {}) : { failure };
      database.use((db) => inTransaction(db, () => setProgress(db, progressOf(session), "facts", { version: versionOf(source), state: "unopened", attempts: tries, failed: Number(failure !== undefined && tries >= TRIES), ...why }, now)));
    },
    tryAgain(session, now) {
      return database.use((db) =>
        inTransaction(db, () => {
          if ((progressIn(db, progressOf(session), "facts")?.attempts ?? 0) === 0) return false;
          setProgress(db, progressOf(session), "facts", NO_FAILURE, now);
          return true;
        }),
      );
    },
  };
}
