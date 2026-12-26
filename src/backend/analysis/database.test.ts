// The database file: made, brought to the present version, private, and never harmed: not by a kill, a second process, or an app that does not know it.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DATABASE_FILE, DatabaseOffError, analysisDatabase, inTransaction } from "./database.ts";
import { SCHEMA_VERSION } from "./schema.ts";

let folder: string;
let path: string;

beforeEach(async () => {
  folder = await mkdtemp(join(await realpath(tmpdir()), "pa-analysis-db-"));
  path = join(folder, DATABASE_FILE);
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

const tables = (db: DatabaseSync): unknown[] => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all().map((row) => row.name);
const TABLES = ["documents", "finds", "language_finds", "language_words", "looked_sessions", "marks", "meta", "notes", "pieces", "progress", "rereads", "run_sources", "runs", "session_facts", "sightings", "suggestion_steps", "suggestions", "work"];
/** Make the file as something other than this version of the app left it. */
const direct = (sql: string): void => {
  const db = new DatabaseSync(path);
  db.exec(sql);
  db.close();
};

describe("the analysis database", () => {
  it("is made at its first use: its tables, one file, private and out of git", async () => {
    const database = analysisDatabase(folder);
    expect(await readdir(folder)).toEqual([]);
    expect(database.use(tables)).toEqual(TABLES);
    expect((await readdir(folder)).sort()).toEqual([".gitignore", DATABASE_FILE]);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readFile(join(folder, ".gitignore"), "utf8")).toBe("/analysis.sqlite*\n");
    expect(database.use((db) => db.prepare("PRAGMA user_version").get())).toEqual({ user_version: SCHEMA_VERSION });
  });

  it("adds to an ignore file that is there, once", async () => {
    await writeFile(join(folder, ".gitignore"), "/notes");
    analysisDatabase(folder).use(tables);
    await rm(path);
    analysisDatabase(folder).use(tables);
    expect(await readFile(join(folder, ".gitignore"), "utf8")).toBe("/notes\n/analysis.sqlite*\n");
  });

  it("is not made where it cannot be kept out of git, or where there is no folder", async () => {
    await rm(folder, { recursive: true });
    expect(() => analysisDatabase(folder).use(tables)).toThrow(/ENOENT/);
    await expect(stat(folder)).rejects.toThrow(/ENOENT/);
  });

  it("gets its tables when it is empty, and keeps its rows when it has them", async () => {
    await writeFile(path, "");
    analysisDatabase(folder).use((db) => db.exec("INSERT INTO suggestions (title, why, strength, text, optimised_for, proof, made_at) VALUES ('t', 'w', 'fair', 'Run tests less', 'speed', '[]', 'now')"));
    expect(analysisDatabase(folder).use((db) => db.prepare("SELECT text FROM suggestions").all())).toEqual([{ text: "Run tests less" }]);
  });

  it("is brought to this version all the way or not at all", () => {
    analysisDatabase(folder).use(tables);
    // As a version before the first would be: this app's, and one of the tables the step makes is there already, so the step fails half way.
    direct(`PRAGMA foreign_keys = OFF; ${TABLES.filter((name) => name !== "suggestions").reverse().map((name) => `DROP TABLE ${name};`).join(" ")} PRAGMA user_version = 0`);
    expect(() => analysisDatabase(folder).use(tables)).toThrow(/already exists/);
    const db = new DatabaseSync(path);
    expect([tables(db), db.prepare("PRAGMA user_version").get()]).toEqual([["suggestions"], { user_version: 0 }]);
    db.close();
    direct("DROP TABLE suggestions");
    expect(analysisDatabase(folder).use(tables)).toEqual(TABLES);
  });

  it.each<[string, () => Promise<void> | void, RegExp]>([
    ["of a newer version", () => { analysisDatabase(folder).use(tables); direct(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`); }, /newer version/],
    ["of another app", () => direct("CREATE TABLE notes (text TEXT)"), /not a database of this app/],
    ["that is no database", () => writeFile(path, "Dear diary, ".repeat(100)), /is damaged/],
    ["damaged inside", async () => {
      analysisDatabase(folder).use((db) => { db.exec("BEGIN"); for (let i = 0; i < 200; i += 1) db.exec(`INSERT INTO suggestions (title, why, strength, text, optimised_for, proof, made_at) VALUES ('t', 'w', 'fair', '${"x".repeat(500)}', 'speed', '[]', 'now')`); db.exec("COMMIT"); });
      const bytes = await readFile(path);
      await writeFile(path, bytes.fill(0xff, bytes.length / 2));
    }, /is damaged/],
    ["cut short", async () => {
      analysisDatabase(folder).use(tables);
      await writeFile(path, (await readFile(path)).subarray(0, 5000));
    }, /is damaged/],
  ])("leaves a file %s as it is, and says why", async (_what, make, why) => {
    await make();
    const before = await readFile(path);
    const database = analysisDatabase(folder);
    for (let i = 0; i < 2; i += 1) {
      const work = vi.fn();
      const use = (): unknown => database.use(work);
      expect(use).toThrow(DatabaseOffError);
      expect(use).toThrow(why);
      expect(work).not.toHaveBeenCalled();
    }
    expect((await readFile(path)).equals(before)).toBe(true);
  });

  it("goes on with another file in its place, a sound one or not", async () => {
    const database = analysisDatabase(folder);
    database.use(tables);
    await rm(path);
    await writeFile(path, "not a database, but long enough to be looked at");
    expect(() => database.use(tables)).toThrow(DatabaseOffError);
    await rm(path);
    expect(database.use(tables)).toEqual(TABLES);
  });

  it("undoes a transaction that fails", () => {
    const database = analysisDatabase(folder);
    const insert = "INSERT INTO suggestions (title, why, strength, text, optimised_for, proof, made_at) VALUES ('t', 'w', 'fair', 'x', 'speed', '[]', 'now')";
    expect(() => database.use((db) => inTransaction(db, () => { db.exec(insert); throw new Error("no"); }))).toThrow("no");
    expect(database.use((db) => db.prepare("SELECT count(*) AS n FROM suggestions").get())).toEqual({ n: 0 });
  });

  it("holds whole transactions only, while two processes write it and are killed", { timeout: 60_000 }, async () => {
    const ROWS = 50;
    // In a folder with nothing yet: both make the file and its tables.
    for (let round = 0; round < 6; round += 1) {
      const writers = [0, 1].map(() => spawn(process.execPath, ["--no-warnings", join(import.meta.dirname, "killed-writing.ts"), folder, String(ROWS)], { stdio: ["ignore", "pipe", "pipe"] }));
      const said = writers.map((writer) => {
        let text = "";
        writer.stderr.on("data", (chunk: Buffer) => (text += chunk.toString()));
        return () => text;
      });
      await Promise.all(writers.map((writer, i) => Promise.race([once(writer.stdout, "data"), once(writer, "exit").then(() => Promise.reject(new Error(said[i]?.())))])));
      await new Promise((done) => setTimeout(done, 15 + round * 11));
      const gone = writers.map((writer) => once(writer, "exit"));
      for (const writer of writers) writer.kill("SIGKILL");
      await Promise.all(gone);
      expect(said.map((text) => text())).toEqual(["", ""]);
      const counts = analysisDatabase(folder).use((db) => db.prepare("SELECT count(*) AS n FROM suggestions GROUP BY project").all());
      expect(counts.length).toBeGreaterThan(0);
      expect(counts.every(({ n }) => n === ROWS)).toBe(true);
    }
  });
});
