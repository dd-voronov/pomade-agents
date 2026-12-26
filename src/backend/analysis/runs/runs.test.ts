// How the work of the analysis is given out and taken in, from sessions that are Done to the graph and the database.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { JsonValue } from "pomade-kit/protocol";

import type { ListItem, StepTold, WorkTold } from "../../../shared/analysis-runs.ts";
import { claude } from "../test-transcripts.ts";
import { textsIn } from "../graph/test-rig.ts";
import { rows } from "./rows.ts";
import { SILENT_MS } from "./runs.ts";
import { ALOUD, EXTRACTED, FIND, FIND_2, ID, LEADER, OTHER, QUIZLAB, RESULTS, REVIEWED, TALK, THIRD, doAll, given, openRig, session, wholeRun, type Rig } from "./test-rig.ts";

const { typed, says, uses } = claude;

let root: string;
let rig: Rig;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-runs-")));
  rig = openRig(root);
});
afterEach(async () => {
  await rig.stop();
  await rm(root, { recursive: true, force: true });
});

const all = (sql: string): Record<string, unknown>[] => rig.database.use((db) => rows(db, sql));
const item = async (id = ID): Promise<ListItem | undefined> => (await rig.service.list({})).items.find(({ source }) => source.id === id);
const problems = (answer: unknown): string[] => (answer as { problems?: string[] }).problems ?? [];
const later = (ms: number): void => void (rig.clock.now = new Date(rig.clock.now.getTime() + ms));
const signals = async (): Promise<Record<string, unknown>[]> => (await textsIn(rig.graphFolder)).nodes.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>).filter((node) => node.class === "signal");
/** Give up what is given, `times` runs one after another. */
const giveUp = async (times: number): Promise<void> => {
  for (let i = 0; i < times; i += 1) {
    const { run } = await rig.service.start({});
    rig.service.fail({ works: [(await given(rig.service, run)).work], reason: `no luck ${i + 1}` });
    rig.service.end(run);
  }
};

