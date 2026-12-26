// Read once more: what came of a session before stays, and what comes of it now is told apart from it.

import { cp, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

import { startingMessage } from "../../../shared/analysis-starting.ts";
import { claude } from "../test-transcripts.ts";
import { textsIn } from "../graph/test-rig.ts";
import { EXTRACTED, FIND, ID, LEADER, QUIZLAB, REVIEWED, TALK, doAll, given, openRig, session, wholeRun, type Rig } from "./test-rig.ts";

let root: string;
let rig: Rig;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-again-")));
  rig = openRig(root);
  await rig.put(ID, TALK);
});
afterEach(async () => {
  rig.service.stop();
  rig.graph.stop();
  await rm(root, { recursive: true, force: true });
});

const later = (hours: number): void => void (rig.clock.now = new Date(rig.clock.now.getTime() + hours * 3_600_000));
const stateOf = async (): Promise<unknown> => (await rig.service.list({})).items.find(({ source }) => source.id === ID);
const signals = async (): Promise<Record<string, unknown>[]> => (await textsIn(rig.graphFolder)).nodes.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>).filter((node) => node.class === "signal");
/** Ask for it once more, and do it. `found`: what the extraction hands in. */
async function readAgain(found: unknown, skill: string): Promise<void> {
  later(1);
  expect(await rig.service.again({ sources: [session(ID)] })).toEqual({ sources: [{ source: session(ID), asked: ["knowledge"], why: null, left: [{ stream: "language", why: "it was not read yet" }] }] });
  const { run } = await rig.service.start({});
  const { work } = await given(rig.service, run);
  expect((await rig.service.work(work)).files["text.txt"]).toContain("L1 ");
  expect(await rig.service.handIn({ work, result: found as never, skill })).toMatchObject({ ok: true });
  await doAll(rig.service, run, { extract: found as never, review: REVIEWED as never, merge: { verdicts: [{ find: "s1", verdict: "repeat", target: "sig-000001", reason: "The same" }] } });
  rig.service.end(run);
}

it("keeps both readings, each with its time and the skills that did it; in the same graph the find is a repeat", async () => {
  await wholeRun(rig.service);
  await readAgain(EXTRACTED, "2");
  expect(await signals()).toMatchObject([{ id: "sig-000001" }]);
  const { readings, knowledge, item } = await rig.service.results(session(ID));
  expect(readings).toMatchObject([
    { stream: "knowledge", number: 1, askedAt: null, pieces: { from: 1, through: 1 }, begunAt: "2026-11-21T00:00:00.000Z", endedAt: "2026-11-21T00:00:00.000Z", skills: {}, graphs: [rig.graphFolder] },
    { stream: "knowledge", number: 2, askedAt: "2026-11-21T01:00:00.000Z", pieces: { from: 2, through: 2 }, endedAt: "2026-11-21T01:00:00.000Z", skills: { extract: ["2"] }, graphs: [rig.graphFolder] },
  ]);
  expect(knowledge.map(({ reading, find, verdict, signal }) => [reading, find, verdict, signal])).toEqual([[1, "s1", "new", "sig-000001"], [1, "s2", null, null], [2, "s1", "repeat", "sig-000001"], [2, "s2", null, null]]);
  // What the list tells is of the last reading, not of both together.
  expect(item).toMatchObject({ state: "analysed", asked: false, streams: [{ counts: { finds: 2, kept: 1, added: 0, repeated: 1 } }] });
  // It is settled again: neither due nor read by itself.
  expect((await rig.service.start({})).waiting).toBe(0);
});

it("is new in another graph", async () => {
  await wholeRun(rig.service);
  await cp(rig.graphFolder, join(root, "first-graph"), { recursive: true });
  await rm(rig.graphFolder, { recursive: true });
  later(1);
  await rig.service.again({ sources: [session(ID)] });
  await wholeRun(rig.service);
  expect(await signals()).toHaveLength(1);
  expect((await rig.service.results(session(ID))).knowledge.filter(({ decision }) => decision === "keep").map(({ reading, verdict }) => [reading, verdict])).toEqual([[1, "new"], [2, "new"]]);
});

