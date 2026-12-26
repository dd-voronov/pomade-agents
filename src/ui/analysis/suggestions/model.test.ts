import { describe, expect, it } from "vitest";

import type { LeadTold } from "../../../shared/analysis-leads.ts";
import type { RunTold, SignalTold } from "../../../shared/analysis-runs.ts";
import type { AnalysisSchedule } from "../../../shared/analysis-starting.ts";
import type { Session } from "../../../shared/sessions.ts";
import type { SuggestionTold, Suggestions } from "../../../shared/suggestions.ts";
import { byState, failureText, freshSessions, groupsToApply, newsText, numberProof, offText, placeOf, reasonText, sharedTopics, whereText, withTold } from "./model.ts";

const NAMES = new Map([["atlas", { name: "Atlas" }], ["quiz", { name: "QuizLab" }], ["bakery", { name: "A bakery" }]]);
const NOW = new Date(2026, 11, 18, 12, 0);
const at = (day: number, hour = 9): string => new Date(2026, 11, day, hour, 5).toISOString();

const told = (id: number, more: Partial<SuggestionTold> = {}): SuggestionTold => ({
  id, title: `T${id}`, text: `Rule ${id}`, ownText: null, project: null, strength: "fair", optimisedFor: "speed", state: "new", madeAt: at(10), since: at(10), refused: null, sessions: ["s"], ...more,
});
const run = (more: Partial<RunTold> = {}): RunTold => ({ run: 1, session: null, streams: ["work"], options: {}, startedAt: at(17), endedAt: at(17, 10), endedHow: "ended", sources: {}, steps: { done: 1, failed: 0, stopped: 0, running: 0 }, spent: null, ...more });
const steps = (more: Partial<RunTold["steps"]>): RunTold["steps"] => ({ done: 0, failed: 0, stopped: 0, running: 0, ...more });
const answer = (more: Partial<Suggestions> = {}): Suggestions => ({ suggestions: [], totals: { new: 0, accepted: 0, applied: 0, refused: 0 }, waiting: [], unread: { sessions: 0, failed: 0, why: null }, lastRun: null, running: null, ...more });
const ids = (all: readonly { id: number }[]): number[] => all.map(({ id }) => id);

describe("the lists", () => {
  it("have the new ones by day and proof, the others by when they were decided", () => {
    const of = byState(
      [
        told(1, { strength: "weak", madeAt: at(12) }), told(2, { strength: "strong", madeAt: at(12) }), told(3, { strength: "strong", madeAt: at(9) }), told(4, { strength: "strong", madeAt: at(12, 15) }),
        told(5, { state: "refused", since: at(11) }), told(6, { state: "refused", since: at(14) }), told(7, { state: "applied" }),
      ],
      null,
    );
    expect(ids(of.new)).toEqual([4, 2, 1, 3]);
    expect(ids(of.refused)).toEqual([6, 5]);
    expect(ids(of.applied)).toEqual([7]);
    expect(of.accepted).toEqual([]);
  });

  it("keep what holds everywhere under a project's filter", () => {
    expect(ids(byState([told(1), told(2, { project: "atlas" }), told(3, { project: "quiz" })], "atlas").new)).toEqual([1, 2]);
  });

  it("group what is to be applied: everywhere, then the projects by name", () => {
    const groups = groupsToApply([told(1, { project: "quiz" }), told(2, { project: "bakery" }), told(3), told(4, { project: "quiz" }), told(5, { project: "gone" }), told(6, { project: "__workspace__" })], NAMES);
    expect(groups.map(({ name, list }) => [name, ids(list)])).toEqual([["Everywhere", [3]], ["A bakery", [2]], ["gone", [5]], ["QuizLab", [1, 4]], ["Workspace", [6]]]);
    expect(whereText("quiz", NAMES)).toBe("Related to QuizLab");
  });

  it("take a change over what was answered", () => {
    const now = answer({ suggestions: [told(1), told(2)] });
    expect(withTold(now, new Map())).toBe(now);
    expect(withTold(now, new Map([[2, { state: "applied" }], [9, { state: "new" }]])).suggestions.map(({ state }) => state)).toEqual(["new", "applied"]);
  });
});