describe("what is due", () => {
  it("is what became Done since the app analyses, with something new, by when it was Done", async () => {
    await rig.put(ID, TALK, { doneAt: "2026-11-21T03:00:00.000Z" });
    await rig.put(OTHER, TALK, { doneAt: "2026-11-21T02:00:00.000Z" });
    await rig.put(THIRD, TALK, { doneAt: "2026-11-20T23:59:00.000Z" });
    await rig.put(LEADER, TALK, { status: "finished" });
    expect((await rig.service.list({})).items.map(({ source, state }) => [source.id, state])).toEqual([[OTHER, "waiting"], [ID, "waiting"]]);
    const { run, waiting } = await rig.service.start({ limit: 1 });
    expect(waiting).toBe(2);
    expect(await doAll(rig.service, run)).toEqual(["extract 2", "review 2", "merge 2"]);
    rig.service.end(run);
    expect((await rig.service.list({})).totals).toMatchObject({ analysed: 1, waiting: 1 });
    // The same transcript has nothing new.
    await rig.put(OTHER, TALK, { doneAt: "2026-11-21T05:00:00.000Z" });
    expect((await item(OTHER))?.state).toBe("analysed");
  });

  it("is taken whole by a run over all, which ends though more becomes Done meanwhile", async () => {
    const none = { extract: { finds: [] } };
    await rig.settings.set({ sessionsPerRun: "all" });
    const ids = Array.from({ length: 12 }, (_, i) => `0c080000-0000-4000-8000-0000000001${String(i + 10)}`);
    for (const id of ids) await rig.put(id, TALK);
    const started = await rig.service.start({});
    expect(started).toMatchObject({ limit: "all", waiting: 12 });
    await rig.put(OTHER, TALK);
    expect(await doAll(rig.service, started.run, none)).toHaveLength(12);
    rig.service.end(started.run);
    expect((await rig.service.list({})).totals).toMatchObject({ analysed: 12, waiting: 1 });
    // A run with a number takes what comes, up to it.
    const { run } = await rig.service.start({ limit: 2 });
    await rig.put(THIRD, TALK);
    expect(await doAll(rig.service, run, none)).toEqual(["extract 2", "extract 3"]);
  });

  it.each([
    ["job", {}, []],
    ["background", {}, []],
    ["test", {}, []],
    ["crew", { reported: { role: { id: "crewmate" } } }, ["findings"]],
    ["crew", { reported: { role: { id: "first-mate" } } }, ["all"]],
    ["yours", {}, ["all"]],
  ])("of the kind %s %j reads %j", async (kind, patch, looks) => {
    await rig.put(ID, TALK, { kind, ...patch } as never);
    const { run } = await rig.service.start({});
    const works = (await rig.service.next({ run })).assignments.flatMap((one) => one.works);
    expect(await Promise.all(works.map(async ({ work }) => (await rig.service.work(work)).material.look))).toEqual(looks);
    if (looks.length === 0) expect((await rig.service.ask({ sources: [session(ID)] })).sources[0]?.why).toContain("this is not read of a session");
  });

  it("leaves out a session with hardly a word of the user's, and says why; one asked for is read", async () => {
    await rig.put(ID, [typed("Go on, please"), says("Done.")]);
    const { run } = await rig.service.start({});
    expect(await rig.service.next({ run })).toEqual({ assignments: [], out: [], then: "end" });
    expect(await item()).toMatchObject({ state: "skipped", streams: [{ stream: "knowledge", reason: "the user said only 3 words in it" }] });
    const named = await rig.service.start({ sources: [session(ID)] });
    expect((await given(rig.service, named.run)).step).toBe("extract");
  });

  it("takes one by hand that is not Done or older than the app, and only that one", async () => {
    await rig.put(ID, TALK, { doneAt: "2026-01-01T00:00:00.000Z" });
    await rig.put(OTHER, TALK, { status: "active" });
    await rig.put(THIRD, TALK);
    expect(await item()).toBeUndefined();
    const { run } = await rig.service.start({ sources: [session(ID), session(OTHER)] });
    expect(new Set((await doAll(rig.service, run, { extract: { finds: [] } })).map((step) => step.slice(-1)))).toEqual(new Set(["1", "2"]));
    expect(await rig.service.ask({ sources: [session(ID)] })).toMatchObject({ sources: [{ asked: [], why: "knowledge: it was read to its end, and nothing is new since; language: it is switched off" }] });
    await expect(rig.service.start({ sources: [session("nobody")] })).rejects.toThrow("the app knows no such session");
  });

  it("reads one that still runs as far as it is written, and what came since when it is asked again or becomes Done", async () => {
    const lines = async (run: number): Promise<number[]> => {
      const piece = (await rig.service.next({ run })).assignments[0]?.works[0]?.piece;
      return [piece?.from ?? 0, piece?.through ?? 0];
    };
    const none = { extract: { finds: [] } };
    await rig.put(ID, TALK, { status: "active" });
    const first = await rig.service.start({ sources: [session(ID)] });
    expect(await lines(first.run)).toEqual([1, 4]);
    rig.service.end(first.run);
    // It goes on while an agent has what was there: that stays its piece.
    const more = [...TALK, typed("And the answers too: read them aloud."), says("They are read now.")];
    await rig.put(ID, more, { status: "active" });
    const { run } = await rig.service.start({ sources: [session(ID)] });
    const { work } = await given(rig.service, run);
    expect((await rig.service.work(work)).files["text.txt"]).not.toContain("the answers too");
    expect(await rig.service.handIn({ work, result: none.extract })).toMatchObject({ ok: true });
    expect(await rig.service.next({ run })).toMatchObject({ assignments: [], then: "end" });
    rig.service.end(run);
    expect(await item()).toMatchObject({ state: "analysed" });
    expect((await rig.service.start({})).waiting).toBe(0);

    const second = await rig.service.start({ sources: [session(ID)] });
    expect(await lines(second.run)).toEqual([5, 6]);
    rig.service.end(second.run);
    expect(await wholeRun(rig.service, none)).toEqual(["extract 1"]);
    expect((await rig.service.ask({ sources: [session(ID)] })).sources[0]?.why).toContain("nothing is new since");
    await rig.put(ID, [...more, typed("Good, that is all for today.")]);
    const third = await rig.service.start({});
    expect([third.waiting, await rig.service.next({ run: third.run })]).toMatchObject([1, { then: "end" }]);
    // Few words are new, so by itself nothing is read of them.
    expect(await item()).toMatchObject({ state: "skipped" });
  });

  it("is never a session of the analysis itself, whatever kind it became", async () => {
    await rig.service.start({ session: LEADER });
    await rig.put(LEADER, TALK);
    const session1 = rig.sessions.get(LEADER);
    expect((await item(LEADER))?.state).toBe("waiting");
    if (session1?.record != null) session1.record.startedByRunner = { job: "Session analysis" };
    expect(await item(LEADER)).toBeUndefined();
  });
});

