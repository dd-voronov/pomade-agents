// The numbers of a session, what stands out among them, and what holds a number an agent gives to them.

import { expect, it } from "vitest";

import type { SessionFacts, SubAgentFacts } from "../../../shared/analysis.ts";
import { likeness, isSame, NEAR } from "./likeness.ts";
import { isRounded, numberIn, numbersOf, standsOut, subAgentsTold, usualOf } from "./numbers.ts";

const tokens = { input: 1000, output: 1000, cacheRead: 8000, cacheWrite: 0 };
const MIN = 60_000;
const turn = (line: number, costUsd: number | null, min: number): SessionFacts["turns"][number] => ({ line, at: null, by: "user", workedMs: min * MIN, waitedMs: 0, tools: 3, tokens, costUsd });
const test = (line: number, min: number, more: object = {}): SessionFacts["testRuns"][number] => ({ line, at: null, what: "npm test", ms: min * MIN, failed: false, background: false, ...more });
const facts = (more: Partial<SessionFacts> = {}): SessionFacts => ({
  id: "a", provider: "claude-code", rules: 1, transcript: { sha256: "a", lines: 90, copiedAt: "" }, startedAt: null, endedAt: null,
  time: { spanMs: 0, workedMs: 10 * MIN, subAgentsMs: 0, testsMs: 0, toolsMs: 0, waitedForUserMs: 0, waitedForEventsMs: 0, dialogMs: 0 }, tokens, costUsd: 0.5, models: [], turns: [turn(1, 0.1, 5)], activity: [], tools: [], testRuns: [], subAgents: [], compactions: [], clears: 0, refusals: 0, interruptions: 0, failures: 0, loaded: [],
  user: { messages: 1, words: 50, pastedWords: 0, answers: 0, comments: 0 }, ...more,
});
const sub = (id: string, costUsd: number | null, more: Partial<SubAgentFacts> = {}): SubAgentFacts => ({
  id, name: `Look at ${id}`, task: "Look at the cards.", models: ["claude-opus-5-6"], startedAt: null, endedAt: null, workedMs: 4 * MIN, tools: 5, toolsFailed: 1, tests: { runs: 2, failed: 1, ms: 3 * MIN }, failed: false, tokens, costUsd, ...more,
});
/** Many sessions of a project in which sub-agents do most of the work. */
const OFTEN = usualOf(Array.from({ length: 5 }, () => numbersOf(facts({ costUsd: 10, turns: [turn(1, 0.1, 40)], subAgents: [sub("a", 2), sub("b", 2), sub("c", 2)] }))));
const kinds = (more: Partial<SessionFacts>, usual: Parameters<typeof standsOut>[1] = null): [string, number | undefined][] => standsOut(facts(more), usual).map(({ what, line }) => [what, line]);

it.each<[string, Partial<SessionFacts>, [string, number | undefined][]]>([
  ["nothing in a usual session", {}, []],
  ["the turn that cost far more than the others", { costUsd: 10, turns: [turn(1, 0.5, 1), turn(5, 6, 1), turn(9, 1.5, 1), turn(12, 2, 1)] }, [["costly turn", 5]]],
  ["no costly turn among two, or among some that cost alike", { costUsd: 10, turns: [turn(1, 3, 1), turn(5, 4, 1), turn(9, 3, 1)] }, []],
  ["no long turn while no usual is known", { turns: [turn(1, null, 90)] }, []],
  ["long waits for tests", { testRuns: [test(4, 2), test(8, 4), test(9, 9, { background: true })] }, [["waited for tests", undefined], ["long test run", 8], ["long test run", 4]]],
  ["tests in the background hold nobody up", { testRuns: [test(9, 9, { background: true })] }, []],
  ["tests that ran again and again", { testRuns: Array.from({ length: 40 }, (_, i) => test(i + 3, 0.1, { failed: i > 1 })) }, [["many test runs", 5]]],
  ["the first compactions", { compactions: [40, 50, 60, 70].map((line) => ({ line, at: null, byHand: null, tokensBefore: 150_000, tokensAfter: null })) }, [["the context was compacted", 40], ["the context was compacted", 50], ["the context was compacted", 60]]],
  ["much of the user's", { user: { messages: 40, words: 50, pastedWords: 0, answers: 0, comments: 0 }, refusals: 2, interruptions: 1 }, [["refused or stopped", undefined], ["much for one session", undefined]]],
  ["no sub-agents while no usual is known, however many", { costUsd: 9, subAgents: ["a", "b", "c", "d", "e", "f"].map((id) => sub(id, 1.4)) }, []],
  ["a sub-agent that cost far more than the others, and one that failed", { costUsd: 9, subAgents: [sub("a", 0.5), sub("b", 6), sub("c", 0.5), sub("d", 0.2, { failed: true })] }, [["costly sub-agent", undefined], ["a sub-agent failed", undefined]]],
  ["a large file loaded", { loaded: [{ what: "file", name: "big.md", times: 2, tokens: 30_000 }] }, [["much loaded into the context", undefined]]],
])("tells %s", (_name, more, expected) => {
  expect(kinds(more)).toEqual(expected);
});

