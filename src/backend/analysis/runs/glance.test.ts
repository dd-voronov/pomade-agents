// What a session's panel shows of its analysis: the one line (`glance`), which reading holds, and what the graph has of each find now.

import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { isAnalysisGlance, isAnalysisResults } from "../../../shared/analysis-answers.ts";
import { ID, RESULTS, TALK, doAll, given, openRig, session, wholeRun, type Rig } from "./test-rig.ts";

let root: string;
let rig: Rig;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-glance-")));
  rig = openRig(root);
  await rig.put(ID, TALK);
});
afterEach(async () => {
  await rig.stop();
  await rm(root, { recursive: true, force: true });
});

const glance = async (id = ID) => rig.service.glance(session(id));
const KEEP_BOTH = { decisions: [{ find: "s1", decision: "keep" }, { find: "s2", decision: "keep" }] };

it("tells of one session why it waits, what failed, and what it gave", async () => {
  expect(await glance("nobody")).toMatchObject({ item: null, gave: { pieces: 0, language: 0, suggestions: 0 }, failedAt: null, left: [], next: null });
  expect(await glance()).toMatchObject({ item: { state: "waiting", at: rig.clock.now.toISOString() }, since: expect.any(String) as string });

  const { run } = await rig.service.start({});
  rig.service.fail({ works: [(await given(rig.service, run)).work], reason: "The session is very long" });
  rig.service.end(run);
  expect(await glance()).toMatchObject({ item: { state: "waiting", streams: [{ attempts: 1, reason: "The session is very long" }] }, failedAt: rig.clock.now.toISOString() });

  await wholeRun(rig.service);
  const told = await glance();
  expect(told).toMatchObject({ item: { state: "analysed" }, gave: { pieces: 1, language: 0, suggestions: 0 } });
  expect(isAnalysisGlance(JSON.parse(JSON.stringify(told)))).toBe(true);
});

it("names the streams that cannot run now", async () => {
  vi.spyOn(rig.graph, "state").mockResolvedValue({ state: "refused", problem: "the folder is gone" });
  expect((await glance()).left).toEqual([{ stream: "knowledge", why: expect.stringContaining("the folder is gone") as string }]);
});

it("keeps to what was found before until a piece of the next reading is done", async () => {
  await wholeRun(rig.service);
  await rig.service.again({ sources: [session(ID)] });
  const { run } = await rig.service.start({});
  const { work } = await given(rig.service, run);
  expect(await glance()).toMatchObject({ item: { state: "running" }, gave: { pieces: 1 } });
  expect((await rig.service.results(session(ID))).shown).toEqual({ knowledge: 1 });
  await rig.service.handIn({ work, result: { finds: [] } });
  expect(await glance()).toMatchObject({ item: { state: "analysed" }, gave: { pieces: 0 } });
  expect((await rig.service.results(session(ID))).shown).toEqual({ knowledge: 2 });
});

it("tells what the graph has of a find: how often it was said, what it contradicts, and whether that is settled", async () => {
  await wholeRun(rig.service);
  const known = async () => (await rig.service.results(session(ID))).knowledge.map(({ reading, find, graph }) => ({ reading, find, graph }));
  const other = { id: "sig-000001", text: "The questions of a quiz are read aloud before its answers show." };
  expect(await known()).toEqual([{ reading: 1, find: "s1", graph: { recurrence: 1, status: "active", other: null, open: false } }, { reading: 1, find: "s2", graph: null }]);

  await rig.service.again({ sources: [session(ID)] });
  const { run } = await rig.service.start({});
  const verdicts = [{ find: "s1", verdict: "repeat", target: other.id, reason: "The same" }, { find: "s2", verdict: "contradicts", target: other.id, reason: "Not both" }];
  await doAll(rig.service, run, { ...RESULTS, review: KEEP_BOTH, merge: { verdicts } as never });
  const [first, , second, against] = await known();
  expect(first?.graph).toMatchObject({ recurrence: 2 });
  expect(second?.graph).toMatchObject({ recurrence: 2, other: null });
  expect(against).toMatchObject({ find: "s2", graph: { recurrence: 1, other, open: true } });

  const signal = (await rig.service.results(session(ID))).knowledge[3]?.signal ?? "";
  await rig.service.settle({ both: [other.id, signal] });
  const results = await rig.service.results(session(ID));
  expect(results.knowledge[3]?.graph).toMatchObject({ other, open: false });
  expect(isAnalysisResults(JSON.parse(JSON.stringify(results)))).toBe(true);
});

it("tells the finds all the same when the graph cannot be read", async () => {
  await wholeRun(rig.service);
  vi.spyOn(rig.graph, "contradictions").mockRejectedValue(new Error("the folder is gone"));
  expect((await rig.service.results(session(ID))).knowledge).toMatchObject([{ find: "s1", signal: "sig-000001", graph: null }, { find: "s2" }]);
});