describe("the steps of the knowledge stream", () => {
  it("take a session into the graph, each find kept with what became of it", async () => {
    await rig.put(ID, TALK);
    const { run } = await rig.service.start({ tabId: "tab-1" });
    const extract = await given(rig.service, run);
    const told = await rig.service.work(extract.work);
    expect(told).toMatchObject({ assignment: { step: "extract", source: session(ID), piece: { number: 1, part: 1, parts: 1, from: 1, through: 4 } }, material: { session: { id: ID, agent: "claude", date: "2026-11-20", project: "quizlab" }, look: "all" } });
    expect(told.files["text.txt"]).toContain(`L1 09:01 USER: ${ALOUD}`);
    expect(await rig.service.next({ run })).toMatchObject({ assignments: [], out: [{ works: [extract.work], step: "extract" }], then: "wait" });
    expect(await rig.service.handIn({ work: extract.work, result: EXTRACTED, skill: "abc123" })).toEqual({ ok: true, told: { finds: 2 } });

    const review = await given(rig.service, run);
    expect((await rig.service.work(review.work)).material).toMatchObject({ finds: [{ id: "s1", said: "2026-11-20T09:01Z", line: 1 }, { id: "s2", said: "2026-11-20T09:03Z", line: 3 }], entities: [QUIZLAB] });
    expect(await rig.service.handIn({ work: review.work, result: REVIEWED })).toEqual({ ok: true, told: { kept: 1, dropped: 1 } });

    const merge = await given(rig.service, run);
    expect((await rig.service.work(merge.work)).material).toMatchObject({ finds: [{ id: "s1", find: "0c080000-s01:s1", mustAnswer: null, similar: [] }] });
    expect(await rig.service.handIn({ work: merge.work, result: { verdicts: [] } })).toMatchObject({ ok: true, told: { added: 1, repeated: 0 } });
    expect(await rig.service.next({ run })).toEqual({ assignments: [], out: [], then: "end" });
    rig.service.end(run);

    expect(await signals()).toMatchObject([{ id: "sig-000001", value: "The questions of a quiz are read aloud before its answers show.", quote: FIND.quote, said: "2026-11-20T09:01Z", sources: ["0c080000-s01:s1"] }]);
    const results = await rig.service.results(session(ID));
    expect(results).toMatchObject({
      item: { state: "analysed", title: "Session 01", project: "quizlab", streams: [{ stream: "knowledge", state: "analysed", counts: { finds: 2, kept: 1, added: 1, repeated: 0 } }] },
      knowledge: [
        { find: "s1", type: "preference", quote: FIND.quote, line: 1, saidAt: "2026-11-20T09:01Z", decision: "keep", verdict: "new", signal: "sig-000001", mark: null },
        { find: "s2", text: FIND_2.text, decision: "drop", decisionReason: "It is in the docs already", verdict: null, signal: null },
      ],
      steps: [{ step: "extract", state: "done", skill: "abc123", run }, { step: "review" }, { step: "merge" }],
    });
    expect((await rig.service.list({})).lastRun).toMatchObject({ run, session: LEADER, endedHow: "ended", sources: { session: 1 }, steps: { done: 3, failed: 0, stopped: 0, running: 0 } });
  });

  it("carry the reason, what was refused and one occasion into the graph, as the review leaves them", async () => {
    await rig.put(ID, TALK);
    const { run } = await rig.service.start({});
    const extract = await given(rig.service, run);
    const [why, refused] = ["Nora learns by ear.", ["a silent quiz: she would miss it"]];
    await rig.service.handIn({ work: extract.work, result: { finds: [{ ...FIND, why: "Made up.", refused, once: true }, { ...FIND_2, once: true }], entities: [QUIZLAB] } });

    const review = await given(rig.service, run);
    expect((await rig.service.work(review.work)).material.finds).toMatchObject([{ why: "Made up.", refused, once: true }, { once: true }]);
    const reviewed = (first: object): JsonValue => ({ decisions: [{ find: "s1", decision: "keep", changed: first }, { find: "s2", decision: "keep", changed: { why: "Support is there.", type: "question" } }] }) as JsonValue;
    expect(problems(await rig.service.handIn({ work: review.work, result: reviewed({ once: false }) })).join()).toContain("has once that is false");
    expect(await rig.service.handIn({ work: review.work, result: reviewed({ why, once: null }) })).toMatchObject({ ok: true });

    const merge = await given(rig.service, run);
    const { finds } = (await rig.service.work(merge.work)).material as unknown as { finds: object[] };
    expect(finds).toMatchObject([{ id: "s1", why, refused }, { id: "s2", why: "Support is there.", once: true }]);
    expect(finds[0]).not.toHaveProperty("once");
    await rig.service.handIn({ work: merge.work, result: { verdicts: [] } });
    const [first, second] = await signals();
    expect(first).toMatchObject({ why, refused });
    expect(first).not.toHaveProperty("once");
    expect(second).toMatchObject({ signal_type: "question", why: "Support is there.", once: true });
    expect((await rig.service.results(session(ID))).knowledge).toMatchObject([{ why, refused, once: false }, { why: "Support is there.", refused: [], once: true }]);
  });

  it("take away a reason and what was refused that nobody told", async () => {
    await rig.put(ID, TALK);
    await doAll(rig.service, (await rig.service.start({})).run, {
      extract: { finds: [{ ...FIND, why: "Made up.", refused: ["made up too"] }], entities: [QUIZLAB] },
      review: { decisions: [{ find: "s1", decision: "keep", changed: { why: null, refused: null } }] },
      merge: { verdicts: [] },
    });
    const [first] = await signals();
    for (const key of ["why", "refused", "once"]) expect(first).not.toHaveProperty(key);
  });

  it("tell every problem of a result at once and keep nothing of it", async () => {
    await rig.put(ID, TALK);
    const { run } = await rig.service.start({});
    const { work } = await given(rig.service, run);
    const bad = { finds: [{ ...FIND, quote: "Nobody ever said this" }, { ...FIND_2, id: "s2", type: "hunch", said: "2026-01-01" }, { id: "s3", type: "fact", text: "x", confidence: "high", about: [] }], more: 1 };
    const told = problems(await rig.service.handIn({ work, result: bad }));
    for (const part of ['unknown key "more"', "finds[0] (s1) has a quote that is not in the text", "finds[1] (s2) has said", "needs type, one of", "finds[2] (s3) needs quote", "needs about"]) expect(told.join("\n")).toContain(part);
    for (const result of [null, [], { finds: "x" }]) expect(problems(await rig.service.handIn({ work, result }))).toHaveLength(1);
    expect(all("SELECT * FROM finds")).toEqual([]);
    expect(await rig.service.handIn({ work, result: EXTRACTED })).toMatchObject({ ok: true });

    const review = await given(rig.service, run);
    const wrong = { decisions: [{ find: "s1", decision: "drop" }, { find: "s1", decision: "keep", changed: { about: ["quizlap"] } }, { find: "s9", decision: "same", into: "s1" }] };
    const more = problems(await rig.service.handIn({ work: review.work, result: wrong })).join("\n");
    for (const part of ["is dropped and needs a reason", "is a second decision on s1", "needs find, one of s1, s2", "There is no decision on s2", "s1 name quizlap, and there is no such entity"]) expect(more).toContain(part);
    expect(await rig.service.handIn({ work: review.work, result: { decisions: [{ find: "s1", decision: "keep" }, { find: "s2", decision: "same", into: "s1" }] } })).toMatchObject({ ok: true, told: { kept: 1 } });

    const merge = await given(rig.service, run);
    expect(problems(await rig.service.handIn({ work: merge.work, result: { verdicts: [{ find: "s1", verdict: "repeat", target: "sig-000009" }], links: [{ from: "a", to: "b", rel: "uses", evidence: "s1" }] } })).join("\n")).toContain("the graph has no such signal");
    await expect(readdir(rig.graphFolder)).rejects.toThrow();
  });

  it("end early where nothing is left for the next one", async () => {
    await rig.put(ID, TALK);
    const { run } = await rig.service.start({});
    expect(await doAll(rig.service, run, { extract: { finds: [] } })).toEqual(["extract 1"]);
    await rig.put(OTHER, TALK);
    const dropped = { decisions: [{ find: "s1", decision: "drop", reason: "a" }, { find: "s2", decision: "drop", reason: "b" }] };
    expect(await doAll(rig.service, run, { extract: EXTRACTED as JsonValue, review: dropped })).toEqual(["extract 2", "review 2"]);
    expect((await rig.service.list({})).totals.analysed).toBe(2);
  });

  it("read on from the last line when the session goes on, under names the graph does not have", async () => {
    await rig.put(ID, TALK);
    await wholeRun(rig.service);
    const more = [...TALK, typed("One more thing I want you to keep in mind from today on: the dark theme is the one Nora uses, at every hour of the day."), says("Fine.")];
    await rig.put(ID, more);
    const { run } = await rig.service.start({});
    const { work } = await given(rig.service, run);
    const told = await rig.service.work(work);
    expect(told.assignment.piece).toMatchObject({ number: 2, from: 5, through: 6 });
    expect(told.files["text.txt"]).not.toContain("aloud");
    const find = { ...FIND, text: "Nora uses the dark theme at every hour.", quote: "the dark theme is the one Nora uses" };
    await rig.service.handIn({ work, result: { finds: [find] } });
    await doAll(rig.service, run, { review: { decisions: [{ find: "s1", decision: "keep" }] }, merge: { verdicts: [] } });
    expect((await signals()).map(({ sources }) => sources)).toEqual([["0c080000-s01:s1"], ["0c080000-s02:s1"]]);
  });
});

