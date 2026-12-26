import { describe, expect, it } from "vitest";

import type { ExpensiveSession, NumbersWeek, StandsOut } from "../../../shared/numbers.ts";
import { axisText, axisTop, changeText, chartOf, comparedText, labelEvery, perSessionText, shownValue, standsOutText, toolRows, unpricedTitle, weekText, whyLines, type Measure } from "./numbers-model.ts";
import { numbers, numbersAnswer } from "./test-numbers.ts";

const now = new Date(2026, 11, 18, 15, 40);
const MIN = 60_000;
const HOUR = 60 * MIN;
const week = (monday: string, parts: NumbersWeek["parts"] = [], inPeriod: NumbersWeek["inPeriod"] = "whole"): NumbersWeek => ({ monday, inPeriod, parts });

describe("the totals", () => {
  it("say what is not known, and never as nothing", () => {
    const test = numbers({ sessions: 2, uncounted: 2, costUsd: null, unpricedTokens: { input: 200, output: 300, cacheRead: 40_000, cacheWrite: 500 } });
    expect((["cost", "work", "effort", "sessions"] as const).map((measure) => shownValue(measure, test))).toEqual(["—", "—", "—", "2"]);
    expect(perSessionText(test)).toBe("not counted");
    expect(unpricedTitle(test)).toBe("1K (40K) tokens ran on a model whose price is not known: they are not in this cost");
    expect(unpricedTitle(numbers())).toBeUndefined();
    expect([shownValue("work", numbers()), perSessionText(numbers())]).toEqual(["0m", "no session"]);
  });

  it("take the work of a session from those that are counted", () => {
    expect(perSessionText(numbers({ sessions: 5, uncounted: 3, workMs: 2 * HOUR }))).toBe("1h 00m a session");
  });

  it("tell the change from the time before", () => {
    const change = (cost: number | null, was: number): unknown => changeText("cost", numbersAnswer({ total: numbers({ costUsd: cost, sessions: 1 }), before: { from: "", to: "", total: numbers({ costUsd: was }) } }), now);
    expect(change(1248, 515)).toEqual({ change: "↑ 142%", rest: "from ~$515" });
    expect(change(5, 10)).toEqual({ change: "↓ 50%", rest: "from ~$10.00" });
    expect(change(10, 10)).toEqual({ change: "= 0%", rest: "from ~$10.00" });
    expect(change(10, 0)).toEqual({ change: null, rest: "nothing before" });
    expect(change(null, 10)).toEqual({ change: null, rest: "from ~$10.00" });
    expect(changeText("cost", numbersAnswer({ weeks: [week("2026-09-28", [{ key: "a", ...numbers({ sessions: 1 }) }])] }), now)).toEqual({ change: null, rest: "since the week of Sep 28" });
    expect(changeText("cost", numbersAnswer({ weeks: [week("2026-12-14")] }), now)).toEqual({ change: null, rest: "nothing yet" });
  });

  it("name the time they are compared with", () => {
    const text = (to: Date): string => comparedText("this-week", numbersAnswer({ before: { from: "", to: to.toISOString(), total: numbers() } }), now).text;
    expect(text(new Date(2026, 11, 11, 15, 45))).toBe("last week by Friday, 15:45");
    expect(text(new Date(2026, 11, 14))).toBe("last week");
    expect(comparedText("all", numbersAnswer(), now)).toEqual({ lead: "", text: "everything" });
  });
});

describe("the bars", () => {
  const parts = (costs: Record<string, number>): NumbersWeek["parts"] => Object.entries(costs).map(([key, costUsd]) => ({ key, ...numbers({ costUsd, sessions: 1 }) }));

  it("stand in the order of the colors, the projects without one together at the end", () => {
    const answer = { split: "project" as const, weeks: [week("2026-12-07", parts({ garden: 3, m: 2, quiz: 5, n: 4, __workspace__: 1 }), "none"), week("2026-12-14")] };
    const chart = chartOf(answer, "cost", { quiz: 1, garden: 2, gone: 3 }, new Map([["quiz", "QuizLab"]]));
    expect(chart.weeks[0]?.parts.map(({ series: { name, slot }, value }) => [name, slot, value])).toEqual([["QuizLab", 1, 5], ["garden", 2, 3], ["Workspace, no project", 7, 1], ["Other projects", 8, 6]]);
    expect(chart.weeks.map(({ total, counted }) => [total, counted])).toEqual([[15, false], [0, true]]);
    expect(chart.series.map(({ slot }) => slot)).toEqual([1, 2, 7, 8]);
    expect(chartOf(answer, "work", {}, null)).toMatchObject({ series: [], max: 2 * 0.5 * HOUR });
  });

  it("have a color for each kind", () => {
    const { series } = chartOf({ split: "kind", weeks: [week("2026-12-14", parts({ job: 1, yours: 1, "of-tomorrow": 1 }))] }, "sessions", {}, null);
    expect(series.map(({ name, slot }) => [name, slot])).toEqual([["Yours", 1], ["Job", 3], ["of-tomorrow", 8]]);
  });

  it("have a round top and a round middle on the axis", () => {
    const axis = (measure: Measure, max: number): string[] => [axisTop(max, measure), axisTop(max, measure) / 2, 0].map((value) => axisText(value, measure));
    expect(axis("cost", 338)).toEqual(["$400", "$200", "0"]);
    expect(axis("cost", 4.2)).toEqual(["$5", "$2.50", "0"]);
    expect(axis("cost", 0)).toEqual(["$1", "$0.50", "0"]);
    expect(axis("cost", 0.001)).toEqual(["$1", "$0.50", "0"]);
    expect(axis("work", 38 * HOUR)).toEqual(["40h", "20h", "0"]);
    expect(axis("work", 4.5 * HOUR)).toEqual(["5h", "2.5h", "0"]);
    expect(axis("work", 0)).toEqual(["1h", "30m", "0"]);
    expect(axis("effort", 5)).toEqual(["10", "5", "0"]);
    expect(axis("sessions", 1)).toEqual(["2", "1", "0"]);
    for (const max of [1, 3, 7, 12, 99, 100, 101, 2345]) for (const measure of ["cost", "effort"] as const) expect(axisTop(max, measure)).toBeGreaterThanOrEqual(max);
  });

  it("have at most twelve days under them, and all of a week in words", () => {
    expect([1, 12, 13, 24, 60].map(labelEvery)).toEqual([1, 1, 2, 2, 5]);
    const [one, none] = chartOf({ split: "project", weeks: [week("2025-12-29", parts({ quiz: 5, garden: 1 })), week("2026-01-05")] }, "cost", { quiz: 1, garden: 2 }, null).weeks;
    if (one === undefined || none === undefined) throw new Error("two weeks");
    expect(weekText(one, "cost", now)).toBe("Week of Dec 29, 2025: ~$6.00. quiz ~$5.00, garden ~$1.00");
    expect(weekText(none, "cost", now)).toBe("Week of Jan 5: ~$0.00");
  });
});

