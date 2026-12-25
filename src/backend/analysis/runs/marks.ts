// What the user says of a find: that it is wrong, with a note, or no longer. One that is in the graph is marked there too, as disputed, and one that
// is only in the graph, older than the database, is marked by its signal.
//
// The graph is written first and the row after it. Between the two the signal is disputed without a note; marking it once more mends that.

import type { MarkParams, Marked } from "../../../shared/analysis-runs.ts";
import type { KnowledgeGraph } from "../graph/graph.ts";
import { inTransaction, type AnalysisDatabase } from "../database.ts";
import { row, run as execute, text } from "./rows.ts";
import { RunError } from "./runs.ts";

export interface MarksOptions {
  database: AnalysisDatabase;
  graph: KnowledgeGraph;
  graphFolder: () => string | null;
  now: () => Date;
}

export function createMarks({ database, graph, graphFolder, now }: MarksOptions): (params: MarkParams) => Promise<Marked> {
  /** What a find is in the graph as; `null`: nothing. */
  const signalOf = (id: number): string | null =>
    database.use((db) => {
      const found = row(db, "SELECT signal, graph FROM finds WHERE id = ?", id);
      if (found === undefined) throw new RunError("unknown", `There is no find ${id}`);
      if (found.signal === null) return null;
      if (found.graph !== graphFolder()) throw new RunError("not-now", `The find ${id} is in the graph of ${String(found.graph)}, which is not the one the settings name now`);
      return text(found.signal);
    });
  return async ({ kind, id, wrong, note }) => {
    const signal = kind === "signal" ? String(id) : kind === "knowledge" ? signalOf(Number(id)) : null;
    if (kind === "language" && database.use((db) => row(db, "SELECT 1 FROM language_finds WHERE id = ?", Number(id))) === undefined) throw new RunError("unknown", `There is no language find ${id}`);
    let status: string | null = null;
    if (signal !== null) {
      const done = await graph.dispute(signal, wrong);
      if (!done.ok) throw new RunError("unknown", done.problems.join("; "));
      status = done.value.status;
    }
    const key = signal === null ? [kind, String(id), ""] : ["signal", signal, graphFolder() ?? ""];
    const markedAt = now().toISOString();
    return database.use((db) =>
      inTransaction(db, (): Marked => {
        if (wrong) execute(db, "INSERT INTO marks (kind, id, graph, note, marked_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET note = coalesce(excluded.note, note), marked_at = excluded.marked_at", ...key, note ?? null, markedAt);
        else execute(db, "DELETE FROM marks WHERE kind = ? AND id = ? AND graph = ?", ...key);
        const held = row(db, "SELECT note, marked_at FROM marks WHERE kind = ? AND id = ? AND graph = ?", ...key);
        return { mark: held === undefined ? null : { note: text(held.note), markedAt: String(held.marked_at) }, signal, status };
      }),
    );
  };
}