describe("work", () => {
  it("is given to one agent only, however many ask at once, and merges one at a time", async () => {
    for (const id of [ID, OTHER, THIRD]) await rig.put(id, TALK);
    // One of them takes one source, so there is something left for the other.
    const [a, b] = [await rig.service.start({ limit: 1 }), await rig.service.start({})];
    const ask = async (): Promise<{ then: string[]; works: WorkTold[] }> => {
      const got = await Promise.all([a, b, a, b, a].map(({ run }) => rig.service.next({ run })));
      return { then: got.map(({ then }) => then), works: got.flatMap(({ assignments }) => assignments.flatMap(({ works }) => works)) };
    };
    const { works } = await ask();
    expect(works.map(({ source }) => source.id).sort()).toEqual([ID, OTHER, THIRD]);
    for (const { work } of works) await rig.service.handIn({ work, result: EXTRACTED });
    const { works: reviews } = await ask();
    expect(reviews.map(({ step }) => step)).toEqual(["review", "review", "review"]);
    for (const { work } of reviews) await rig.service.handIn({ work, result: REVIEWED });
    const merges = await ask();
    expect(merges.works.map(({ step }) => step)).toEqual(["merge"]);
    // The other run waits for the one that merges, though none of its own agents works.
    expect(merges.then.sort()).toEqual(["do", "wait", "wait", "wait", "wait"]);
  });

  it("shows in the list as going on between two steps, and a failed one in its run, of the kinds that are asked for", async () => {
    await rig.put(ID, TALK);
    const { run } = await rig.service.start({});
    expect(await item()).toMatchObject({ state: "waiting" });
    const { work } = await given(rig.service, run);
    await rig.service.handIn({ work, result: EXTRACTED });
    expect(await item()).toMatchObject({ state: "waiting", goesOn: true, streams: [{ step: "review" }] });
    const review = await given(rig.service, run);
    expect((await rig.service.list({})).lastRun?.failedSources).toBeUndefined();
    rig.service.fail({ works: [review.work], reason: "No tokens were left" });
    // This run does not try it again.
    expect((await item())?.goesOn).toBeUndefined();
    const sessions = await rig.service.list({ kinds: ["session"] });
    expect(sessions).toMatchObject({ totals: { waiting: 1 }, lastRun: { run, failedSources: 1 }, running: [{ run }] });
    expect(await rig.service.list({ kinds: ["project"] })).toMatchObject({ totals: { waiting: 0 }, items: [], lastRun: null, running: [] });
  });

  it("of an agent that was ended for no fault of its own is given out as often as if it had not been tried", async () => {
    await rig.put(ID, TALK);
    for (let i = 0; i < 5; i += 1) {
      const { run } = await rig.service.start({ session: LEADER });
      await given(rig.service, run);
      rig.service.sessionEnded(LEADER, true);
      expect((await rig.service.list({})).lastRun).toMatchObject({ run, endedHow: "closed", steps: { stopped: 1 } });
    }
    expect((await item())?.state).toBe("waiting");
    for (let i = 0; i < 5; i += 1) {
      const { run } = await rig.service.start({ session: LEADER });
      if ((await rig.service.next({ run })).then !== "do") break;
      rig.service.sessionEnded(LEADER);
    }
    expect((await item())?.state).toBe("failed");
  });

  it("of an agent that is gone is given out again, and one that comes back late counts only when nobody has it", async () => {
    await rig.put(ID, TALK);
    const first = await rig.service.start({ session: LEADER });
    const { work } = await given(rig.service, first.run);
    rig.service.sessionEnded(LEADER);
    expect((await rig.service.list({})).lastRun).toMatchObject({ endedHow: "closed", steps: { stopped: 1 } });
    // The list does not say of a stopped one that a run goes on with it.
    expect((await item())?.goesOn).toBeUndefined();
    await expect(rig.service.next({ run: first.run })).rejects.toThrow("is over");
    const second = await rig.service.start({});
    const again = await given(rig.service, second.run);
    expect(again).toMatchObject({ step: "extract", source: ID });
    expect(await rig.service.handIn({ work, result: EXTRACTED })).toMatchObject({ ok: false, gone: expect.stringContaining("given to another agent") as string });
    later(SILENT_MS + 1000);
    await rig.service.list({});
    const third = await rig.service.start({});
    expect((await rig.service.list({})).running.map(({ run }) => run)).toEqual([third.run]);
    // Nobody has it now: what the second one found counts, once.
    expect(await rig.service.handIn({ work: again.work, result: EXTRACTED })).toMatchObject({ ok: true });
    expect(await rig.service.handIn({ work: again.work, result: EXTRACTED })).toEqual({ ok: true, already: true, told: {} });
    expect(all("SELECT find FROM finds")).toHaveLength(2);
    expect(await given(rig.service, third.run)).toMatchObject({ step: "review" });
  });

  it("that is given up is tried in the next two runs, then failed until the user says so", async () => {
    await rig.put(ID, TALK);
    const { run } = await rig.service.start({});
    const { work } = await given(rig.service, run);
    expect(rig.service.fail({ works: [work], reason: "no luck" })).toEqual({ works: [{ work, gaveUp: true, final: false }] });
    expect(await rig.service.next({ run })).toMatchObject({ assignments: [], then: "end" });
    rig.service.end(run);
    expect(await item()).toMatchObject({ state: "waiting", streams: [{ step: "extract", reason: "no luck", attempts: 1 }] });
    await giveUp(2);
    expect(await item()).toMatchObject({ state: "failed", streams: [{ step: "extract", piece: { part: 1, parts: 1 }, reason: "no luck 2", attempts: 3 }] });
    expect(await rig.service.next({ run: (await rig.service.start({})).run })).toMatchObject({ then: "end" });
    expect(await rig.service.retry({ sources: [session(ID)] })).toEqual({ sources: [{ source: session(ID), asked: ["knowledge"], why: null }] });
    expect(await wholeRun(rig.service)).toHaveLength(3);
    expect(await rig.service.retry({ sources: [session(ID)] })).toMatchObject({ sources: [{ asked: [], why: "nothing of it failed" }] });
  });

  it("of a session that leaves Done waits, and goes on from there", async () => {
    await rig.put(ID, TALK);
    const { run } = await rig.service.start({});
    await rig.service.handIn({ work: (await given(rig.service, run)).work, result: EXTRACTED });
    await rig.put(ID, TALK, { status: "active" });
    expect(await rig.service.next({ run })).toMatchObject({ assignments: [], then: "end" });
    expect(await item()).toMatchObject({ state: "waiting", streams: [{ step: "review", reason: expect.stringContaining("not Done any more") as string }] });
    await rig.put(ID, [...TALK, typed("And one more")]);
    expect(await given(rig.service, run)).toMatchObject({ step: "review" });
  });

  it("whose source cannot be read fails like any other", async () => {
    await rig.put(ID, TALK);
    const text = vi.spyOn(rig.copies, "get").mockRejectedValue(new Error("the disk is gone"));
    const { run } = await rig.service.start({});
    expect(await rig.service.next({ run })).toMatchObject({ then: "end" });
    expect(await item()).toMatchObject({ state: "waiting", streams: [{ reason: "the disk is gone", attempts: 1 }] });
    text.mockRestore();
  });

  it("is not begun while the graph cannot be written", async () => {
    vi.spyOn(rig.graph, "state").mockResolvedValue({ state: "refused", problem: "the folder is gone" });
    await expect(rig.service.start({ streams: ["knowledge"] })).rejects.toThrow("The knowledge graph cannot be written, so nothing is read for it: the folder is gone");
  });

  it("tells what each sub-agent spent on it", async () => {
    await rig.put(ID, TALK);
    const { run } = await rig.service.start({ session: LEADER });
    const { work } = await given(rig.service, run);
    await rig.service.handIn({ work, result: { finds: [] } });
    await rig.put(LEADER, TALK, { status: "active", subAgents: { a1: [uses("t1", "Bash", { command: `pomade-agents analysis hand-in --work ${work} --file r.json` }), says("Handed in.")].map((record) => ({ ...record, isSidechain: true })), a2: [uses("t1", "Bash", { command: "pomade-agents analysis list" })].map((record) => ({ ...record, isSidechain: true })) } });
    rig.service.end(run);
    await vi.waitFor(async () => expect((await rig.service.results(session(ID))).steps[0]?.spent?.tokens).toMatchObject({ input: 200, output: 20 }));
    expect((await item())?.spent?.tokens.input).toBe(200);
  });

  it("tells of works that one agent did together each one's share of its time and tokens, by their sizes, and its model", async () => {
    await rig.put(ID, TALK);
    await rig.put(OTHER, [...TALK, ...TALK, ...TALK]);
    const { run } = await rig.service.start({ session: LEADER });
    const { assignments } = await rig.service.next({ run });
    expect(assignments).toHaveLength(1);
    const works = assignments[0]?.works ?? [];
    expect(works).toHaveLength(2);
    const step = async (id: string): Promise<StepTold | undefined> => (await rig.service.results(session(id))).steps[0];
    later(60_000);
    await rig.service.handIn({ work: works[0]?.work ?? 0, result: { finds: [] } });
    // Its agent is not through yet, so nobody knows how long this one took.
    expect(await step(ID)).toMatchObject({ state: "done", ms: null });
    later(60_000);
    await rig.service.handIn({ work: works[1]?.work ?? 0, result: { finds: [] } });
    const its = works.map(({ work }) => uses(`t${work}`, "Bash", { command: `pomade-agents analysis hand-in --work ${work} --file r.json` }));
    await rig.put(LEADER, TALK, { status: "active", subAgents: { a1: [...its, uses("t9", "Bash", { command: "pomade-agents analysis work --id 999" })].map((record) => ({ ...record, isSidechain: true })) } });
    rig.service.end(run);
    await vi.waitFor(async () => expect((await step(ID))?.spent).not.toBeNull());
    const [one, other] = [await step(ID), await step(OTHER)];
    expect((one?.ms ?? 0) + (other?.ms ?? 0)).toBe(120_000);
    expect((one?.spent?.tokens.input ?? 0) + (other?.spent?.tokens.input ?? 0)).toBe(300);
    const [a, b] = works.map(({ piece }) => piece.tokens);
    expect(one?.spent?.tokens.input).toBe(Math.round((300 * (a ?? 0)) / ((a ?? 0) + (b ?? 0))));
    expect(one?.model).toMatch(/^claude-/);
    expect((await rig.service.results(session(ID))).readings[0]?.models).toEqual({ extract: [one?.model] });
  });

  it("is told at the end of its run: what came of it and what failed", async () => {
    await rig.put(ID, TALK);
    await rig.put(OTHER, TALK);
    const { run } = await rig.service.start({});
    const [first, second] = (await rig.service.next({ run })).assignments.flatMap(({ works }) => works);
    await rig.service.handIn({ work: first?.work ?? 0, result: EXTRACTED });
    rig.service.fail({ works: [second?.work ?? 0], reason: "no luck" });
    await doAll(rig.service, run);
    expect(rig.service.end(run)).toEqual({
      run,
      read: 1,
      knowledge: { new: 1, repeat: 0, replaces: 0, contradicts: 0 },
      contradictions: [],
      language: 0,
      suggestions: [],
      notes: 0,
      added: { suggestions: 0, notes: 0 },
      failed: [{ source: second?.source, title: `Session ${second?.source.id.slice(-2)}`, step: "extract", reason: "no luck" }],
    });
  });
});

