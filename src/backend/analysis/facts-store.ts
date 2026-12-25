// The facts of the sessions in the analysis database: a row each, replaced when they are counted again; and the tries to count some that did
// not come to an end.

import { isSessionFacts, type ActivityFacts, type SessionFacts } from "../../shared/analysis.ts";
import type { AnalysisDatabase } from "./database.ts";
import { FACTS_RULES } from "./facts.ts";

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
  /** How many tries to count a session from `source` by the rules of now did not come to an end. */
  tries(session: string, source: string): number;
  setTries(session: string, source: string, tries: number): void;
}

const COUNTED_SQL = `SELECT session, source, json_object(
    'endedAt', ended_at,
    'time', json_extract(details, '$.time'),
    'activity', json_extract(details, '$.activity'),
    'compactions', json_array_length(details, '$.compactions'),
    'subAgents', json_array_length(details, '$.subAgents')
  ) AS counted
  FROM session_facts WHERE rules = ? AND session IN (SELECT value FROM json_each(?))`;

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
      database.use((db) => db.prepare(`INSERT OR REPLACE INTO session_facts (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...Object.values(row)));
    },
    counted(sessions) {
      const rows = database.use((db) => db.prepare(COUNTED_SQL).all(FACTS_RULES, JSON.stringify(sessions)));
      return new Map(rows.map(({ session, source, counted }) => [String(session), { source: String(source), counted: JSON.parse(String(counted)) as Counted }]));
    },
    tries(session, source) {
      const row = database.use((db) => db.prepare("SELECT tries FROM facts_tries WHERE session = ? AND source = ? AND rules = ?").get(session, source, FACTS_RULES));
      return Number(row?.tries ?? 0);
    },
    setTries(session, source, tries) {
      database.use((db) => {
        if (tries === 0) db.prepare("DELETE FROM facts_tries WHERE session = ?").run(session);
        else db.prepare("INSERT OR REPLACE INTO facts_tries (session, source, rules, tries) VALUES (?, ?, ?, ?)").run(session, source, FACTS_RULES, tries);
      });
    },
  };
}
