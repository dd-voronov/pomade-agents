// The language stream over sessions and documents, from a session that is Done to the finds others read.

import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { JsonValue } from "pomade-kit/protocol";

import type { HandInAnswer } from "../../../shared/analysis-runs.ts";
import type { LanguageFindsParams } from "../../../shared/language.ts";
import { claude } from "../test-transcripts.ts";
import { ID, OTHER, given, openRig, session, type Rig } from "./test-rig.ts";

const { typed, says } = claude;
const TALK = [typed("I am agree with you: every question should be read aloud, because Nora she learn by ear, and she learn fast."), says("Then the app reads each question aloud now."), typed("Good. Please to make the release on Friday after the tests.")];
const AGREE = { type: "mistake", language: "en", quote: "I am agree with you", finding: "I agree with you", line: 1, habit: "to be with a verb" };
const LEARN = { type: "mistake", language: "en", quote: "she learn by ear", finding: "she learns by ear", habit: "third person s", also: ["she learn fast"] };
const STYLE = { type: "style", language: "en", quote: "Good. Please", finding: "One word of praise, then the next task", situation: "to an agent, giving a task" };

let root: string;
let rig: Rig;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-language-")));
  rig = openRig(root);
  rig.language.off = null;
});
afterEach(async () => {
  rig.service.stop();
  rig.graph.stop();
  await rm(root, { recursive: true, force: true });
});

/** Take the next work of the stream. */
const work = async (): Promise<number> => {
  const { run } = await rig.service.start({ streams: ["language"] });
  return (await rig.service.next({ run })).assignments[0]?.works[0]?.work ?? 0;
};
const handIn = async (finds: unknown, more = {}): Promise<HandInAnswer> => rig.service.handIn({ work: await work(), result: { finds, ...more } as JsonValue, skill: "1" });
const problems = (answer: HandInAnswer): string => ("problems" in answer ? answer.problems.join("\n") : "");
const finds = async (params: LanguageFindsParams = {}): Promise<unknown[]> => (await rig.service.languageFinds(params)).finds.map(({ quote }) => quote);

describe("the language step", () => {
  it("gives both sides of the talk with what is known of it, and keeps what is handed in with its place and surroundings", async () => {
    await rig.put(ID, TALK);
    const id = await work();
    const told = await rig.service.work(id);
    expect(told).toMatchObject({ assignment: { stream: "language", step: "language" }, material: { session: { id: ID, project: "quizlab" }, atMost: 40, habits: [] } });
    expect(told.files["text.txt"]).toContain("AGENT: Then the app reads each question aloud now.");
    expect(await rig.service.handIn({ work: id, result: { finds: [AGREE, LEARN, STYLE] }, skill: "1" })).toEqual({ ok: true, told: { finds: 3 } });
    const results = await rig.service.results(session(ID));
    expect(results.language).toMatchObject([
      { type: "mistake", quote: AGREE.quote, line: 1, saidAt: "2026-11-20T09:01:00.000Z", context: expect.stringContaining("every question should be read aloud") as string, times: 1, draft: null, mark: null },
      { quote: LEARN.quote, habit: "third person s", times: 2 },
      { type: "style", situation: STYLE.situation, line: 3 },
    ]);
    expect(results.item.streams.find(({ stream }) => stream === "language")).toMatchObject({ state: "analysed", counts: { finds: 3 } });
    expect(results.steps).toMatchObject([{ step: "language", skill: "1", state: "done" }]);
    // The next agent uses the same names for the same habits.
    await rig.put(OTHER, TALK);
    expect((await rig.service.work(await work())).material.habits).toEqual([{ habit: "third person s", type: "mistake", finds: 1 }, { habit: "to be with a verb", type: "mistake", finds: 1 }]);
  });

  it("gives an agent's draft from before the piece when the user changes it there", async () => {
    const draft = "Dear Nora, I would be delighted to discuss the schedule of the quiz with you. Kind regards, Sam";
    const before = [...TALK, says(draft)];
    await rig.put(ID, before);
    const { run } = await rig.service.start({ streams: ["language"] });
    await rig.service.handIn({ work: (await rig.service.next({ run })).assignments[0]?.works[0]?.work ?? 0, result: { finds: [] } });
    rig.service.end(run);
    await rig.put(ID, [...before, typed(draft.replace("I would be delighted", "I'm glad")), typed("Send it to her today, and tell me what she answers to you about the quiz, please, I am curious about it.")]);
    const { files } = await rig.service.work(await work());
    expect(files["drafts.txt"]).toBe(`L4 AGENT: ${draft}\n`);
    expect(files["text.txt"]).toContain("[like L4, changed] Dear Nora, I'm glad");
  });

  it("tells every problem of a result at once and keeps nothing of it", async () => {
    await rig.put(ID, TALK);
    const answer = await handIn(
      [
        { ...AGREE, type: "typo", language: "English" },
        { ...AGREE, quote: "Then the app reads each question", draft: "aloud now" },
        { ...AGREE, finding: "i am agree  with you" },
        { ...STYLE, situation: " " },
        { ...LEARN, also: ["nobody said"] },
        { ...LEARN, better: "x" },
        { type: "mistake", language: "en" },
      ],
      { own: [{ line: 1, why: "They say so" }] },
    );
    const told = problems(answer);
    for (const part of ["finds[0] needs type, one of", 'needs language, the quote\'s, as "en"; it has "English"', "finds[1] needs change", "finds[1] quotes an agent (L2)", "finds[2] has a finding that says the same", "finds[3] needs situation", "finds[4] also[0] has a quote that is not in the text", 'finds[5] has an unknown key "better"', "says the same type of the same quote", "finds[6] needs quote", "finds[6] needs finding", "own names L1, but there is no paste at L1"]) expect(told).toContain(part);
    for (const result of [null, [], { finds: 1 }]) expect(problems(await rig.service.handIn({ work: 1, result }))).toContain("The result is");
    expect((await rig.service.languageFinds({ wrong: true })).total).toEqual({ finds: 0, times: 0 });
    const many = Array.from({ length: 41 }, () => AGREE);
    expect(problems(await rig.service.handIn({ work: 1, result: { finds: many } }))).toContain("There are 41 finds: hand in at most 40");
  });
});