describe("what stands out in a session", () => {
  const text = (standsOut: StandsOut[], patch: Partial<ExpensiveSession> = {}): string => standsOutText({ id: "s", ...numbers({ sessions: 1, workMs: 136 * MIN }), whole: { tokens: numbers().tokens, costUsd: 1 }, standsOut, ...patch });

  it("is told in words, the first two of it", () => {
    const all: StandsOut[] = [
      { what: "sub-agents", share: 0.584, costUsd: 1, count: 7 },
      { what: "compactions", count: 3 },
      { what: "messages", count: 59, usual: 11 },
      { what: "tests", ms: 114 * MIN, workMs: 200 * MIN },
      { what: "tools", ms: 70 * MIN, workMs: 100 * MIN },
      { what: "model", model: "claude-fable-5-2", share: 0.67, costUsd: 1 },
    ];
    expect(all.map((one) => text([one]))).toEqual([
      "7 sub-agents took 58% of it",
      "The context was full 3 times",
      "59 messages of yours, more than usual",
      "Tests ran for 1h 54m",
      "1h 10m of waiting for tools",
      "claude-fable-5-2, an expensive model, took 67% of it",
    ]);
    expect(text(all)).toBe("7 sub-agents took 58% of it, the context was full 3 times");
    expect(text([{ what: "sub-agents", share: 0.5, costUsd: 1, count: null }])).toBe("Sub-agents took 50% of it");
  });

  it("may be nothing, or not known", () => {
    expect(text([], { messages: 21 })).toBe("Nothing unusual: 21 messages of yours, 2h 16m of work");
    expect(text([])).toBe("Nothing unusual: 2h 16m of work");
    expect(text([], { uncounted: 1 })).toBe("Only its cost is known");
  });
});

it("tells tools that do the same together, those of a server by their own name", () => {
  const tool = (name: string, calls: number, ms: number) => ({ name, calls, failed: 0, ms });
  expect(toolRows([tool("Bash", 3, 50), tool("exec_command", 1, 5), tool("Read", 9, 70), tool("mcp__my_maps__find_place", 1, 60), tool("Agent", 1, 1)])).toEqual([
    { name: "Read a file", calls: 9, ms: 70 },
    { name: "find_place (my_maps)", calls: 1, ms: 60 },
    { name: "Run a command", calls: 4, ms: 55 },
    { name: "Agent", calls: 1, ms: 1 },
  ]);
});

it("says why the sum differs from that of the table, and what is missing", () => {
  const why = "Every session counts here, whatever its status or kind: its tokens were spent. The Table leaves Done–skip/Failed out of its sum. ";
  expect(whyLines(numbersAnswer(), "30-days")).toEqual([`${why}There is none in this time.`]);
  expect(whyLines(numbersAnswer({ leftOut: { sessions: 14, costUsd: 138.2 } }), "30-days")).toEqual([`${why}In this time that is 14 sessions, ~$138.`]);
  const rest = numbersAnswer({
    leftOut: { sessions: 1, costUsd: null },
    uncounted: { waiting: 5, failed: 1, withoutCopy: 2, behind: 1 },
    total: numbers({ unpricedTokens: { input: 0, output: 3e6, cacheRead: 0, cacheWrite: 0 } }),
    undated: numbers({ costUsd: 2 }),
  });
  expect(whyLines(rest, "30-days")).toEqual([
    `${why}In this time that is 1 session.`,
    "Of 3 sessions only the cost is known: the app keeps no copy to count from, or cannot read it.",
    "3.0M tokens ran on a model whose price is not known, so the true cost is higher.",
    "~$2.00 has no date and is only in All.",
  ]);
  expect(whyLines(rest, "all")).toHaveLength(3);
  const undated = numbers({ costUsd: null, tokens: { input: 1e6, output: 1e5, cacheRead: 884e6, cacheWrite: 1e5 } });
  expect(whyLines(numbersAnswer({ undated }), "30-days").at(-1)).toBe("1.2M (884M) tokens has no date and is only in All.");
});
