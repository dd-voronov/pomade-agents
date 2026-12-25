// Since when the app analyses by itself: the first time it had the database. What was Done before waits to be asked for.

import { inTransaction, type AnalysisDatabase } from "../database.ts";
import { row, run } from "./rows.ts";

export function analysesSince(database: AnalysisDatabase, now: () => Date): string {
  return database.use((db) =>
    inTransaction(db, () => {
      run(db, "INSERT OR IGNORE INTO meta (key, value) VALUES ('since', ?)", now().toISOString());
      return String(row(db, "SELECT value FROM meta WHERE key = 'since'")?.value);
    }),
  );
}