it("reads from the beginning up to its end, also when it had grown between, and goes on from there", async () => {
  await wholeRun(rig.service);
  const more = [...TALK, claude.typed("From now on the reports go to Nora before anybody else sees them, please, every single week without fail and without a reminder."), claude.says("Noted.")];
  await rig.put(ID, more, { doneAt: "2026-11-21T00:30:00.000Z" });
  await wholeRun(rig.service, { extract: { finds: [] } });
  later(1);
  await rig.service.again({ sources: [session(ID)] });
  const { run } = await rig.service.start({});
  const { work } = await given(rig.service, run);
  expect(await rig.service.work(work)).toMatchObject({ assignment: { piece: { number: 3, from: 1, through: 6 } } });
  // Its counts stay those of the last reading that has anything, until this one has.
  await rig.service.handIn({ work, result: { finds: [{ ...FIND }], entities: [QUIZLAB] } });
  await doAll(rig.service, run, { review: { decisions: [{ find: "s1", decision: "drop", reason: "Known" }] } });
  rig.service.end(run);
  expect((await rig.service.results(session(ID))).readings.map(({ pieces }) => pieces)).toEqual([{ from: 1, through: 2 }, { from: 3, through: 3 }]);
  expect((await rig.service.start({})).waiting).toBe(0);
});

it("asked for twice before it is read is one reading, and the run may name it", async () => {
  await wholeRun(rig.service);
  await rig.service.again({ sources: [session(ID)] });
  later(1);
  await rig.service.again({ sources: [session(ID)] });
  expect(await stateOf()).toMatchObject({ state: "waiting", asked: true });
  const { run } = await rig.service.start({ sources: [session(ID)] });
  expect(await doAll(rig.service, run, { extract: { finds: [] } })).toEqual(["extract 1"]);
  rig.service.end(run);
  expect((await rig.service.results(session(ID))).readings.map(({ number, askedAt }) => [number, askedAt])).toEqual([[1, null], [2, "2026-11-21T01:00:00.000Z"]]);
});

it("is refused with its reason for one that was not read, is being read or failed", async () => {
  const why = async (): Promise<string | null | undefined> => (await rig.service.again({ sources: [session(ID)], streams: ["knowledge"] })).sources[0]?.why;
  expect(await why()).toBe("knowledge: it was not read yet");
  const { run } = await rig.service.start({});
  const { work } = await given(rig.service, run);
  expect(await why()).toBe("knowledge: it is not read to its end yet");
  rig.service.fail({ works: [work], reason: "no luck" });
  rig.service.end(run);
  for (let i = 0; i < 2; i += 1) {
    const next = await rig.service.start({});
    rig.service.fail({ works: [(await given(rig.service, next.run)).work], reason: "no luck" });
    rig.service.end(next.run);
  }
  expect(await why()).toBe("knowledge: it failed: try that again first");
  expect((await rig.service.again({ sources: [session("nobody")], streams: ["knowledge"] })).sources[0]?.why).toBe("knowledge: it was not read yet");
});

it("a session that leads an analysis is never read, from its first message on, whatever kind the user gives it", async () => {
  await rig.put(LEADER, [claude.typed(startingMessage("Analyse what waits.")), ...TALK]);
  const leader = rig.sessions.get(LEADER);
  if (leader === undefined) throw new Error("no session");
  leader.summary.firstMessage = { text: startingMessage("Analyse what waits."), at: null };
  expect((await rig.service.list({})).items.map(({ source }) => source.id)).toEqual([ID]);
  expect((await rig.service.ask({ sources: [session(LEADER)] })).sources[0]).toMatchObject({ asked: [] });
});
