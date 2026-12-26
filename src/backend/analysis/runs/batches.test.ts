// Works given to one agent together: what goes together and when, what becomes of the others when one fails or the agent is gone, and how the one
// that leads a run waits. The streams here are made up, so that each piece has the size the test needs.

import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { NextAnswer } from "../../../shared/analysis-runs.ts";
import { FIRST_MODELS, type StepModels } from "../../../shared/analysis-models.ts";
import type { WorkSpent } from "../analysis.ts";
import { analysisDatabase, type AnalysisDatabase } from "../database.ts";
import { rows } from "./rows.ts";
import { SILENT_MS, createAnalysisRuns, type AnalysisRuns, type AnalysisRunsOptions } from "./runs.ts";
import type { StepDef, StreamDef } from "./streams.ts";

let folder: string;
let database: AnalysisDatabase;
let runs: AnalysisRuns;
let clock: Date;
/** The sessions that wait, by id: the size of each of their pieces. The first letter is the project. */
let sessions: Record<string, number[]>;
let settings: { models: StepModels; agents: number };
let merging: Record<string, number>;
const spentOnWork = vi.fn<AnalysisRunsOptions["spentOnWork"]>();

const step = (name: string, more: Partial<StepDef> = {}): StepDef => ({
  step: name,
  skill: `analysis-${name}`,
  most: 90,
  material: () => Promise.resolve({ material: {}, files: {} }),
  accept: (_context, result) => Promise.resolve(result === "bad" ? { ok: false, problems: ["bad"] } : { ok: true, value: { over: result === "nothing" } }),
  ...more,
});
const K = 1000;
const knowledge: StreamDef = {
  stream: "knowledge",
  sources: [
    {
      kind: "session",
      candidates: () => Promise.resolve(Object.keys(sessions).map((id, i) => ({ id, version: "1", readyAt: new Date(Date.UTC(2026, 10, 20, 0, i)).toISOString() }))),
      ask: () => Promise.resolve(null),
      text: (id) => Promise.resolve({ rules: 1, through: 100, pieces: (sessions[id] ?? []).map((tokens, i) => ({ from: i + 1, through: i + 1, tokens: tokens * K, text: id })) }),
    },
  ],
  steps: [
    step("extract", { most: 90 * K }),
    step("review", { most: 100 * K, size: ({ piece }) => Promise.resolve(piece.tokens + K) }),
    step("merge", { most: 70 * K, oneAtATime: true, size: ({ piece }) => Promise.resolve((merging[piece.source.id] ?? 10) * K) }),
  ],
  counts: () => new Map(),
};
const language: StreamDef = { ...knowledge, stream: "language", steps: [step("language", { most: 90 * K })] };

beforeEach(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), "pa-batches-")));
  database = analysisDatabase(folder);
  clock = new Date("2026-11-21T00:00:00.000Z");
  sessions = {};
  merging = {};
  settings = { models: { ...FIRST_MODELS }, agents: 4 };
  spentOnWork.mockReset().mockResolvedValue(new Map());
  runs = createAnalysisRuns({ database, streams: [knowledge, language], spentOnWork, skillPath: (name) => `/skills/${name}/SKILL.md`, projectOf: ({ id }) => id.slice(0, 1), settings: () => settings, now: () => clock, log: () => undefined });
});
afterEach(async () => {
  runs.stop();
  await rm(folder, { recursive: true, force: true });
});

const later = (ms: number): void => void (clock = new Date(clock.getTime() + ms));
/** "extract a1 a2": each assignment with its sources. */
const told = ({ assignments }: NextAnswer): string[] => assignments.map((one) => [one.step, ...one.works.map(({ source, piece }) => (piece.parts > 1 ? `${source.id}/${piece.part}` : source.id))].join(" "));
const numbers = ({ assignments }: NextAnswer): number[][] => assignments.map(({ works }) => works.map(({ work }) => work));
const start = async (more: Parameters<AnalysisRuns["start"]>[0] = {}): Promise<number> => (await runs.start({ limit: 100, streams: ["knowledge"], ...more })).run;
const next = (run: number): Promise<NextAnswer> => runs.next({ run });
const handIn = async (works: readonly number[] = [], result = "good"): Promise<void> => {
  for (const work of works) expect(await runs.handIn({ work, result })).toMatchObject({ ok: true });
};

