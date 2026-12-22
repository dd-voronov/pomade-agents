import { describe, expect, it } from "vitest";

import { isLimitsAnswer, isLimitsChanged, readingKnown, type LimitAccount, type LimitsAnswer } from "./limits.ts";
import { runsOutAt, windowSignals } from "./limits-pace.ts";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-11-23T12:00:00Z");
const WEEK = 7 * 24 * 3600;
const at = (ms: number): string => new Date(NOW + ms).toISOString();

const ACCOUNT: LimitAccount = {
  id: "claude-1",
  provider: "claude",
  name: "Claude",
  email: null,
  plan: "max",
  agents: ["claude"],
  state: "ok",
  readAt: at(0),
  windows: [
    { id: "session", seconds: 18_000, scope: null, usedPercent: 12.5, resetsAt: at(HOUR) },
    { id: "monthly:x", seconds: null, scope: { kind: "model", name: "X" }, usedPercent: 0, resetsAt: null },
  ],
  extraUsage: null,
};
const ANSWER: LimitsAnswer = { epoch: "e", revision: 1, reading: false, checkedAt: at(0), problem: null, accounts: [ACCOUNT], agents: [{ agent: "claude", state: "account", account: "claude-1" }] };

describe("values that crossed the broker", () => {
  it("are taken only whole", () => {
    expect(isLimitsAnswer(ANSWER)).toBe(true);
    expect(isLimitsAnswer({ ...ANSWER, accounts: [{ ...ACCOUNT, provider: "codex", windows: [{ id: "month", seconds: 30 * 86_400, scope: null, usedPercent: 7, resetsAt: null }] }] })).toBe(true);
    for (const bad of [null, {}, { ...ANSWER, revision: -1 }, { ...ANSWER, reading: "no" }, { ...ANSWER, accounts: [{ ...ACCOUNT, state: "fine" }] }, { ...ANSWER, accounts: [{ ...ACCOUNT, windows: [{ id: "x" }] }] }, { ...ANSWER, agents: [{ agent: "a", state: "gone", account: null }] }])
      expect(isLimitsAnswer(bad), JSON.stringify(bad)).toBe(false);
    expect(isLimitsChanged({ epoch: "e", revision: 2 })).toBe(true);
    expect(isLimitsChanged({ epoch: "e" })).toBe(false);
  });
});

describe("a reading", () => {
  it("tells of now for 30 minutes", () => {
    const account = { readAt: at(0) };
    expect(readingKnown(account, new Date(NOW + 30 * 60_000))).toBe(true);
    expect(readingKnown(account, new Date(NOW + 30 * 60_000 + 1))).toBe(false);
    expect(readingKnown({ readAt: null }, new Date(NOW))).toBe(false);
  });
});

describe("the pace of a window", () => {
  const week = (usedPercent: number, resetsIn: number) => ({ usedPercent, seconds: WEEK, resetsAt: at(resetsIn) });

  it("runs out ahead of the reset at the average so far", () => {
    // Four of seven days gone, 80 % used: 20 % a day, so the rest lasts one day.
    expect(runsOutAt(week(80, 3 * 24 * HOUR), NOW)?.toISOString()).toBe(at(24 * HOUR));
  });

  it("is nothing to say when it lasts, is used up, has barely begun or cannot be worked out", () => {
    expect(runsOutAt(week(50, 3 * 24 * HOUR), NOW)).toBeNull();
    expect(runsOutAt(week(100, 3 * 24 * HOUR), NOW)).toBeNull();
    expect(runsOutAt(week(9, 6.8 * 24 * HOUR), NOW)).toBeNull();
    expect(runsOutAt({ usedPercent: 80, seconds: null, resetsAt: at(HOUR) }, NOW)).toBeNull();
    expect(runsOutAt({ usedPercent: 80, seconds: WEEK, resetsAt: null }, NOW)).toBeNull();
    expect(runsOutAt(week(80, -HOUR), NOW)).toBeNull();
  });

  it("tells a window not started from one it cannot measure", () => {
    expect(windowSignals({ usedPercent: 0, seconds: WEEK, resetsAt: null }, NOW)).toEqual({ kind: "untriggered" });
    expect(windowSignals({ usedPercent: 4, seconds: WEEK, resetsAt: null }, NOW)).toEqual({ kind: "unmeasurable" });
    expect(windowSignals(week(0, 6.8 * 24 * HOUR), NOW)).toMatchObject({ kind: "measured", exhaustedAtMs: null, confidence: "early" });
  });
});
