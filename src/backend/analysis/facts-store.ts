// The facts of the sessions in the analysis database: a row each, replaced when they are counted again.

import { isSessionFacts, type SessionFacts } from "../../shared/analysis.ts";
import type { AnalysisDatabase } from "./database.ts";
import { FACTS_RULES } from "./facts.ts";

export interface FactsStore {
  /** The facts counted from `source` by the rules of now; `null`: there are none. */
  get(session: string, source: string): SessionFacts | null;
  set(facts: SessionFacts, source: string, now: Date): void;
}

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
  };
}