describe("a batch", () => {
  it("is what one agent reads, with its model and all it is told; as many are given at once as may work", async () => {
    sessions = { a1: [30], b1: [30], a2: [30], c1: [80], c2: [50, 60], d1: [10], d2: [10] };
    settings = { models: { ...FIRST_MODELS, extract: "haiku" }, agents: 3 };
    const run = await start();
    const first = await next(run);
    expect(told(first)).toEqual(["extract a1 a2 b1", "extract c1 d1", "extract c2/1 d2"]);
    expect(first).toMatchObject({ then: "do", out: [{ works: [1, 2, 3], step: "extract" }, { works: [4, 5] }, { works: [6, 7] }] });
    expect(first.assignments[0]).toMatchObject({ model: "haiku", skill: "analysis-extract", skillPath: "/skills/analysis-extract/SKILL.md" });
    expect(first.assignments[0]?.task).toBe("Do the works 1, 2 and 3 of the session analysis, in this order. Read the file /skills/analysis-extract/SKILL.md and follow it to its end, for each of these works. Do it yourself: start no sub-agent. Your last message is only what the skill asks for, one line for each work.");
    expect(await next(run)).toMatchObject({ assignments: [], then: "wait" });
    // An agent that has one of its works left still has its place.
    await handIn([4]);
    expect(await next(run)).toMatchObject({ assignments: [], then: "wait" });
    await handIn([5], "nothing");
    const more = await next(run);
    expect(told(more)).toEqual(["review c1"]);
    expect(more.assignments[0]).toMatchObject({ model: "opus", task: expect.stringMatching(/^Do work 8 of the session analysis\. .* only what the skill asks for\.$/) as string });
  });

  it("is on the models and as many at a time as the run was started with, before what the settings say", async () => {
    sessions = { a1: [80], a2: [80], a3: [80] };
    const run = await start({ models: { extract: "opus" }, agents: 1 });
    const { assignments } = await next(run);
    expect(assignments.map(({ model }) => model)).toEqual(["opus"]);
    await handIn(assignments[0]?.works.map(({ work }) => work));
    expect((await next(run)).assignments).toMatchObject([{ step: "review", model: "opus" }]);
  });

  it("of what was read together goes on together, once all of it is handed in", async () => {
    sessions = { a1: [45], a2: [44] };
    const run = await start();
    const [read = []] = numbers(await next(run));
    await handIn(read.slice(0, 1));
    expect(await next(run)).toMatchObject({ assignments: [], then: "wait" });
    await handIn(read.slice(1));
    expect(told(await next(run))).toEqual(["review a1 a2"]);
  });

  it("keeps what was handed in when its agent breaks off, and gives up the rest", async () => {
    sessions = { a1: [10], a2: [10], a3: [10] };
    const run = await start();
    const [read = []] = numbers(await next(run));
    await handIn(read.slice(0, 1));
    expect(runs.fail({ works: read, reason: "it broke off" })).toEqual({ works: [{ work: 1, gaveUp: false, final: false }, { work: 2, gaveUp: true, final: false }, { work: 3, gaveUp: true, final: false }] });
    // The others wait for the next run, and this one ends without them.
    const review = await next(run);
    expect(told(review)).toEqual(["review a1"]);
    await handIn(numbers(review)[0]);
    const merge = await next(run);
    expect(told(merge)).toEqual(["merge a1"]);
    await handIn(numbers(merge)[0]);
    expect((await next(run)).then).toBe("end");
    runs.end(run);
    expect(told(await next(await start()))).toEqual(["extract a2 a3"]);
  });

  it("of an agent of which nothing was heard for hours is taken back, counted from the last work it handed in", async () => {
    sessions = { a1: [10], a2: [10] };
    const run = await start();
    const [[one = 0, two = 0] = []] = numbers(await next(run));
    later(SILENT_MS - 1000);
    await handIn([one]);
    later(SILENT_MS - 1000);
    expect(await next(run)).toMatchObject({ assignments: [], then: "wait", out: [{ works: [two] }] });
    later(2000);
    expect(told(await next(run))).toEqual(["review a1"]);
    expect(database.use((db) => rows(db, "SELECT state FROM work WHERE id = ?", two))).toEqual([{ state: "stopped" }]);
    // Late, and nobody else has it: it counts.
    await handIn([two]);
  });
});

