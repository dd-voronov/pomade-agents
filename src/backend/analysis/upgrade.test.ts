// A database as an app before wrote it goes on being used: nothing in it is lost, and its runs and works mean what they meant.

import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, expect, it } from "vitest";

import { DATABASE_FILE } from "./database.ts";
import { rows } from "./runs/rows.ts";
import { ID, OTHER, THIRD, TALK, doAll, openRig, session, type Rig } from "./runs/test-rig.ts";
import { SCHEMA_VERSION } from "./schema.ts";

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
