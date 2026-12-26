// "How we work" over real copies, a real database and a real graph: which sessions it covers and when, what its agent is told, what of a result is
// taken, and what the user makes of a suggestion.

import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { JsonValue } from "pomade-kit/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { HandInAnswer } from "../../../shared/analysis-runs.ts";
import type { Suggestion } from "../../../shared/suggestions.ts";
import { claude, minute, type Rec } from "../test-transcripts.ts";
import { rows } from "../runs/rows.ts";
import { ID, LEADER, OTHER, RESULTS, TALK, THIRD, doAll, given, openRig, session, wholeRun, type Rig } from "../runs/test-rig.ts";
import { SESSIONS_AT_ONCE } from "./projects-source.ts";

const { typed, says, uses, result } = claude;
const PROJECT = { kind: "project", id: "quizlab" } as const;
const AIM = { optimiseFor: "speed" };
const RULE = "Always ask me before you run the whole test suite.";
/** The user says a rule, and the agent waits twelve minutes for the tests. */
const SLOW: Rec[] = [
  typed(`${RULE} It takes so long, and I sit here with nothing to do until it is over.`),
  { ...uses("t1", "Bash", { command: "npm test" }), timestamp: minute(2) },
  { ...result("t1", "ok"), timestamp: minute(14) },
  { ...says("All of it passes."), timestamp: minute(15) },
];
const QUOTE = { session: ID, quote: RULE };
const SUGGESTION = {
  title: "Ask before the whole test suite",
  text: "Run only the tests of what you changed. Ask the user before you run the whole suite.",
  why: "The whole suite held the session up for twelve minutes.",
  for: "project",
  strength: "strong",
  proof: [QUOTE, { session: ID, number: "testMin", value: 12 }],
};

let root: string;
let rig: Rig;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-how-we-work-")));
  rig = openRig(root);
});
afterEach(async () => {
  rig.service.stop();
  rig.graph.stop();
  await rm(root, { recursive: true, force: true });
});

const later = (): void => void (rig.clock.now = new Date(rig.clock.now.getTime() + 60_000));
const start = (more: object = {}) => rig.service.start({ streams: ["work"], options: AIM, ...more });
const waiting = async () => (await rig.service.suggestions({})).waiting;
/** Start a run and get its one work, with what its agent is told. */
async function begin(more: object = {}): Promise<{ run: number; work: number; material: Record<string, JsonValue> }> {
  const { run } = await start(more);
  const { work } = await given(rig.service, run);
  return { run, work, material: (await rig.service.work(work)).material };
}
const handIn = (work: number, ...suggestions: unknown[]): Promise<HandInAnswer> => rig.service.handIn({ work, result: { suggestions } as JsonValue, skill: "1" });
const problems = (answer: HandInAnswer): string => ("problems" in answer ? answer.problems.join("\n") : `taken: ${JSON.stringify(answer)}`);
/** A run that hands in these for the session SLOW. */
async function suggested(...suggestions: unknown[]): Promise<Suggestion[]> {
  await rig.put(ID, SLOW);
  const { run, work } = await begin();
  expect(await handIn(work, ...suggestions)).toMatchObject({ ok: true, told: { suggestions: suggestions.length } });
  rig.service.end(run);
  return (await rig.service.suggestions({})).suggestions.map(({ id }) => rig.service.suggestion(id)).reverse();
}

