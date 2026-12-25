// The numbers of a session, what stands out among them, and what holds a number an agent gives to them.

import { expect, it } from "vitest";

import type { SessionFacts } from "../../../shared/analysis.ts";
import { likeness, isSame, NEAR } from "./likeness.ts";
import { isRounded, numberIn, numbersOf, standsOut, usualOf } from "./numbers.ts";

const tokens = { input: 1000, output: 1000, cacheRead: 8000, cacheWrite: 0 };
const MIN = 60_000;
const turn = (line: number, costUsd: number | null, min: number): SessionFacts["turns"][number] => ({ line, at: null, by: "user", workedMs: min * MIN, waitedMs: 0, tools: 3, tokens, costUsd });
const test = (line: number, min: number, more: object = {}): SessionFacts["testRuns"][number] => ({ line, at: null, what: "npm test", ms: min * MIN, failed: false, background: false, ...more });
const facts = (more: Partial<SessionFacts> = {}): SessionFacts => ({
  id: "a", provider: "claude-code", rules: 1, transcript: { sha256: "a", lines: 90, copiedAt: "" }, startedAt: null, endedAt: null,
  time: { spanMs: 0, workedMs: 10 * MIN, subAgentsMs: 0, testsMs: 0, toolsMs: 0, waitedForUserMs: 0, waitedForEventsMs: 0, dialogMs: 0 }, tokens, costUsd: 0.5, models: [], turns: [turn(1, 0.1, 5)], activity: [], tools: [], testRuns: [], subAgents: [], compactions: [], clears: 0, refusals: 0, interruptions: 0, failures: 0, loaded: [],
  user: { messages: 1, words: 50, pastedWords: 0, answers: 0, comments: 0 }, ...more,
});
const kinds = (more: Partial<SessionFacts>, usual: Parameters<typeof standsOut>[1] = null): [string, number | undefined][] => standsOut(facts(more), usual).map(({ what, line }) => [what, line]);

it.each<[string, Partial<SessionFacts>, [string, number | undefined][]]>([
  ["nothing in a usual session", {}, []],
  ["the costly turns, not of a session of two", { costUsd: 10, turns: [turn(1, 0.5, 1), turn(5, 6, 1), turn(9, 3.5, 1)] }, [["costly turn", 5], ["costly turn", 9]]],
  ["no costly turn among two", { costUsd: 10, turns: [turn(1, 6, 1), turn(5, 4, 1)] }, []],
  ["a long turn of a model without a price", { costUsd: null, turns: [turn(1, null, 31)] }, [["long turn", 1]]],
  ["long waits for tests", { testRuns: [test(4, 2), test(8, 4), test(9, 9, { background: true })] }, [["waited for tests", undefined], ["long test run", 8], ["long test run", 4]]],
  ["tests in the background hold nobody up", { testRuns: [test(9, 9, { background: true })] }, []],
  ["tests that fail again and again", { testRuns: Array.from({ length: 5 }, (_, i) => test(i + 3, 0.1, { failed: true })) }, [["many test runs", 3]]],
  ["compactions", { compactions: [{ line: 40, at: null, byHand: null, tokensBefore: 150_000, tokensAfter: null }] }, [["the context was compacted", 40]]],
  ["much of the user's", { user: { messages: 25, words: 50, pastedWords: 0, answers: 0, comments: 0 }, refusals: 2, interruptions: 1 }, [["the user wrote much", undefined], ["refused or stopped", undefined]]],
  ["sub-agents that took most of it", { costUsd: 3, subAgents: [{ id: "x", name: null, models: [], endedAt: null, tokens, costUsd: 2 }] }, [["sub-agents", undefined]]],
  ["a large file loaded", { loaded: [{ what: "file", name: "big.md", times: 2, tokens: 30_000 }] }, [["much loaded into the context", undefined]]],
])("tells %s", (_name, more, expected) => {
  expect(kinds(more)).toEqual(expected);
});

it("tells what is far above the usual, once there is a usual", () => {
  const five = Array.from({ length: 5 }, () => numbersOf(facts({ costUsd: 1 })));
  expect(usualOf(five.slice(1))).toBeNull();
  const usual = usualOf(five);
  expect(usual).toMatchObject({ costUsd: 1, turns: 1 });
  expect(kinds({ costUsd: 2.9 }, usual)).toEqual([]);
  expect(standsOut(facts({ costUsd: 3 }), usual)).toEqual([{ what: "far above what is usual in the project", numbers: { costUsd: 3 } }]);
});

it("finds a number by its name, of the session or of a line", () => {
  expect(numberIn(facts({ loaded: [{ what: "file", name: "a", times: 1, tokens: 900 }, { what: "file", name: "b", times: 2, tokens: 30_000 }] }), "mostLoadedK", null)).toBe(30);
  const some = facts({ testRuns: [test(4, 2.5)], turns: [turn(1, 0.123, 5)] });
  expect([numberIn(some, "testMin", null), numberIn(some, "minutes", 4), numberIn(some, "costUsd", 1), numberIn(some, "costUsd", 4), numberIn(some, "toString", null), numberIn(facts({ costUsd: null }), "costUsd", null)]).toEqual([2.5, 2.5, 0.12, null, null, null]);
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
