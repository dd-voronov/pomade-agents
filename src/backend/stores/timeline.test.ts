// When a session's tokens were spent: per quarter of an hour in the parse state, per calendar day
// of a zone when asked.

import { describe, expect, it } from "vitest";

import type { SessionProvider } from "../../shared/sessions.ts";
import { applyChunk } from "./parser.ts";
import { summarize, type SessionState } from "./session-state.ts";
import { fixture, parse, summaryOf } from "./test-helpers.ts";
import { calendarIn, costSince, daysSpentSince, spentBetween, usageByDay as byCalendar, type Timeline } from "./timeline.ts";

const line = (record: unknown): string => `${JSON.stringify(record)}\n`;

const usageByDay = (timeline: Timeline, timeZone: string) => byCalendar({ turns: timeline, beyond: {} }, calendarIn(timeZone));

let ids = 0;
/** One answer of `out` output tokens. Opus 5.6: $20 per million, so 50 000 of them are $1. */
const turn = (at: string | undefined, out: number, model = "claude-opus-5-6", id = `m${++ids}`): string =>
  line({ type: "assistant", timestamp: at, message: { id, model, content: [], usage: { input_tokens: 0, output_tokens: out } } });
const prompt = (at: string): string => line({ type: "user", timestamp: at, origin: { kind: "human" }, message: { role: "user", content: "Go on" } });

const context = (at: string, model: string): string => line({ timestamp: at, type: "turn_context", payload: { model, effort: "low" } });
/** A Codex rollout's cumulative count: `out` output tokens in all so far. */
const counted = (at: string, out: number): string =>
  line({ timestamp: at, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: out } } } });

const days = (text: string, timeZone: string, provider: SessionProvider = "claude-code"): [string, number, number | null][] =>
  usageByDay(parse(provider, text).timeline, timeZone).days.map((d) => [d.date, d.tokens.output, d.costUsd]);

