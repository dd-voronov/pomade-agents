// The analysis database, `<workspace>/Apps/pomade-agents/analysis.sqlite`: one SQLite file (`schema.ts`).
//
// - **Opened for each use** and closed after it. The workspace may be synced or restored, another backend may use the file, a newer app may have
//   changed its tables: each use finds the file as it is now.
// - **One file.** The rollback journal, not WAL, whose two more files a sync would take apart. The journal exists only during a write; one that a kill left
//   is rolled back by SQLite at the next use.
// - **Never written over.** A file that is damaged, is no database of this app's, or is of a newer version stays as it is, and the
//   use fails with the reason (`DatabaseOffError`).
// - **Private.** It quotes the user: 0600, and a line in the folder's `.gitignore` keeps it out of git. Without that line no database is made.

import { closeSync, openSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { MIGRATIONS, SCHEMA_VERSION } from "./schema.ts";

export const DATABASE_FILE = "analysis.sqlite";
/** With SQLite's journal beside it. */
const IGNORED = `/${DATABASE_FILE}*`;
/** "PomA", in the file's header: whose database it is. */
const APPLICATION_ID = 0x506f6d41;
/** How long a use waits for another process's write. A write takes milliseconds; on a computer under heavy load its turn may still come late. */
const BUSY_MS = 5000;

const SQLITE_CORRUPT = 11;
const SQLITE_NOTADB = 26;

/** The database cannot be used; the message says why, for the user. */
export class DatabaseOffError extends Error {}

export interface AnalysisDatabase {
  readonly path: string;
  /** Do `work` with the database, made or brought to this version first. */
  use<T>(work: (db: DatabaseSync) => T): T;
}

const codeOf = (err: unknown): unknown => (err as NodeJS.ErrnoException).code;

function numberOf(db: DatabaseSync, pragma: "user_version" | "application_id"): number {
  return Number(db.prepare(`PRAGMA ${pragma}`).get()?.[pragma]);
}

/** Do `work` in one transaction that no other writer comes between. */
export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    // SQLite may have rolled back itself, as when the disk is full.
    if (db.isTransaction) db.exec("ROLLBACK");
    throw err;
  }
}

/** Keep something in the app's data folder out of git: `line` is its pattern. An ignore file that is there is added to. */
export function keepOutOfGit(folder: string, line: string): void {
  const path = join(folder, ".gitignore");
  let text = "";
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    if (codeOf(err) !== "ENOENT") throw err;
  }
  if (text.split(/\r?\n/).includes(line)) return;
  writeFileSync(path, `${text === "" || text.endsWith("\n") ? "" : "\n"}${line}\n`, { flag: "a" });
}

export function analysisDatabase(folder: string): AnalysisDatabase {
  const path = join(folder, DATABASE_FILE);
  /** The file looked through for damage; another one in its place is looked through again. */
  let checked: string | null = null;

  /** Its size in bytes, and what tells it from another file; `null`: there is none. */
  const look = (): { size: number; mark: string } | null => {
    const found = statSync(path, { throwIfNoEntry: false });
    return found === undefined ? null : { size: found.size, mark: `${found.dev} ${found.ino}` };
  };

  const create = (): void => {
    keepOutOfGit(folder, IGNORED);
    try {
      closeSync(openSync(path, "wx", 0o600));
    } catch (err) {
      // Another process was faster.
      if (codeOf(err) !== "EEXIST") throw err;
    }
  };

  /** Bring the tables to this version, all the steps or none. */
  const migrate = (db: DatabaseSync): void => {
    inTransaction(db, () => {
      const from = numberOf(db, "user_version");
      if (from >= SCHEMA_VERSION) return;
      for (const step of MIGRATIONS.slice(from)) db.exec(step);
      db.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${SCHEMA_VERSION}`);
    });
  };

  /** Fail unless it is this app's, whole, and of a version this app knows. */
  const check = (db: DatabaseSync, mark: string): void => {
    const version = numberOf(db, "user_version");
    const owner = numberOf(db, "application_id");
    const empty = owner === 0 && version === 0 && db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get() === undefined;
    if (owner !== APPLICATION_ID && !empty) throw new DatabaseOffError(`${path} is not a database of this app, so it is left as it is and nothing is kept there.`);
    if (version > SCHEMA_VERSION) throw new DatabaseOffError(`${path} was written by a newer version of this app (its format is ${version}, this app knows ${SCHEMA_VERSION}). Update the app to use it.`);
    if (checked === mark) return;
    const found = Object.values(db.prepare("PRAGMA quick_check(1)").get() ?? {})[0];
    if (found !== "ok") throw new DatabaseOffError(`${path} is damaged (${String(found)}), so it is left as it is and nothing is kept there. Put back a saved one, or move it away to start a new one.`);
    checked = mark;
  };

  return {
    path,
    use(work) {
      if (look() === null) create();
      const file = look();
      if (file === null) throw new Error(`${path} went away while it was opened`);
      let db: DatabaseSync | null = null;
      try {
        db = new DatabaseSync(path, { timeout: BUSY_MS });
        check(db, file.mark);
        db.exec("PRAGMA journal_mode = DELETE; PRAGMA synchronous = EXTRA; PRAGMA fullfsync = ON; PRAGMA foreign_keys = ON");
        if (numberOf(db, "user_version") < SCHEMA_VERSION) migrate(db);
        return work(db);
      } catch (err) {
        const code = (err as { errcode?: unknown }).errcode;
        // The low byte is the kind; the rest says more of it.
        if (typeof code === "number" && [SQLITE_CORRUPT, SQLITE_NOTADB].includes(code & 0xff)) {
          throw new DatabaseOffError(`${path} is damaged (${(err as Error).message}), so it is left as it is and nothing is kept there. Put back a saved one, or move it away to start a new one.`);
        }
        throw err;
      } finally {
        db?.close();
      }
    },
  };
}