describe("a session read once more", () => {
  it("keeps the finds of both readings, and counts those and the words of the last one only", async () => {
    await rig.put(ID, TALK);
    await handIn([AGREE, LEARN, STYLE]);
    rig.service.end(1);
    const before = await rig.service.languageFinds({});
    expect(before.finds.map(({ reading }) => reading)).toEqual([1, 1, 1]);
    const asked = await rig.service.again({ sources: [session(ID)], streams: ["language"] });
    expect(asked).toEqual({ sources: [{ source: session(ID), asked: ["language"], why: null }] });
    // Until the new reading has begun, the one before is the last.
    expect(await rig.service.languageFinds({})).toEqual(before);
    await handIn([AGREE]);
    const { language, item, readings } = await rig.service.results(session(ID));
    expect(language.map(({ reading, quote }) => [reading, quote])).toEqual([[1, AGREE.quote], [1, LEARN.quote], [1, STYLE.quote], [2, AGREE.quote]]);
    expect(readings).toMatchObject([{ stream: "language", number: 1, skills: { language: ["1"] } }, { stream: "language", number: 2, skills: { language: ["1"] }, graphs: [] }]);
    expect(item.streams.find(({ stream }) => stream === "language")).toMatchObject({ state: "analysed", counts: { finds: 1 } });
    const now = await rig.service.languageFinds({});
    expect(now).toMatchObject({ finds: [{ reading: 2, quote: AGREE.quote }], total: { finds: 1, times: 1 }, habits: [{ habit: AGREE.habit, finds: 1 }] });
    expect(before.words.all).toBeGreaterThan(0);
    expect(now.words).toEqual(before.words);
  });
});

describe("the switch of a project", () => {
  it("leaves the session out of the stream only, and says why when it is asked for", async () => {
    rig.language.off = "it is switched off for the project quizlab (Settings)";
    await rig.put(ID, TALK);
    expect((await rig.service.list({})).items[0]?.streams.map(({ stream }) => stream)).toEqual(["knowledge"]);
    expect(await rig.service.ask({ sources: [session(ID)] })).toEqual({ sources: [{ source: session(ID), asked: ["knowledge"], why: null, left: [{ stream: "language", why: "it is switched off for the project quizlab (Settings)" }] }] });
    await expect(rig.service.start({ streams: ["language"], sources: [session(ID)] })).rejects.toThrow("it is switched off for the project quizlab");
    rig.language.off = null;
    expect((await rig.service.list({})).items[0]?.streams.map(({ stream }) => stream)).toEqual(["knowledge", "language"]);
  });
});

describe("a graph that cannot be used", () => {
  it("holds up its own stream, not this one, and the start says why", async () => {
    await rig.put(ID, TALK);
    await mkdir(rig.graphFolder, { recursive: true });
    await writeFile(join(rig.graphFolder, "nodes.jsonl"), "");
    const { run, streams, waiting, left } = await rig.service.start({});
    expect([streams, waiting, left]).toEqual([["language"], 1, [{ stream: "knowledge", why: expect.stringContaining("edges.jsonl") as string }]]);
    expect((await rig.service.next({ run })).assignments[0]?.step).toBe("language");
    rig.service.end(run);
    expect((await rig.service.start({ sources: [session(ID)] })).streams).toEqual(["language"]);
    await expect(rig.service.start({ streams: ["knowledge", "language"] })).rejects.toThrow("edges.jsonl");
  });
});

