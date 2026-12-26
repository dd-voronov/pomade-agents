// A database as an app before wrote it goes on being used: nothing in it is lost, and its runs and works mean what they meant.

import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, expect, it } from "vitest";

import { DATABASE_FILE } from "./database.ts";
import { rows } from "./runs/rows.ts";
import { ID, OTHER, THIRD, TALK, doAll, openRig, session, type Rig } from "./runs/test-rig.ts";
import { MIGRATIONS, SCHEMA_VERSION } from "./schema.ts";

let root: string;
let rig: Rig;
let old: DatabaseSync;
const TABLES = ["runs", "work", "pieces", "finds", "language_finds", "progress", "rereads"];
const all = (db: DatabaseSync, table: string): Record<string, unknown>[] => rows(db, `SELECT * FROM ${table}`);
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-upgrade-")));
  const data = join(root, "workspace/Apps/pomade-agents");
  await mkdir(data, { recursive: true });
  const sql = await readFile(new URL("fixtures/analysis-0.3.0.sql", import.meta.url), "utf8");
  for (const path of [join(data, DATABASE_FILE), join(root, "old.sqlite")]) {
    const db = new DatabaseSync(path);
    db.exec(sql);
    db.close();
  }
  old = new DatabaseSync(join(root, "old.sqlite"));
  rig = openRig(root);
});
afterEach(async () => {
  old.close();
  await rig.stop();
  await rm(root, { recursive: true, force: true });
});

it("keeps every row, each work a batch of its own", () => {
  expect(old.prepare("PRAGMA user_version").get()).toEqual({ user_version: 1 });
  rig.database.use((db) => {
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    for (const table of TABLES) {
      const before = all(old, table);
      expect(before.length, table).toBeGreaterThan(0);
      expect(all(db, table), table).toMatchObject(before);
    }
    for (const work of all(db, "work")) expect(work).toMatchObject({ batch: work.id, tokens: null, model: null });
    for (const run of all(db, "runs")) expect(run).toMatchObject({ agents: null, models: null });
  });
});

it("tells of the finished runs what it told, and goes on with the one that was open", async () => {
  rig.language.off = null;
  for (const id of [ID, OTHER, THIRD]) await rig.put(id, TALK);
  const { steps, readings, knowledge } = await rig.service.results(session(ID));
  expect(steps[0]).toMatchObject({ step: "extract", skill: "2", model: null, ms: 0, spent: { tokens: { input: 1000 }, costUsd: 0.5 } });
  expect(knowledge).toHaveLength(2);
  expect(readings.filter(({ stream }) => stream === "language").map(({ number, models }) => [number, models])).toEqual([[1, {}], [2, {}]]);
  // Its agent has a work of the old app in its hands.
  const [open] = (await rig.service.list({})).running;
  const run = open?.run ?? 0;
  const { out } = await rig.service.next({ run });
  expect(out).toMatchObject([{ step: "language" }]);
  expect(await rig.service.handIn({ work: out[0]?.works[0] ?? 0, result: { finds: [] } })).toMatchObject({ ok: true });
  expect(await doAll(rig.service, run)).toEqual([]);
  rig.service.end(run);
  // What was given up before the update is tried again.
  const next = await rig.service.start({ streams: ["knowledge"] });
  expect((await doAll(rig.service, next.run, { extract: { finds: [] } })).some((step) => step === "extract 3")).toBe(true);
});

/** A finished run over how the work goes, as version 1 and 2 keep it: one session looked at, and a suggestion with a number of tokens in one sum. */
function lookedAt(db: DatabaseSync, version: string): void {
  const at = "2026-11-21T00:00:00.000Z";
  const proof = [{ kind: "quote", session: ID, quote: "read aloud", line: 1, saidAt: at, by: "user" }, { kind: "number", session: ID, number: "tokensK", value: 4200, line: null }];
  db.exec(`
    INSERT INTO runs (id, streams, options, most, started_at, heard_at, ended_at, ended_how) VALUES (90, '["work"]', '{"optimiseFor":"speed"}', 100, '${at}', '${at}', '${at}', 'ended');
    INSERT INTO run_sources VALUES (90, 'project', 'quizlab', '${at}');
    INSERT INTO looked_sessions VALUES ('quizlab', 1, '${ID}', '${version}', '${at}', '${at}');
    INSERT INTO pieces (id, source_kind, source_id, stream, number, read_from, read_through, rules, version, part, parts, line_from, line_through, tokens, made_at, done_at) VALUES (90, 'project', 'quizlab', 'work', 1, 0, 1, 1, 'v', 1, 1, 1, 1, 1200, '${at}', '${at}');
    INSERT INTO progress (source_kind, source_id, stream, read_through, version, state, read_at, updated_at) VALUES ('project', 'quizlab', 'work', 1, 'v', 'read', '${at}', '${at}');
    INSERT INTO work (id, piece, step, run, state, given_at, ended_at, skill) VALUES (90, 90, 'suggest', 90, 'done', '${at}', '${at}', '1');
    INSERT INTO suggestions (id, title, text, why, project, strength, optimised_for, proof, work, made_at, state) VALUES (1, 'Read aloud first', 'Read each question aloud.', 'The user said it.', 'quizlab', 'strong', 'speed', '${JSON.stringify(proof)}', 90, '${at}', 'refused');
    INSERT INTO suggestion_steps (suggestion, state, reason, in_docs, at) VALUES (1, 'refused', 'In the rules', 1, '${at}');`);
}

it.each([1, 2])("a database of version %i keeps its suggestions, and nothing that was looked at is looked at again", async (version) => {
  await rig.stop();
  const path = join(root, "workspace/Apps/pomade-agents", DATABASE_FILE);
  for (const end of ["", "-wal", "-shm"]) await rm(path + end, { force: true });
  const db = new DatabaseSync(path);
  db.exec(await readFile(new URL("fixtures/analysis-0.3.0.sql", import.meta.url), "utf8"));
  if (version === 2) db.exec(MIGRATIONS[1] ?? "");
  db.exec(`PRAGMA user_version = ${version}`);
  // The transcript as it was read then, which is the one of today.
  lookedAt(db, String(rows(db, "SELECT version FROM progress WHERE source_id = ? AND stream = 'knowledge'", ID)[0]?.version));
  const tables = ["suggestions", "suggestion_steps", "looked_sessions", "runs", "work", "pieces", "progress"];
  const before = tables.map((table) => all(db, table));
  db.close();

  rig = openRig(root);
  rig.clock.now = new Date("2026-11-25T09:00:00.000Z");
  for (const id of [ID, OTHER, THIRD]) await rig.put(id, TALK);
  rig.database.use((now) => {
    expect(now.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    for (const [i, table] of tables.entries()) expect(all(now, table), table).toMatchObject(before[i] ?? []);
  });
  expect(rig.service.suggestion(1)).toMatchObject({ state: "refused", refused: { inDocs: true, reason: "In the rules" }, sessions: [ID], proof: [{ quote: "read aloud" }, { number: "tokensK", value: 4200 }] });
  expect(rig.service.notes({}).notes).toEqual([]);
  // All three are Done now: the first was looked at as it is, the second is read and waits, the third was given up before it was read.
  expect(await rig.service.suggestions({})).toMatchObject({ waiting: [{ project: "quizlab", sessions: 1 }], unread: { sessions: 1 }, lastRun: { run: 90, gave: { suggestions: 1, notes: 0 } } });
});