describe("a kill", () => {
  /** Start `killed-hand-in.ts`, which stops for ever at `at`, and kill it there. */
  const killedAt = async (at: string, work: number): Promise<void> => {
    const child = spawn(process.execPath, [join(import.meta.dirname, "killed-hand-in.ts"), root, String(work), at], { stdio: ["ignore", "pipe", "inherit"] });
    const exit = once(child, "exit");
    await Promise.race([once(child.stdout, "data"), exit]);
    child.kill("SIGKILL");
    await exit;
  };

  it.each([["before-graph", 0], ["after-graph", 1]])("%s leaves nothing twice and nothing lost", async (at, there) => {
    await rig.put(ID, TALK);
    const { run } = await rig.service.start({});
    for (const step of ["extract", "review"]) await rig.service.handIn({ work: (await given(rig.service, run)).work, result: RESULTS[step] ?? null });
    const { work } = await given(rig.service, run);
    await killedAt(at, work);
    expect(all(`SELECT state FROM work WHERE id = ${work}`)).toEqual([{ state: "writing" }]);
    expect(await readFile(join(rig.graphFolder, "nodes.jsonl"), "utf8").then((text) => text.split('"signal"').length - 1, () => 0)).toBe(there);
    const other = rig.again();
    await other.service.resume();
    expect((await signals()).map(({ sources }) => sources)).toEqual([["0c080000-s01:s1"]]);
    expect((await other.service.results(session(ID))).knowledge[0]).toMatchObject({ verdict: "new", signal: "sig-000001" });
    expect((await other.service.list({})).totals).toMatchObject({ analysed: 1, running: 0 });
    other.service.stop();
    other.graph.stop();
  });
});

