import { describe, expect, it } from "vitest";

import { daysSpent, isUsageByDayAnswer, type UsageDay } from "./usage-by-day.ts";

const NONE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const day = (date: string, patch: Partial<UsageDay> = {}): UsageDay => ({ date, tokens: NONE, costUsd: 0, ...patch });

describe("Usage by day", () => {
  it("counts the days anything was spent on: tokens of any model, or money with no tokens", () => {
    const days = [
      day("2026-12-01"),
      day("2026-12-02", { tokens: { ...NONE, cacheRead: 5 }, costUsd: 0.01 }),
      day("2026-12-03", { tokens: { ...NONE, output: 5 }, costUsd: null }),
      day("2026-12-04", { costUsd: 0.2 }),
    ];
    expect(daysSpent(days)).toBe(3);
    expect(daysSpent([])).toBe(0);
  });

  it("knows a well-formed answer", () => {
    const usage = { id: "s1", total: { tokens: NONE, costUsd: 0 }, undated: null, days: [day("2026-12-01")] };
    expect(isUsageByDayAnswer({ sessions: [usage] })).toBe(true);
    expect(isUsageByDayAnswer({ sessions: [] })).toBe(true);
    expect(isUsageByDayAnswer({})).toBe(false);
    expect(isUsageByDayAnswer({ sessions: [{ ...usage, days: [{ date: "2026-12-01" }] }] })).toBe(false);
  });
});