describe("usage by day", () => {
  it("gives each day of a session left and taken up again its own tokens and ~$; the total is the summary's", () => {
    const text = turn("2026-12-01T10:00:00.000Z", 150_000) + turn("2026-12-22T09:00:00.000Z", 50_000);
    expect(days(text, "Europe/Madrid")).toEqual([
      ["2026-12-01", 150_000, 3],
      ["2026-12-22", 50_000, 1],
    ]);
    const { costUsd, tokens } = summaryOf("claude-code", text);
    expect(costUsd).toBe(4);
    expect(usageByDay(parse("claude-code", text).timeline, "UTC")).toMatchObject({ total: { costUsd, tokens }, undated: null });
  });

  it("does the same for a Codex rollout, each count's share at its own time", () => {
    const text = context("2026-12-01T10:00:00.000Z", "gpt-6.2-sol") + counted("2026-12-01T10:01:00.000Z", 300_000) + counted("2026-12-22T09:00:00.000Z", 300_000) + counted("2026-12-22T09:01:00.000Z", 400_000);
    expect(days(text, "Europe/Madrid", "codex")).toEqual([
      ["2026-12-01", 300_000, 3],
      ["2026-12-22", 100_000, 1],
    ]);
    expect(summaryOf("codex", text).costUsd).toBe(4);
  });

  it.each<[SessionProvider, string]>([
    ["claude-code", "claude-session.jsonl"],
    ["codex", "codex-session.jsonl"],
  ])("a %s session's days sum to its total in every zone", (provider, name) => {
    const summary = summaryOf(provider, fixture(name));
    expect(summary.costUsd).toBeGreaterThan(0);
    for (const zone of ["UTC", "Asia/Kathmandu", "Pacific/Auckland", "America/Los_Angeles"]) {
      const byDay = usageByDay(parse(provider, fixture(name)).timeline, zone);
      expect(byDay.total).toEqual({ tokens: summary.tokens, costUsd: summary.costUsd });
      for (const kind of ["input", "output", "cacheRead", "cacheWrite"] as const) expect(byDay.days.reduce((n, d) => n + d.tokens[kind], 0)).toBe(summary.tokens[kind]);
      expect(byDay.days.reduce((n, d) => n + (d.costUsd ?? NaN), 0)).toBeCloseTo(summary.costUsd ?? NaN, 9);
    }
  });

  it("a day is the zone's own, also where midnight is not on a UTC hour", () => {
    // Midnight in Kathmandu (+05:45) is 18:15 UTC, in Kolkata (+05:30) 18:30 UTC.
    const text = turn("2026-12-10T18:14:59.999Z", 1) + turn("2026-12-10T18:15:00.000Z", 2) + turn("2026-12-10T18:30:00.000Z", 4);
    const outputs = (zone: string) => days(text, zone).map(([date, out]) => [date, out]);
    expect(outputs("Asia/Kathmandu")).toEqual([["2026-12-10", 1], ["2026-12-11", 6]]);
    expect(outputs("Asia/Kolkata")).toEqual([["2026-12-10", 3], ["2026-12-11", 4]]);
    expect(outputs("UTC")).toEqual([["2026-12-10", 7]]);
  });

  it("holds across a daylight-saving change: a day of 25 hours and one of 23", () => {
    // Madrid leaves summer time on 2026-10-25 (midnights 22:00 and 23:00 UTC) and enters it on 2026-03-29 (23:00 and 22:00 UTC).
    const autumn = turn("2026-10-24T21:59:00.000Z", 1) + turn("2026-10-24T22:00:00.000Z", 2) + turn("2026-10-25T22:59:00.000Z", 4) + turn("2026-10-25T23:00:00.000Z", 8);
    expect(days(autumn, "Europe/Madrid").map(([date, out]) => [date, out])).toEqual([["2026-10-24", 1], ["2026-10-25", 6], ["2026-10-26", 8]]);
    const spring = turn("2026-03-28T22:59:00.000Z", 1) + turn("2026-03-28T23:00:00.000Z", 2) + turn("2026-03-29T21:59:00.000Z", 4) + turn("2026-03-29T22:00:00.000Z", 8);
    expect(days(spring, "Europe/Madrid").map(([date, out]) => [date, out])).toEqual([["2026-03-28", 1], ["2026-03-29", 6], ["2026-03-30", 8]]);
  });

  it("a day with a turn on a model without a price has no ~$, and the other days keep theirs", () => {
    const text = turn("2026-12-01T10:00:00.000Z", 50_000) + turn("2026-12-02T10:00:00.000Z", 50_000) + turn("2026-12-02T11:00:00.000Z", 7, "mystery-1");
    expect(days(text, "UTC")).toEqual([
      ["2026-12-01", 50_000, 1],
      ["2026-12-02", 50_007, null],
    ]);
    expect(usageByDay(parse("claude-code", text).timeline, "UTC").total.costUsd).toBeNull();
  });

  it("counts a message written as several records once, on the day of the first", () => {
    const text = turn("2026-12-01T23:59:59.000Z", 50_000, undefined, "one") + turn("2026-12-02T00:00:01.000Z", 50_000, undefined, "one");
    expect(days(text, "UTC")).toEqual([
      ["2026-12-01", 50_000, 1],
      ["2026-12-02", 0, 0],
    ]);
  });

  it("lists a day the session was active and spent nothing", () => {
    expect(days(prompt("2026-12-03T10:00:00.000Z"), "UTC")).toEqual([["2026-12-03", 0, 0]]);
  });

  it("counts a turn without a usable time at the latest time before it; before any, apart from the days and in the total", () => {
    const after = turn("2026-12-01T10:00:00.000Z", 1) + turn(undefined, 2) + turn("not a time", 4) + turn("2026-12-02T10:00:00.000Z", 8);
    expect(days(after, "UTC").map(([date, out]) => [date, out])).toEqual([["2026-12-01", 7], ["2026-12-02", 8]]);

    const before = turn(undefined, 50_000) + turn("2026-12-01T10:00:00.000Z", 50_000);
    const byDay = usageByDay(parse("claude-code", before).timeline, "UTC");
    expect(byDay.days.map((d) => [d.date, d.costUsd])).toEqual([["2026-12-01", 1]]);
    expect(byDay.undated).toMatchObject({ tokens: { output: 50_000 }, costUsd: 1 });
    expect(byDay.total.costUsd).toBe(2);
    expect(summaryOf("claude-code", before).costUsd).toBe(2);
  });

  it("goes on from a state read back from the parse index", () => {
    const first = parse("claude-code", turn("2026-12-01T10:00:00.000Z", 150_000));
    const state = JSON.parse(JSON.stringify(first)) as SessionState;
    applyChunk("claude-code", state, Buffer.from(turn("2026-12-22T09:00:00.000Z", 50_000)));
    expect(usageByDay(state.timeline, "UTC").days.map((d) => [d.date, d.costUsd])).toEqual([["2026-12-01", 3], ["2026-12-22", 1]]);
    expect(summarize(state, { fileId: "f", provider: "claude-code", agent: "claude", transcript: "/t" }).costUsd).toBe(4);
  });

  it("refuses a zone there is none of", () => {
    expect(() => usageByDay({}, "Mars/Olympus")).toThrow(RangeError);
  });
});