describe("what the user says", () => {
  const merged = async (): Promise<number> => {
    await rig.put(ID, TALK);
    await wholeRun(rig.service);
    return (await rig.service.results(session(ID))).knowledge[0]?.id ?? 0;
  };

  it("of a wrong find is kept with it and disputes its signal, until it is taken back", async () => {
    const id = await merged();
    expect(await rig.service.mark({ kind: "knowledge", id, wrong: true, note: "Only for new cards" })).toEqual({ mark: { note: "Only for new cards", markedAt: rig.clock.now.toISOString() }, signal: "sig-000001", status: "disputed" });
    expect((await rig.service.results(session(ID))).knowledge[0]?.mark?.note).toBe("Only for new cards");
    expect(await signals()).toMatchObject([{ status: "disputed" }]);
    // The same thing found again must be answered, and the merging agent is told why.
    await rig.put(OTHER, TALK);
    const { run } = await rig.service.start({});
    for (const step of ["extract", "review"]) await rig.service.handIn({ work: (await given(rig.service, run)).work, result: RESULTS[step] ?? null });
    const { work } = await given(rig.service, run);
    expect((await rig.service.work(work)).material.finds).toMatchObject([{ similar: [], disputed: [{ id: "sig-000001" }], mustAnswer: expect.stringContaining("the user marked it as wrong") as string }]);
    expect(problems(await rig.service.handIn({ work, result: { verdicts: [] } })).join()).toContain("disputed");
    expect(await rig.service.handIn({ work, result: { verdicts: [{ find: "s1", verdict: "repeat", target: "sig-000001" }] } })).toMatchObject({ ok: true, told: { repeated: 1 } });
    expect(await rig.service.mark({ kind: "signal", id: "sig-000001", wrong: false })).toEqual({ mark: null, signal: "sig-000001", status: "active" });
    await expect(rig.service.mark({ kind: "signal", id: "sig-000099", wrong: true })).rejects.toThrow("no signal sig-000099");
  });

  it("of a find that is not in the graph yet goes there with it", async () => {
    await rig.put(ID, TALK);
    const { run } = await rig.service.start({});
    await rig.service.handIn({ work: (await given(rig.service, run)).work, result: EXTRACTED });
    const [find, dropped] = (await rig.service.results(session(ID))).knowledge;
    for (const one of [find, dropped]) expect(await rig.service.mark({ kind: "knowledge", id: one?.id ?? 0, wrong: true })).toMatchObject({ signal: null, status: null });
    await doAll(rig.service, run);
    expect(await signals()).toMatchObject([{ status: "disputed" }]);
    expect((await rig.service.results(session(ID))).knowledge.map(({ mark }) => mark !== null)).toEqual([true, true]);
    expect(all("SELECT kind, id FROM marks ORDER BY kind")).toEqual([{ kind: "knowledge", id: String(dropped?.id) }, { kind: "signal", id: "sig-000001" }]);
  });

  it("of two that contradict each other settles which one holds", async () => {
    await merged();
    await rig.put(OTHER, TALK);
    await wholeRun(rig.service, { ...RESULTS, merge: { verdicts: [{ find: "s1", verdict: "contradicts", target: "sig-000001" }] } });
    expect(await rig.service.contradictions()).toMatchObject({ pairs: [[{ id: "sig-000002", entities: [{ id: "quizlab" }], sessions: [{ id: OTHER }] }, { id: "sig-000001", sessions: [{ id: ID }] }]] });
    for (const [undo, open] of [[false, 0], [true, 1]] as const) {
      expect(await rig.service.settle({ both: ["sig-000001", "sig-000002"], undo })).toEqual({ wrote: true });
      expect((await rig.service.contradictions()).pairs).toHaveLength(open);
    }
    expect(await rig.service.settle({ holds: "sig-000001", gives: "sig-000002" })).toEqual({ wrote: true });
    expect(await rig.service.settle({ holds: "sig-000001", gives: "sig-000002" })).toEqual({ wrote: false });
    expect(await rig.service.contradictions()).toEqual({ pairs: [] });
    expect((await signals()).map(({ status }) => status)).toEqual(["active", "superseded"]);
    await expect(rig.service.settle({ holds: "sig-000002", gives: "sig-000001" })).rejects.toThrow("replaced already");
  });
});