it("tells of sub-agents and long turns only where they are not the usual", () => {
  const many = (n: number, usd: number): Partial<SessionFacts> => ({ costUsd: 20, turns: [turn(1, 0.1, 100)], subAgents: Array.from({ length: n }, (_, i) => sub(String(i), usd)) });
  expect(kinds(many(8, 2), OFTEN)).toEqual([]);
  expect(kinds(many(9, 2), OFTEN)).toEqual([["much done by sub-agents", undefined]]);
  const never = usualOf(Array.from({ length: 5 }, () => numbersOf(facts())));
  expect(standsOut(facts(many(1, 12)), never)).toMatchObject([
    { what: "long turn", line: 1, numbers: { workedMin: 100 } },
    { what: "much done by sub-agents", numbers: { subAgents: 1, subAgentsUsd: 12, subAgentsShare: 0.6 } },
    { what: "far above what is usual in the project", numbers: { costUsd: 20 } },
  ]);
});

it("measures sub-agents by the sessions that have some, once there are enough of them", () => {
  const having = (n: number): ReturnType<typeof numbersOf> => numbersOf(facts({ subAgents: Array.from({ length: n }, (_, i) => sub(String(i), 0.1)) }));
  expect(usualOf([0, 0, 0, 0, 0, 0, 3, 4, 4, 5, 9].map(having))).toMatchObject({ subAgents: 4 });
  expect(usualOf([0, 0, 0, 4, 5].map(having))).toMatchObject({ subAgents: 0 });
});

it("tells the most costly sub-agents with their tasks and numbers", () => {
  const some = facts({ subAgents: [sub("a", 0.4), sub("b", 2), sub("c", 9, { failed: true }), sub("d", 3), sub("e", null, { tokens: { ...tokens, input: 500_000 } })] });
  expect(subAgentsTold(some)).toMatchObject([{ id: "c", failed: true }, { id: "e" }, { id: "d", name: "Look at d", task: "Look at the cards.", models: ["claude-opus-5-6"] }]);
  expect(subAgentsTold(some)[2]?.numbers).toEqual({ costUsd: 3, newK: 2, cachedK: 8, workedMin: 4, tools: 5, toolsFailed: 1, testRuns: 2, testsFailed: 1, testMin: 3 });
});

it("tells what is far above the usual, once there is a usual", () => {
  const five = Array.from({ length: 5 }, () => numbersOf(facts({ costUsd: 1 })));
  expect(usualOf(five.slice(1))).toBeNull();
  const usual = usualOf(five);
  expect(usual).toMatchObject({ costUsd: 1, turns: 1 });
  expect(kinds({ costUsd: 2.9 }, usual)).toEqual([]);
  expect(standsOut(facts({ costUsd: 3 }), usual)).toEqual([{ what: "far above what is usual in the project", numbers: { costUsd: 3 } }]);
});

it("finds a number by its name, of the session, of a line or of a sub-agent", () => {
  expect(numberIn(facts({ loaded: [{ what: "file", name: "a", times: 1, tokens: 900 }, { what: "file", name: "b", times: 2, tokens: 30_000 }] }), "mostLoadedK")).toBe(30);
  const some = facts({ testRuns: [test(4, 2.5)], turns: [turn(1, 0.123, 5)], subAgents: [sub("a", 2)] });
  expect([numberIn(some, "testMin"), numberIn(some, "newK"), numberIn(some, "cachedK"), numberIn(some, "minutes", { line: 4 }), numberIn(some, "costUsd", { line: 1 }), numberIn(some, "testMin", { subAgent: "a" })]).toEqual([2.5, 2, 8, 2.5, 0.12, 3]);
  expect([numberIn(some, "costUsd", { line: 4 }), numberIn(some, "toString"), numberIn(facts({ costUsd: null }), "costUsd"), numberIn(some, "costUsd", { subAgent: "b" })]).toEqual([null, null, null, null]);
});

it("takes a number rounded, not another one", () => {
  expect([isRounded(12, 12.4), isRounded(12.4, 12.4), isRounded(12.4, 12.43), isRounded(13, 12.4), isRounded(12.1, 12.4)]).toEqual([true, true, true, false, false]);
});

it("sees that two rules are near, whatever their endings and small words", () => {
  const rule = "Ask the user before you run the whole test suite.";
  expect(isSame(rule, "ask the user, before you run the whole test suite")).toBe(true);
  expect(likeness(rule, "Before running the whole test suite, ask the user")).toBeGreaterThan(0.7);
  expect(likeness(rule, "Keep one theme per session, and open a new one for the next.")).toBeLessThan(NEAR);
});