describe("the finds for others", () => {
  it("are told by type, project, days, situation, habit and source, with the user's words of the same sources and days", async () => {
    await rig.put(ID, TALK);
    await handIn([AGREE, LEARN, STYLE]);
    expect(await rig.service.addDocument({ name: "letter.md", text: "Dear Nora, he go home. Привет.", for: "Nora, my manager", writtenAt: "2026-10-05T10:00:00.000Z" })).toMatchObject({ ok: true });
    await handIn([{ ...AGREE, quote: "he go home", finding: "he goes home", habit: "Third person s", line: 1 }]);

    const all = await rig.service.languageFinds({});
    expect(all).toMatchObject({
      total: { finds: 4, times: 5 },
      byType: { mistake: { finds: 3, times: 4 }, style: { finds: 1, times: 1 }, structure: { finds: 0, times: 0 } },
      habits: [{ habit: "third person s", finds: 2, times: 3, lastAt: "2026-11-20T09:01:00.000Z" }, { habit: "to be with a verb", times: 1 }],
      words: { all: 38, latin: 37, cyrillic: 1, other: 0 },
    });
    expect(all.finds.map(({ source, project }) => [source.id, project])).toEqual([[ID, "quizlab"], [ID, "quizlab"], [ID, "quizlab"], ["letter.md", null]]);
    expect(await finds({ types: ["style"] })).toEqual([STYLE.quote]);
    expect(await finds({ habit: "THIRD person s" })).toEqual([LEARN.quote, "he go home"]);
    expect(await finds({ situation: "manager nora" })).toEqual(["he go home"]);
    expect(await finds({ project: "__workspace__" })).toEqual(["he go home"]);
    expect(await finds({ source: session(ID), limit: 1 })).toHaveLength(1);
    expect(await finds({ language: "ru" })).toEqual([]);
    const october = await rig.service.languageFinds({ from: "2026-10-05", to: "2026-10-05" });
    expect([october.total.finds, october.words.all]).toEqual([1, 6]);
    expect((await rig.service.languageFinds({ project: "quizlab", kind: "session" })).words.all).toBe(32);
  });

  it("leave out what the user marked as wrong until it is asked for", async () => {
    await rig.put(ID, TALK);
    await handIn([AGREE, LEARN]);
    const id = (await rig.service.results(session(ID))).language[0]?.id ?? 0;
    await rig.service.mark({ kind: "language", id, wrong: true, note: "On purpose" });
    expect(await rig.service.languageFinds({})).toMatchObject({ total: { finds: 1 }, finds: [{ quote: LEARN.quote }] });
    expect((await rig.service.languageFinds({ wrong: true })).finds.find(({ mark }) => mark !== null)).toMatchObject({ quote: AGREE.quote, mark: { note: "On purpose" } });
  });
});

it("gives the finds of a reading that is named, beside every reading with its model and dates", async () => {
  const read = async (quote: string, model: string): Promise<void> => {
    const { run } = await rig.service.start({ streams: ["language"] });
    const { work } = await given(rig.service, run);
    expect(await rig.service.handIn({ work, result: { finds: [{ type: "style", language: "en", quote, finding: "Says it outright", situation: "to an agent" }] }, skill: "3" })).toMatchObject({ ok: true });
    rig.service.end(run);
    rig.database.use((db) => db.prepare("UPDATE work SET model = ? WHERE id = ?").run(model, work));
  };
  const source = session(ID);
  await rig.put(ID, TALK);
  await read("every question should be read aloud", "claude-opus-4-8");
  await rig.service.again({ sources: [source], streams: ["language"] });
  await read("Please to make the release on Friday", "claude-sonnet-5");
  const ask = async (params: LanguageFindsParams): Promise<unknown> => {
    const { finds, readings, total, words } = await rig.service.languageFinds(params);
    return [finds.map(({ quote }) => quote), total.finds, words.all > 0, readings?.map(({ reading, models, finds: n, skills, endedAt }) => [reading, models, n, skills, endedAt !== null])];
  };
  const both = [[1, ["claude-opus-4-8"], 1, ["3"], true], [2, ["claude-sonnet-5"], 1, ["3"], true]];
  expect(await ask({ source })).toEqual([["Please to make the release on Friday"], 1, true, both]);
  expect(await ask({ source, reading: 1 })).toEqual([["every question should be read aloud"], 1, true, both]);
  expect(await ask({ reading: 2 })).toEqual([["Please to make the release on Friday"], 1, true, both]);
  expect(await ask({ source, reading: 3 })).toEqual([[], 0, false, both]);
  expect(await ask({})).toEqual([["Please to make the release on Friday"], 1, true, undefined]);
});