describe("a whole run", () => {
  it("over four small sessions and a long one takes fewer than half as many agents as it has works, and none gets much over 100,000 tokens", async () => {
    sessions = { a1: [8], a2: [8], b1: [8], c1: [8], d1: [80, 45] };
    const run = await start({ streams: ["knowledge", "language"] });
    const agents: { step: string; works: number; tokens: number }[] = [];
    for (let given = await next(run); given.then !== "end"; given = await next(run)) {
      expect(given.then).toBe("do");
      for (const { step: name, works } of given.assignments) {
        agents.push({ step: name, works: works.length, tokens: works.reduce((sum, { piece }) => sum + piece.tokens, 0) });
        await handIn(works.map(({ work }) => work));
      }
    }
    const count = (name: string): number => agents.filter((one) => one.step === name).length;
    expect({ extract: count("extract"), review: count("review"), merge: count("merge"), language: count("language") }).toEqual({ extract: 2, review: 2, merge: 1, language: 2 });
    const works = agents.reduce((sum, one) => sum + one.works, 0);
    expect(works).toBe(24);
    expect(agents.length * 2).toBeLessThan(works);
    for (const { tokens } of agents.filter((one) => one.step !== "merge")) expect(tokens).toBeLessThanOrEqual(90 * K);
  });
});

