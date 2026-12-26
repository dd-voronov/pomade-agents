// The agents that lead runs now, for the screens and the command: the app's own (`leads.ts`), and those of Runner's jobs, whose sessions are in
// Runner's keeper.

import type { LeadTold, Leads as Told } from "../../../shared/analysis-leads.ts";
import type { SourceKind } from "../../../shared/analysis-runs.ts";
import { RUNNER_APP_ID } from "../../../shared/runner-events.ts";
import type { LiveState } from "../../sessions/live-state.ts";
import type { AnalysisDatabase } from "../database.ts";
import { parsed, row, rows } from "../runs/rows.ts";
import type { LedRun, Leads } from "./leads.ts";

/** The latest run that session `id` led after run `after`; `null`: none. */
export function ledRun(database: AnalysisDatabase, id: string, after = 0): (LedRun & { streams: string[]; startedAt: string }) | null {
  return database.use((db) => {
    const run = row(db, "SELECT * FROM runs WHERE session = ? AND id > ? ORDER BY id DESC LIMIT 1", id, after);
    if (run === undefined) return null;
    const sources = rows(db, "SELECT source_kind, source_id FROM run_sources WHERE run = ? ORDER BY taken_at, source_id", Number(run.id));
    return {
      run: Number(run.id),
      how: run.ended_at === null ? null : (run.ended_how as LedRun["how"]),
      sources: sources.map((r) => ({ kind: r.source_kind as SourceKind, id: String(r.source_id) })),
      streams: parsed<string[]>(run.streams) ?? [],
      startedAt: String(run.started_at),
    };
  });
}

export interface LeadsReadOptions {
  leads: Pick<Leads, "told" | "stop">;
  database: AnalysisDatabase;
  live: Pick<LiveState, "entries">;
}
export interface LeadsRead {
  read(): Told;
  stop(lead: string): Promise<Told>;
}

export function createLeadsRead({ leads, database, live }: LeadsReadOptions): LeadsRead {
  const runners = (): LeadTold[] =>
    live.entries().flatMap(({ source, app, terminal, sessionId, state, since }) => {
      if (source !== "run" || app !== undefined || terminal === null || sessionId === null) return [];
      const run = ledRun(database, sessionId);
      if (run === null || run.how !== null) return [];
      return [{ lead: terminal, app: RUNNER_APP_ID, what: run.streams.includes("work") ? "work" : "sessions", run: run.run, session: sessionId, sources: run.sources, startedAt: run.startedAt, waitsSince: state === "needs-you" ? since : null, ended: null } as const];
    });
  const read = (): Told => ({ leads: [...leads.told(), ...runners()] });
  return {
    read,
    async stop(lead) {
      await leads.stop(lead);
      return read();
    },
  };
}