describe("a run", () => {
  it("is apart from the others: only when it is named, alone, and with something to optimise for", async () => {
    await rig.put(ID, SLOW);
    expect((await rig.service.start({})).streams).not.toContain("work");
    expect(await rig.service.start({ streams: ["work"] })).toMatchObject({ options: { optimiseFor: "speed" } });
    await expect(start({ options: { optimiseFor: "fun" } })).rejects.toThrow("optimiseFor is one of");
    await expect(start({ streams: ["knowledge", "work"] })).rejects.toThrow("The stream work runs apart");
    expect(await start()).toMatchObject({ streams: ["work"], waiting: 1, limit: 100 });
  });

  it("covers what became Done since the last one, each session once, and one that went on once more", async () => {
    await rig.put(ID, SLOW, { doneAt: "2026-01-01T00:00:00.000Z" });
    expect(await waiting()).toEqual([]);
    await rig.put(OTHER, SLOW);
    await rig.put(THIRD, SLOW, { kind: "job" });
    expect(await waiting()).toEqual([{ project: "quizlab", sessions: 1 }]);
    const first = await begin();
    expect(first.material.sessions).toMatchObject([{ id: OTHER }]);
    await handIn(first.work);
    expect(await rig.service.next({ run: first.run })).toMatchObject({ then: "end" });
    rig.service.end(first.run);
    expect(await waiting()).toEqual([]);
    expect(await start()).toMatchObject({ waiting: 0 });
    await expect(start({ sources: [PROJECT] })).rejects.toThrow("nothing is new since");
    await expect(start({ sources: [{ kind: "project", id: "nothing" }] })).rejects.toThrow("no session of it became Done");

    // Set to Done once more with nothing new in it, it stays looked at.
    later();
    await rig.put(OTHER, SLOW);
    expect(await waiting()).toEqual([]);
    later();
    await rig.put(OTHER, [...SLOW, typed("One more thing.")]);
    later();
    await rig.put(ID, SLOW);
    expect(await waiting()).toEqual([{ project: "quizlab", sessions: 2 }]);
    expect((await begin()).material.sessions).toMatchObject([{ id: OTHER }, { id: ID }]);
  });

  it("gives projects to one agent after another, so that each sees what the one before suggested", async () => {
    await rig.put(ID, SLOW);
    await rig.put(OTHER, SLOW, { record: null, attribution: { projects: [], reason: "workspace" } as never, kind: "yours" });
    const other = rig.sessions.get(OTHER);
    if (other !== undefined) other.record = { id: OTHER, provider: "claude-code", agent: "claude", status: "done", moved: { to: "done", at: rig.clock.now.toISOString() } };
    expect((await waiting()).map(({ project }) => project).sort()).toEqual(["__workspace__", "quizlab"]);
    const { run, work } = await begin();
    expect(await rig.service.next({ run })).toMatchObject({ assignments: [], then: "wait" });
    await handIn(work, { ...SUGGESTION, for: "everywhere" });
    const second = await given(rig.service, run);
    expect((await rig.service.work(second.work)).material.earlier).toMatchObject([{ id: 1, title: SUGGESTION.title, state: "new", project: null }]);
  });

  it("cuts many sessions into pieces", async () => {
    const ids = Array.from({ length: SESSIONS_AT_ONCE + 2 }, (_, i) => `0c085000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    for (const id of ids) await rig.put(id, SLOW);
    const { run, work, material } = await begin();
    expect(material.sessions).toHaveLength(SESSIONS_AT_ONCE);
    await handIn(work);
    expect((await rig.service.work((await given(rig.service, run)).work)).material.sessions).toMatchObject(ids.slice(SESSIONS_AT_ONCE).map((id) => ({ id })));
  });

  it("leaves sessions in which nothing stands out for a later one, and reads them when the project is named", async () => {
    await rig.put(ID, TALK);
    const { run } = await start();
    expect(await rig.service.next({ run })).toMatchObject({ assignments: [], then: "end" });
    rig.service.end(run);
    expect(await waiting()).toEqual([{ project: "quizlab", sessions: 1 }]);
    later();
    await rig.put(OTHER, SLOW);
    const next = await begin();
    expect(next.material.sessions).toMatchObject([{ id: ID }, { id: OTHER }]);
    await handIn(next.work);
    rig.service.end(next.run);
    later();
    await rig.put(THIRD, TALK);
    expect((await begin({ sources: [PROJECT] })).material.sessions).toMatchObject([{ id: THIRD }]);
  });

  it("once more looks at all sessions of a project, each once, and adds only what was not suggested before", async () => {
    await suggested(SUGGESTION);
    later();
    await rig.put(ID, [...SLOW, typed("One more thing.")]);
    const second = await begin();
    await handIn(second.work);
    rig.service.end(second.run);
    await rig.put(OTHER, SLOW);
    // What was not looked at yet is no reason to wait.
    expect(await rig.service.again({ sources: [PROJECT] })).toMatchObject({ sources: [{ asked: ["work"], why: null }] });
    expect(await waiting()).toEqual([{ project: "quizlab", sessions: 2 }]);
    const third = await begin({ options: { optimiseFor: "tokens" } });
    expect(third.material).toMatchObject({ optimiseFor: "tokens", earlier: [{ id: 1 }], sessions: [{ id: ID }, { id: OTHER }] });
    expect(third.material.sessions).toHaveLength(2);
    expect(problems(await handIn(third.work, SUGGESTION))).toContain("[0] is suggestion 1");
    await handIn(third.work, { ...SUGGESTION, title: "Say what you wait for", text: "Tell the user in one line what a long command is for." });
    rig.service.end(third.run);
    expect(await waiting()).toEqual([]);
    const { item, readings } = await rig.service.results(PROJECT);
    expect(item).toMatchObject({ streams: [{ counts: { sessions: 2, suggestions: 2 } }] });
    expect(readings).toMatchObject([{ number: 1 }, { number: 2 }]);
    expect(await rig.service.again({ sources: [session(ID)], streams: ["work"] })).toMatchObject({ sources: [{ asked: [], why: "no stream reads a session" }] });
  });

  it("that is gone is gone on with by the next one, by what that one optimises for", async () => {
    await rig.put(ID, SLOW);
    const first = await begin({ session: LEADER });
    rig.service.sessionEnded(LEADER);
    const other = rig.again();
    await other.service.resume();
    const { run } = await other.service.start({ streams: ["work"], options: { optimiseFor: "tokens" } });
    const { work } = await given(other.service, run);
    expect((await other.service.work(work)).material).toMatchObject({ optimiseFor: "tokens", sessions: [{ id: ID }] });
    expect(await handIn(first.work, SUGGESTION)).toMatchObject({ ok: false, gone: expect.any(String) as string });
    expect(await other.service.handIn({ work, result: { suggestions: [SUGGESTION] } })).toMatchObject({ ok: true });
    expect(await other.service.handIn({ work, result: { suggestions: [SUGGESTION] } })).toMatchObject({ ok: true, already: true });
    expect((await other.service.suggestions({})).suggestions).toMatchObject([{ optimisedFor: "tokens" }]);
    other.service.stop();
    other.graph.stop();
  });

  it("takes a session its project's opening was killed over", async () => {
    await rig.put(ID, SLOW);
    const { run } = await start();
    // The line of the session is written, and the row that says so is not.
    const realUse = rig.database.use.bind(rig.database);
    const use = vi.spyOn(rig.database, "use").mockImplementation((work) => {
      const had = realUse((db) => rows(db, "SELECT 1 FROM looked_sessions").length);
      if (had > 0) throw new Error("killed");
      return realUse(work);
    });
    await expect(rig.service.next({ run })).rejects.toThrow("killed");
    use.mockRestore();
    expect(await waiting()).toEqual([{ project: "quizlab", sessions: 1 }]);
    expect((await begin()).material.sessions).toMatchObject([{ id: ID }]);
  });

  it("that failed three times says so where the suggestions are, until it is tried again", async () => {
    await rig.put(ID, SLOW);
    for (const reason of ["one", "two", "three"]) {
      const { run, work } = await begin();
      rig.service.fail({ works: [work], reason: reason });
      rig.service.end(run);
    }
    expect(await waiting()).toEqual([{ project: "quizlab", sessions: 1, failed: "three" }]);
    expect(await rig.service.retry({ sources: [PROJECT] })).toMatchObject({ sources: [{ asked: ["work"] }] });
    expect((await begin()).material.sessions).toMatchObject([{ id: ID }]);
  });

  it("is told of with the suggestions, and is no news in the list of what waits", async () => {
    await rig.put(ID, SLOW);
    expect((await rig.service.list({})).items.map(({ source }) => source)).toEqual([session(ID)]);
    const { run, work } = await begin();
    expect(await rig.service.suggestions({})).toMatchObject({ running: { run, options: AIM }, lastRun: { run } });
    await handIn(work, SUGGESTION);
    rig.service.end(run);
    await rig.service.start({});
    expect(await rig.service.suggestions({})).toMatchObject({ running: null, lastRun: { run, steps: { done: 1 } } });
    const item = (await rig.service.results(PROJECT)).item;
    expect(item).toMatchObject({ state: "analysed", streams: [{ stream: "work", counts: { sessions: 1, suggestions: 1 } }] });
  });
});

describe("the material", () => {
  it("has the numbers with what stands out, and what the user said with whether it was said before", async () => {
    const find = { id: "s1", type: "preference", text: "The user wants to be asked before the whole test suite runs.", confidence: "high", about: ["suite"], quote: RULE };
    const extract = { finds: [find, { ...find, id: "s2", type: "fact", text: "Nothing else goes on meanwhile." }], entities: [{ id: "suite", name: "Test suite", type: "tool" }] };
    const review = { decisions: [{ find: "s1", decision: "keep" }, { find: "s2", decision: "keep" }] };
    await rig.put(OTHER, SLOW);
    await wholeRun(rig.service, { ...RESULTS, extract, review });
    await rig.put(ID, SLOW);
    const repeat = { verdicts: [{ find: "s1", verdict: "repeat", target: "sig-000001" }, { find: "s2", verdict: "repeat", target: "sig-000002" }] };
    await wholeRun(rig.service, { ...RESULTS, extract, review, merge: repeat });

    const { material } = await begin();
    expect(material).toMatchObject({ optimiseFor: "speed", project: { id: "quizlab", name: "quizlab" }, usual: null, atMost: 5, leftOut: { said: 0, earlier: 0 } });
    expect(material.sessions).toMatchObject([
      { id: OTHER },
      {
        id: ID, name: "Session 01", agent: "claude", themes: ["Test suite"], knowledgeRead: true,
        numbers: { turns: 1, messages: 1, testRuns: 1, testsFailed: 0, testMin: 12 },
        standsOut: [{ what: "waited for tests", numbers: { testMin: 12 } }, { what: "long test run", line: 2, name: "npm test", numbers: { minutes: 12 } }],
      },
    ]);
    expect(material.said).toEqual([
      { signal: "sig-000001", type: "preference", text: find.text, times: 2, before: [], said: [expect.objectContaining({ session: OTHER }), { session: ID, quote: RULE, line: 1, at: "2026-11-20T09:01Z" }] },
    ]);
    expect(material.together).toEqual([{ through: ["Test suite"], sessions: [ID, OTHER] }]);
  });

  it("brings what was said in a session whose knowledge was read only after it was looked at", async () => {
    await rig.put(ID, SLOW);
    const first = await begin();
    expect(first.material).toMatchObject({ sessions: [{ knowledgeRead: false }], said: [] });
    await handIn(first.work);
    rig.service.end(first.run);
    later();
    const find = { id: "s1", type: "remark", text: "The user found the session too slow.", confidence: "high", about: ["quizlab"], quote: "It takes so long" };
    await wholeRun(rig.service, { extract: { finds: [find], entities: [{ id: "quizlab", name: "QuizLab", type: "app" }] }, review: { decisions: [{ find: "s1", decision: "keep" }] }, merge: { verdicts: [] } });
    later();
    await rig.put(OTHER, SLOW);
    const second = await begin();
    expect(second.material).toMatchObject({ sessions: [{ id: OTHER }], said: [{ type: "remark", said: [{ session: ID, line: 1 }] }] });
    await handIn(second.work);
    rig.service.end(second.run);
    later();
    await rig.put(THIRD, SLOW);
    expect((await begin()).material.said).toEqual([]);
  });
});

describe("a result", () => {
  it("is taken with its proof as the app found it", async () => {
    const [made] = await suggested(SUGGESTION);
    expect(made).toMatchObject({
      id: 1, title: SUGGESTION.title, text: SUGGESTION.text, ownText: null, project: "quizlab", strength: "strong", optimisedFor: "speed", state: "new", sessions: [ID], run: 1, skill: "1", steps: [],
      proof: [{ kind: "quote", session: ID, quote: RULE, line: 1, saidAt: "2026-11-20T09:01Z", by: "user" }, { kind: "number", session: ID, number: "testMin", value: 12, line: null }],
    });
    expect((await rig.service.results(session(ID))).suggestions).toMatchObject([{ id: 1, state: "new" }]);
    await rig.put(OTHER, TALK);
    await doAll(rig.service, (await rig.service.start({ sources: [session(OTHER)] })).run);
    expect((await rig.service.results(session(OTHER))).suggestions).toEqual([]);
  });

  it("without suggestions is one too", async () => {
    expect(await suggested()).toEqual([]);
    expect(await waiting()).toEqual([]);
  });

  it("is refused with every problem at once, and nothing of it is kept", async () => {
    await rig.put(ID, SLOW);
    const { work } = await begin();
    const wrong = {
      title: "", text: "x".repeat(701), for: "QuizLab", strength: "sure", more: 1,
      proof: [{ session: ID, quote: "Nobody ever said this" }, { session: "0c08", quote: "x" }, { session: ID, number: "testMin", value: 20 }, { session: ID, number: "happiness", value: 1 }, { session: ID }],
      unlike: [{ id: 7, because: "x" }],
    };
    const told = problems(await handIn(work, wrong, { ...SUGGESTION, proof: [] }));
    for (const part of [
      'unknown key "more"', "[0] needs title", "[0] needs text", "[0] needs why", "[0] needs for, one of project, everywhere", "[0] needs strength", "proof[0] has a quote that is not in the session", "proof[1] needs session",
      "proof[2] says testMin is 20, and it is 12", 'proof[3] names the number "happiness"', "proof[4] has either a quote, or a number", "unlike[0] needs id", "[1] needs proof",
    ]) expect(told).toContain(part);
    expect(problems(await handIn(work, ...Array.from({ length: 6 }, () => SUGGESTION)))).toContain("at most 5 are taken");
    for (const result of [null, [], { suggestions: 1 }]) expect(await rig.service.handIn({ work, result })).toMatchObject({ ok: false });
    expect((await rig.service.suggestions({})).suggestions).toEqual([]);
  });

  it("is strong only with the user's own words or two sessions", async () => {
    await rig.put(ID, SLOW);
    await rig.put(OTHER, SLOW);
    const { work } = await begin();
    const number = { session: ID, number: "minutes", value: 12, line: 2 };
    const agents = { session: ID, quote: "All of it passes." };
    expect(problems(await handIn(work, { ...SUGGESTION, proof: [number, agents] }))).toContain("[0] is strong: that takes the user's own words, or proof from two sessions");
    expect(await handIn(work, { ...SUGGESTION, proof: [number, { ...agents, session: OTHER }] })).toMatchObject({ ok: true });
  });

  it("does not bring a suggestion again, whatever became of it, and tells apart one that is near", async () => {
    await suggested(SUGGESTION);
    rig.service.refuse({ id: 1, reason: "I like to see them all pass" });
    await rig.put(OTHER, SLOW);
    const { work, material } = await begin();
    expect(material.earlier).toEqual([{ id: 1, title: SUGGESTION.title, text: SUGGESTION.text, project: "quizlab", state: "refused", refused: "I like to see them all pass" }]);
    expect(problems(await handIn(work, { ...SUGGESTION, text: ` ${SUGGESTION.text.toUpperCase()}`, unlike: [{ id: 1, because: "It is not" }] }))).toContain("[0] is suggestion 1");
    const near = { ...SUGGESTION, text: "Run only the tests of what you changed while you work, and the whole suite once at the end." };
    const told = problems(await handIn(work, near));
    expect(told).toContain("[0] is much like suggestion 1");
    expect(told).toContain("I like to see them all pass");
    expect(problems(await handIn(work, { ...near, unlike: [{ id: 1, because: "It has them all run once" }] }, near))).toContain("[1] says much the same as suggestions[0]");
    expect(await handIn(work, { ...near, unlike: [{ id: 1, because: "It has them all run once" }] })).toMatchObject({ ok: true });
    expect(rig.service.suggestion(2).unlike).toEqual([{ id: 1, because: "It has them all run once" }]);
  });
});

describe("what the user makes of a suggestion", () => {
  it("goes from new to accepted to applied, each step with its date, and back", async () => {
    await suggested(SUGGESTION);
    const at = (): string => rig.clock.now.toISOString();
    later();
    const accepted = at();
    expect(rig.service.accept({ id: 1, text: "Ask before all tests." })).toMatchObject({ state: "accepted", since: accepted, text: SUGGESTION.text, ownText: "Ask before all tests." });
    expect(rig.service.accept({ id: 1 }).steps).toHaveLength(1);
    later();
    expect(rig.service.accept({ id: 1, text: "Ask first." })).toMatchObject({ ownText: "Ask first.", steps: [{}, {}] });
    expect(rig.service.takeBack(1)).toMatchObject({ state: "accepted", since: accepted, ownText: "Ask before all tests." });
    later();
    expect(rig.service.apply(1)).toMatchObject({ state: "applied", since: at(), ownText: "Ask before all tests." });
    expect(() => rig.service.refuse({ id: 1, reason: "no" })).toThrow("Suggestion 1 is applied, so it cannot be refused; take that back first");
    expect(rig.service.takeBack(1).state).toBe("accepted");
    expect(rig.service.takeBack(1)).toMatchObject({ state: "new", ownText: null });
    expect(() => rig.service.takeBack(1)).toThrow("there is nothing to take back");
    expect(() => rig.service.apply(1)).toThrow("Suggestion 1 is new, so it cannot be applied");
    expect(rig.service.suggestion(1).steps.map(({ state, takenBackAt }) => [state, takenBackAt !== null])).toEqual([["accepted", true], ["accepted", true], ["applied", true]]);
    expect(() => rig.service.suggestion(9)).toThrow("There is no suggestion 9");
  });

  it("is a refusal with its reason, or that the documents say it", async () => {
    await suggested(SUGGESTION);
    expect(rig.service.refuse({ id: 1, inDocs: true })).toMatchObject({ state: "refused", refused: { reason: null, inDocs: true } });
    expect(rig.service.refuse({ id: 1, inDocs: true, reason: "In the test rules" })).toMatchObject({ refused: { reason: "In the test rules", inDocs: true }, steps: [{}, {}] });
    expect(() => rig.service.accept({ id: 1 })).toThrow("take that back first");
    rig.service.takeBack(1);
    rig.service.takeBack(1);
    expect(rig.service.refuse({ id: 1 })).toMatchObject({ state: "refused", refused: { reason: null, inDocs: false } });
  });

  it("is told as a change, and only when something changed", async () => {
    await suggested(SUGGESTION);
    const heard = vi.fn();
    await new Promise((resolve) => setTimeout(resolve, 200));
    rig.service.onChange(heard);
    rig.service.accept({ id: 1 });
    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
    rig.service.accept({ id: 1 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("can be listed by state, project and session, and the accepted ones go to an agent as one text", async () => {
    const wide = { ...SUGGESTION, title: "Say what you wait for", text: "Tell the user in one line what a long command is for.", for: "everywhere" };
    await suggested(SUGGESTION, wide);
    const ids = async (params: object): Promise<number[]> => (await rig.service.suggestions(params)).suggestions.map(({ id }) => id);
    expect(rig.service.forAgent("quizlab")).toEqual({ project: "quizlab", ids: [], text: "" });
    rig.service.accept({ id: 1, text: "Ask before all tests." });
    expect([await ids({}), await ids({ states: ["accepted"] }), await ids({ project: null }), await ids({ project: "quizlab" }), await ids({ session: ID }), await ids({ session: OTHER }), await ids({ limit: 1 })]).toEqual([[2, 1], [1], [2], [1], [2, 1], [], [2]]);
    expect((await rig.service.suggestions({ states: ["new"], project: "quizlab" })).totals).toEqual({ new: 0, accepted: 1, applied: 0, refused: 0 });
    const { ids: given, text } = rig.service.forAgent("quizlab");
    expect(given).toEqual([1]);
    for (const part of ["how we work: quizlab", "## 1. Ask before the whole test suite\n\nAsk before all tests.\n", "**Why:** The whole suite", "**Proof** (strong)", `- “${RULE}” (the user, 2026-11-20, session “Session 01” \`${ID}\`, line 1)`, "- `testMin` 12 (session", "pomade-agents analysis apply --id"]) expect(text).toContain(part);
    expect(text).not.toContain(SUGGESTION.text);
  });
});