it("a refusal says why, or nothing", () => {
  expect(reasonText({ reason: null, inDocs: true })).toBe("Already in the docs");
  expect(reasonText({ reason: "In the test rules", inDocs: true })).toBe("Already in the docs. In the test rules");
  expect(reasonText({ reason: "Not true", inDocs: false })).toBe("Not true");
  expect(reasonText({ reason: null, inDocs: false })).toBeNull();
  expect(reasonText(null)).toBeNull();
});

describe("the runs", () => {
  const waiting = [{ project: "atlas", sessions: 2 }, { project: "quiz", sessions: 1 }];
  const news = (more: Partial<Suggestions>): string => newsText(answer(more)).text;
  it("tell what is new", () => {
    expect(news({})).toBe("No session is analyzed yet");
    expect(news({ waiting })).toBe("3 new sessions");
    expect(news({ lastRun: run() })).toBe("No new sessions since the last time");
    expect(news({ lastRun: run(), waiting: [{ project: "quiz", sessions: 1 }] })).toBe("1 new session since the last time");
    expect(freshSessions(answer({ waiting }))).toBe(3);
  });

  it("tell which Done sessions have to be analyzed first, and what stands in the way", () => {
    const unread = (sessions: number, failed = 0, why: string | null = null): Suggestions["unread"] => ({ sessions, failed, why });
    expect(newsText(answer({ lastRun: run(), waiting, unread: unread(2) }))).toEqual({ text: "3 new sessions since the last time, 2 more not analyzed yet", why: null });
    expect(newsText(answer({ waiting, unread: unread(2, 1) }))).toEqual({ text: "3 new sessions, 2 more not analyzed yet", why: "1 could not be analyzed. Try it again in Runs." });
    expect(news({ lastRun: run(), unread: unread(1) })).toBe("1 Done session is not analyzed yet: run the analysis first, in Runs");
    expect(news({ unread: unread(3, 1) })).toBe("3 Done sessions are not analyzed yet: run the analysis first, in Runs");
    expect(news({ unread: unread(2, 2) })).toBe("2 Done sessions are not analyzed yet: try them again in Runs");
    expect(newsText(answer({ unread: unread(2, 0, "The knowledge graph cannot be written") }))).toEqual({ text: "2 Done sessions are not analyzed yet, and the analysis cannot run", why: "The knowledge graph cannot be written." });
  });

  it("tell what came of the last one when there is no suggestion to see", () => {
    const gave = (suggestions: number, notes: number, added = { suggestions: 0, notes: 0 }): string => news({ lastRun: run({ gave: { suggestions, notes, added } }) });
    expect(gave(0, 2)).toBe("No new sessions. Last time: 0 suggestions, 2 notes for later");
    expect(gave(0, 1, { suggestions: 1, notes: 2 })).toBe("No new sessions. Last time: 0 suggestions, 1 note for later, more proof for 3");
    expect([gave(0, 0), gave(1, 2)]).toEqual(Array(2).fill("No new sessions since the last time"));
  });

  it("tell what failed, until it is made good", () => {
    const text = (more: Partial<Suggestions>): string | null => failureText(answer(more), NAMES, NOW);
    const held = [{ project: "atlas", sessions: 2, failed: "Claude’s limit for the week was reached" }];
    const failed = run({ steps: steps({ failed: 3 }) });
    expect(text({})).toBeNull();
    expect(text({ lastRun: run(), waiting })).toBeNull();
    expect(text({ lastRun: failed, waiting: held })).toBe("The last optimization failed (yesterday, 09:05): Claude’s limit for the week was reached.");
    expect(text({ lastRun: run(), waiting: held })).toBe("The optimization failed for Atlas: Claude’s limit for the week was reached.");
    expect(text({ lastRun: failed, waiting })).toBe("The last optimization failed (yesterday, 09:05). Run it again to try once more.");
    expect(text({ lastRun: failed })).toBeNull();
    expect(text({ lastRun: run({ endedHow: "closed", steps: steps({ stopped: 1 }) }), waiting })).toBe("The last optimization failed (yesterday, 09:05): its agent was closed before it was done.");
    expect(text({ lastRun: run({ endedHow: "silent", steps: steps({}) }), waiting })).toContain("nothing was heard of its agent for too long.");
    // Closed when all was done, and new sessions came since.
    expect(text({ lastRun: run({ endedHow: "closed" }), waiting })).toBeNull();
    expect(text({ lastRun: failed, waiting: held, running: run({ endedAt: null }) })).toBeNull();
  });

  it("tell why the agent did not come to its end, until another run came", () => {
    const text = (ended: LeadTold["ended"], more: Partial<LeadTold> = {}, lastRun = run({ endedHow: "closed" })): string | null =>
      failureText(answer({ lastRun }), NAMES, NOW, { lead: "lead:1", app: "pomade-agents", what: "work", run: 1, session: null, sources: [], startedAt: at(17), waitsSince: null, ended, ...more });
    const failed = { at: at(17, 10), state: "failed", reason: "it was not done after 12 hours" } as const;
    expect(text(failed)).toBe("The last optimization failed (yesterday, 09:05): it was not done after 12 hours.");
    expect(text(failed, { run: null, startedAt: at(17, 11) })).toContain("(yesterday, 11:05): it was not done after 12 hours.");
    expect(text(failed, {}, run({ run: 2 }))).toBeNull();
    expect(text({ at: at(17, 10), state: "stopped-by-you", reason: null })).toBeNull();
  });

  it("say why there is no schedule", () => {
    const of = (noRunner: string | null, problem: string | null): ReturnType<typeof offText> => offText({ noRunner, work: { problem } } as AnalysisSchedule);
    expect(of(null, null)).toEqual({ text: "Runs only when you start it. Switch to run automatically", why: null });
    expect(of("No Runner here", "x").why).toBe("No Runner here");
    expect(of(null, "The file is broken").why).toBe("The file is broken");
  });
});

