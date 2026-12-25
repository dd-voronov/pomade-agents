// The facts stream: a session's numbers, counted by the app itself, with no agent, once the session is Done (`facts.ts`). Of every kind the app
// keeps copies of, those of the analysis itself too: that is how its own cost is known.

import type { Session } from "../../../shared/sessions.ts";
import { AnalysisError, type Analysis } from "../analysis.ts";
import type { AnalysisDatabase } from "../database.ts";
import { inTransaction } from "../database.ts";
import { NO_FAILURE, progressIn, setProgress } from "./rows.ts";
import { TRIES } from "./runs.ts";
import { doneAt } from "./sessions-source.ts";

export interface FactsStreamOptions {
  database: AnalysisDatabase;
  analysis: Pick<Analysis, "facts">;
  sessions: () => Session[];
  since: () => string;
  changed: () => void;
  now: () => Date;
  log: (line: string) => void;
}

export interface FactsStream {
  /** Count one that is Done and copied. */
  count(id: string): Promise<void>;
  /** Count, one after another, those that became Done while the app was not there or that failed. */
  catchUp(): Promise<void>;
  /** Count one that failed again. */
  retry(id: string): Promise<boolean>;
  stop(): void;
}

export function startFactsStream({ database, analysis, sessions, since, changed, now, log }: FactsStreamOptions): FactsStream {
  let stopped = false;
  const progress = (id: string) => database.use((db) => progressIn(db, { kind: "session", id }, "facts"));

  const count = async (id: string): Promise<void> => {
    if (stopped) return;
    const source = { kind: "session", id } as const;
    try {
      const { transcript } = await analysis.facts(id);
      database.use((db) => inTransaction(db, () => setProgress(db, source, "facts", { ...NO_FAILURE, state: "read", version: transcript.sha256, read_through: transcript.lines, read_at: now().toISOString() }, now())));
    } catch (err) {
      const failure = err instanceof Error ? err.message : String(err);
      log(`analysis: the facts of ${id} could not be counted: ${failure}`);
      // Without a copy there is nothing to count yet, which is no failure.
      if (err instanceof AnalysisError && err.code === "no-copy") return;
      const attempts = (progress(id)?.attempts ?? 0) + 1;
      database.use((db) => inTransaction(db, () => setProgress(db, source, "facts", { attempts, failure, failed: Number(attempts >= TRIES) }, now())));
    }
    changed();
  };

  return {
    count: (id) => count(id).catch((err: unknown) => log(`analysis: the facts of ${id} are not kept: ${err instanceof Error ? err.message : String(err)}`)),
    async catchUp() {
      const from = since();
      for (const one of sessions()) {
        const at = doneAt(one);
        if (at === null || at < from || one.kind === "test") continue;
        const its = progress(one.id);
        if (its?.failed === true || (its?.state === "read" && its.readAt !== null && its.readAt >= at)) continue;
        await count(one.id);
      }
    },
    async retry(id) {
      if ((progress(id)?.attempts ?? 0) === 0) return false;
      database.use((db) => inTransaction(db, () => setProgress(db, { kind: "session", id }, "facts", NO_FAILURE, now())));
      await count(id);
      return true;
    },
    stop() {
      stopped = true;
    },
  };
}