describe("the ~$ from a time on", () => {
  const since = (text: string, from: string): number | null => costSince({ turns: parse("claude-code", text).timeline, beyond: {} }, Date.parse(from));
  const text = turn("2026-12-01T10:00:00.000Z", 150_000) + turn("2026-12-21T00:00:00.000Z", 50_000);

  it("holds only the turns from then on, that time included", () => {
    expect(since(text, "2026-12-01T00:00:00.000Z")).toBe(4);
    expect(since(text, "2026-12-21T00:00:00.000Z")).toBe(1);
    expect(since(text, "2026-12-21T01:00:00+01:00")).toBe(1);
    expect(since(text, "2026-12-21T00:15:00.000Z")).toBe(0);
  });

  it("leaves out turns without a price, and is unknown when there are no others; earlier ones do not matter", () => {
    const mystery = turn("2026-12-22T00:00:00.000Z", 9, "mystery-1");
    expect(since(text + mystery, "2026-12-21T00:00:00.000Z")).toBe(1);
    expect(since(text + mystery, "2026-12-22T00:00:00.000Z")).toBeNull();
    expect(since(turn("2026-12-01T00:00:00.000Z", 9, "mystery-1") + turn("2026-12-22T00:00:00.000Z", 50_000), "2026-12-21T00:00:00.000Z")).toBe(1);
  });

  it("leaves out what no time is known for", () => {
    expect(since(turn(undefined, 50_000) + turn("2026-12-22T00:00:00.000Z", 50_000), "2026-12-21T00:00:00.000Z")).toBe(1);
  });
});

describe("the days anything was spent on, from a time on", () => {
  const since = (text: string, from: string, timeZone: string, beyond = {}): string[] => [...new Set(daysSpentSince({ turns: parse("claude-code", text).timeline, beyond }, Date.parse(from), calendarIn(timeZone)))].sort();
  const text = turn("2026-12-20T10:00:00.000Z", 9) + turn("2026-12-21T23:30:00.000Z", 9) + turn("2026-12-22T10:00:00.000Z", 9);

  it("are the zone's days, that time's included and none before it", () => {
    expect(since(text, "2026-12-21T00:00:00.000Z", "UTC")).toEqual(["2026-12-21", "2026-12-22"]);
    expect(since(text, "2026-12-20T23:00:00.000Z", "Europe/Madrid")).toEqual(["2026-12-22"]);
  });

  it("hold a model without a price and money beyond turns, not a day with a prompt alone or a turn of no known time", () => {
    const from = "2026-12-21T00:00:00.000Z";
    expect(since(turn("2026-12-21T10:00:00.000Z", 9, "mystery-1") + prompt("2026-12-22T10:00:00.000Z"), from, "UTC")).toEqual(["2026-12-21"]);
    expect(since(turn(undefined, 9), from, "UTC")).toEqual([]);
    expect(since("", from, "UTC", { [Date.parse("2026-12-23T00:00:00.000Z") / 900_000]: 1, undated: 2 })).toEqual(["2026-12-23"]);
  });
});

describe("what was spent between two times", () => {
  it("counts the quarters both fall in whole, and nothing without a time", () => {
    const text = turn("2026-12-01T09:59:00.000Z", 1) + turn("2026-12-01T10:01:00.000Z", 2) + turn("2026-12-01T10:44:00.000Z", 4) + turn("2026-12-01T10:45:00.000Z", 8);
    const turns = parse("claude-code", turn(undefined, 16) + text).timeline;
    const quarter = Object.keys(turns).find((key) => Number(key) >= Number(Object.keys(parse("claude-code", turn("2026-12-01T10:01:00.000Z", 1)).timeline)[0])) ?? "";
    const spent = spentBetween({ turns, beyond: { [quarter]: 3 } }, Date.parse("2026-12-01T10:10:00.000Z"), Date.parse("2026-12-01T10:31:00.000Z"));
    expect(spent.tokens.output).toBe(6);
    expect(spent.costUsd).toBeGreaterThan(3);
  });
});