it("a counted proof reads as a number with its words", () => {
  const read = (number: string, value: number, line: number | null = null, more: { subAgent?: string } = {}): string => Object.values(numberProof({ kind: "number", session: "s", number, value, line, ...more })).join(" ");
  expect(read("testMin", 9)).toBe("9m of waiting for tests");
  expect(read("testRuns", 1)).toBe("1 test run");
  expect(read("testRuns", 14)).toBe("14 test runs");
  expect(read("tokensK", 1234.5)).toBe("1.2M tokens, cached ones included");
  expect(read("tokensK", 90, 12)).toBe("90K tokens at one point");
  expect(read("newK", 1234.5)).toBe("1.2M new tokens");
  expect(read("subAgentsShare", 0.67)).toBe("67% of the cost by sub-agents");
  expect(read("costUsd", 4.2)).toBe("~$4.20 estimated cost");
  expect(read("costUsd", 4.2, null, { subAgent: "a1" })).toBe("~$4.20 estimated cost of one sub-agent");
  expect(read("minutes", 95, 12)).toBe("1h 35m for one test run");
  expect(read("workedMin", 31, 12)).toBe("31m of work in one turn");
  expect(read("newerOne", 7)).toBe("7 newerOne");
  expect(read("toString", 7)).toBe("7 toString");
});

describe("a contradiction", () => {
  const piece = (more: Partial<SignalTold>): SignalTold => ({ id: "sig-1", type: "fact", text: "x", said: null, quote: null, recurrence: 1, entities: [], sessions: [], ...more });
  const entity = (id: string, name: string, type = "concept"): SignalTold["entities"][number] => ({ id, name, type });
  const from = (id: string): SignalTold["sessions"][number] => ({ id, name: id, date: null });
  const session = (projects: string[]): Session => ({ attribution: { projects } }) as unknown as Session;

  it("is about what both pieces are about", () => {
    expect(sharedTopics([piece({ entities: [entity("a", "Exam mode"), entity("b", "Phones")] }), piece({ entities: [entity("b", "Phones"), entity("c", "Marks")] })])).toBe("Phones");
    expect(sharedTopics([piece({}), piece({})])).toBe("No topic in common");
  });

  it("belongs to the projects of its sessions, else to what it is about", () => {
    const known = new Map([["s1", session(["atlas"])], ["s2", session([])]]);
    expect(placeOf(piece({ sessions: [from("s1"), from("s2"), from("s3")] }), known, NAMES)).toEqual({ ids: ["atlas", "__workspace__"], text: "Atlas, Workspace" });
    expect(placeOf(piece({ entities: [entity("quizlab", "QuizLab", "app"), entity("nora", "Nora", "persona")] }), known, NAMES)).toEqual({ ids: ["quiz"], text: "QuizLab" });
    expect(placeOf(piece({ sessions: [from("s3")] }), known, NAMES)).toEqual({ ids: [], text: "No project" });
  });
});