describe("the facts", () => {
  it("are counted of a job's session too, which is no item of the list, and again when it grows", async () => {
    await rig.put(ID, TALK, { kind: "job" });
    await rig.countFacts();
    expect((await rig.service.results(session(ID))).facts?.user.words).toBeGreaterThan(20);
    expect(all("SELECT source_id, stream, state, read_through FROM progress")).toEqual([{ source_id: ID, stream: "facts", state: "read", read_through: TALK.length }]);
    expect((await rig.service.list({})).items).toEqual([]);
    const heard: unknown[] = [];
    rig.service.onChange((changed) => heard.push(changed));
    await rig.put(ID, [...TALK, typed("One more")], { kind: "job" });
    await vi.waitFor(() => expect(all("SELECT read_through FROM progress")).toEqual([{ read_through: TALK.length + 1 }]));
    await vi.waitFor(() => expect(heard).not.toEqual([]));
  });

  it("that cannot be counted are failed in the list after three starts of the app, with the reason, until the user tries again", async () => {
    await rig.put(ID, TALK, { kind: "job" });
    const archive = join(rig.data, "sessions/claude", `${ID}.tar.gz`);
    const whole = await readFile(archive);
    await writeFile(archive, "not an archive");
    for (const items of [0, 0, 1, 1]) {
      await rig.countFacts();
      expect((await rig.service.list({})).items).toHaveLength(items);
      await rig.stop();
      rig = rig.again();
    }
    await rig.countFacts();
    expect(await item()).toMatchObject({ state: "failed", streams: [{ stream: "facts", state: "failed", attempts: 3, reason: expect.any(String) as string }] });
    expect(await rig.service.retry({ sources: [session(OTHER)] })).toMatchObject({ sources: [{ why: "nothing of it failed" }] });
    await writeFile(archive, whole);
    expect(await rig.service.retry({ sources: [session(ID)] })).toMatchObject({ sources: [{ why: null }] });
    await rig.countFacts();
    expect(await item()).toBeUndefined();
    expect((await rig.service.results(session(ID))).facts?.user.messages).toBe(2);
  });
});

describe("the changes", () => {
  it("are told together, after the reads know them", async () => {
    const heard: unknown[] = [];
    rig.service.onChange((changed) => heard.push(changed));
    await rig.put(ID, TALK);
    const { run } = await rig.service.start({});
    await given(rig.service, run);
    await vi.waitFor(() => expect(heard).toHaveLength(1));
    expect(heard).toEqual([{ epoch: expect.any(String) as string, revision: 1 }]);
  });
});