describe("the step that is done by one agent at a time", () => {
  /** Bring all that waits before the merge. */
  const reviewed = async (run: number, results: Record<string, string> = {}): Promise<NextAnswer> => {
    for (;;) {
      const answer = await next(run);
      if (answer.then !== "do" || answer.assignments.some((one) => one.step === "merge")) return answer;
      for (const { work, source } of answer.assignments.flatMap(({ works }) => works)) await handIn([work], results[source.id]);
    }
  };

  it("waits until nothing more can come, and then gets all of it", async () => {
    sessions = { a1: [80], a2: [80], a3: [80] };
    const run = await start({ agents: 2 });
    const first = await next(run);
    expect(told(first)).toEqual(["extract a1", "extract a2"]);
    await handIn(numbers(first)[0]);
    await handIn(numbers(await next(run))[0]);
    // One is reviewed, but another is still read, and a third can be.
    expect(told(await next(run))).toEqual(["extract a3"]);
    await handIn(numbers(first)[1], "nothing");
    expect(await next(run)).toMatchObject({ assignments: [], then: "wait" });
    runs.fail({ works: [4], reason: "too long" });
    // The last one failed: nothing more can come.
    expect(told(await next(run))).toEqual(["merge a1"]);
  });

  it("begins when it has enough to do, and what is left waits for its turn", async () => {
    sessions = { a1: [40], a2: [40], a3: [40], a4: [40] };
    merging = { a1: 40, a2: 40, a3: 40, a4: 10 };
    const run = await start();
    const first = await reviewed(run);
    expect(told(first)).toEqual(["merge a1 a4"]);
    expect(await next(run)).toMatchObject({ assignments: [], then: "wait" });
    await handIn(numbers(first)[0]);
    const second = await next(run);
    expect(told(second)).toEqual(["merge a2"]);
    await handIn(numbers(second)[0]);
    expect(told(await next(run))).toEqual(["merge a3"]);
  });

  it("keeps the pieces of a session in their order", async () => {
    sessions = { a1: [80, 80, 5] };
    merging = { a1: 40 };
    const run = await start();
    const merges: string[] = [];
    for (let answer = await reviewed(run); answer.then === "do"; answer = await next(run)) {
      merges.push(...told(answer));
      await handIn(numbers(answer)[0]);
    }
    expect(merges).toEqual(["merge a1/1", "merge a1/2", "merge a1/3"]);
  });

  it("gives a work only after the one before it is settled, for it builds on that", async () => {
    sessions = { a1: [10], a2: [10] };
    const run = await start();
    const [[one = 0, two = 0] = []] = numbers(await reviewed(run));
    await expect(runs.work(two)).rejects.toThrow(`Work ${two} builds on work ${one}: hand that one in first, or give it up`);
    expect((await runs.work(one)).assignment).toMatchObject({ work: one, step: "merge" });
    runs.fail({ works: [one], reason: "no luck" });
    expect((await runs.work(two)).assignment).toMatchObject({ work: two });
  });

  it("is held by one run for all its batch, and another run waits and is woken", async () => {
    sessions = { a1: [10], a2: [10], b1: [10] };
    const one = await start({ sources: [{ kind: "session", id: "a1" }, { kind: "session", id: "a2" }] });
    const other = await start({ sources: [{ kind: "session", id: "b1" }] });
    const [mine = []] = numbers(await reviewed(one));
    expect(mine).toHaveLength(2);
    expect(await reviewed(other)).toMatchObject({ assignments: [], out: [], then: "wait" });
    await handIn(mine.slice(0, 1));
    expect((await next(other)).then).toBe("wait");
    const woken = runs.next({ run: other, waitMs: 5000 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    runs.fail({ works: mine.slice(1), reason: "no luck" });
    expect(await woken).toMatchObject({ then: "again" });
    expect(told(await next(other))).toEqual(["merge b1"]);
  });
});

describe("waiting", () => {
  it("ends as soon as a work comes back, gives nothing by itself and stops nobody else", async () => {
    sessions = { a1: [10] };
    const run = await start();
    const [read = []] = numbers(await next(run));
    const waited = runs.next({ run, waitMs: 5000 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    await handIn(read);
    expect(await waited).toMatchObject({ assignments: [], then: "again" });
    // Whoever asked may be gone: nothing went with that answer.
    expect(database.use((db) => rows(db, "SELECT step FROM work WHERE state = 'given'"))).toEqual([]);
    expect(told(await next(run))).toEqual(["review a1"]);
  });

  it("says so when its time is over, and ends with the app", async () => {
    sessions = { a1: [10] };
    const run = await start();
    await next(run);
    expect(await runs.next({ run, waitMs: 10 })).toMatchObject({ then: "wait", out: [{ works: [1], step: "extract" }] });
    const waited = runs.next({ run, waitMs: 5000 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    runs.stop();
    expect(await waited).toMatchObject({ then: "again" });
  });
});

describe("what an agent spent", () => {
  it("is asked for with the size of each of its works, and kept with the model", async () => {
    sessions = { a1: [10], a2: [30] };
    const run = await start({ session: "lead" });
    const [read = []] = numbers(await next(run));
    await handIn(read, "nothing");
    const spent = { tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }, costUsd: null };
    spentOnWork.mockResolvedValue(new Map<number, WorkSpent>([[1, { spent, model: "claude-sonnet-5" }]]));
    runs.end(run);
    await vi.waitFor(() => expect(database.use((db) => rows(db, "SELECT model, spent FROM work ORDER BY id"))).toEqual([{ model: "claude-sonnet-5", spent: JSON.stringify(spent) }, { model: null, spent: null }]));
    expect(spentOnWork).toHaveBeenCalledWith("lead", new Map([[1, 10 * K], [2, 30 * K]]));
  });
});
