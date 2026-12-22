import { describe, expect, it } from "vitest";

import { codexLimit, codexLimits, MONTH_MINUTES } from "../../../harness/fake-codex.ts";
import { parseCodexLimits, readRecorded } from "./codex-usage.ts";

const AT = new Date("2026-11-23T12:00:00.000Z");
const inMinutes = (minutes: number): string => new Date(AT.getTime() + minutes * 60_000).toISOString();
const DAY = 24 * 60;
const month = (used: number, resets = inMinutes(16 * DAY)) => ({ used, minutes: MONTH_MINUTES, resets });

describe("the answer to account/rateLimits/read", () => {
  it("gives the account's windows by their length, shortest first", () => {
    const week = { used: 40.5, minutes: 7 * DAY, resets: inMinutes(DAY) };
    const hours = { used: 3, minutes: 300, resets: inMinutes(60) };
    expect(parseCodexLimits(codexLimits(codexLimit(week, hours)), AT)).toEqual([
      { id: "secondary", seconds: 18_000, scope: null, usedPercent: 3, resetsAt: inMinutes(60) },
      { id: "primary", seconds: 604_800, scope: null, usedPercent: 40.5, resetsAt: inMinutes(DAY) },
    ]);
    expect(parseCodexLimits({ rateLimits: codexLimit(month(7)), rateLimitsByLimitId: null }, AT)).toMatchObject([{ seconds: 30 * 86_400, usedPercent: 7 }]);
  });

  it("an unused window whose reset moves with the read has not started; one with a fixed reset has", () => {
    const resets = (used: number, minutes: number) => {
      const windows = parseCodexLimits(codexLimits(codexLimit(month(used, inMinutes(minutes)))), AT);
      return Array.isArray(windows) ? windows[0]?.resetsAt : windows;
    };
    expect(resets(0, MONTH_MINUTES)).toBeNull();
    expect(resets(0, MONTH_MINUTES - 1)).toBeNull();
    expect(resets(0, 16 * DAY)).toBe(inMinutes(16 * DAY));
    expect(resets(1, MONTH_MINUTES)).toBe(inMinutes(MONTH_MINUTES));
  });

  it("another limit stands beside the account's own as one model's, and never in its place", () => {
    const other = codexLimit(month(95), null, "codex_spark", "Spark");
    const windows = parseCodexLimits(codexLimits(codexLimit(month(7)), [other]), AT);
    expect(windows).toMatchObject([
      { id: "primary", scope: null, usedPercent: 7 },
      { id: "codex_spark:primary", scope: { kind: "model", name: "Spark" }, usedPercent: 95 },
    ]);
    expect(parseCodexLimits({ ...codexLimits(codexLimit(month(7)), [other]), rateLimits: other }, AT)).toEqual(windows);
    expect(parseCodexLimits(codexLimits(codexLimit(month(7)), [{ limitId: "x", primary: "?" }]), AT)).toHaveLength(1);
  });

  it("tells no limits from limits it cannot read", () => {
    expect(parseCodexLimits(codexLimits(codexLimit(null)), AT)).toBe("none");
    for (const result of [null, {}, { rateLimits: null }, { rateLimits: { primary: { windowDurationMins: 300 } } }, { rateLimits: { primary: { usedPercent: 1 }, secondary: 4 } }])
      expect(parseCodexLimits(result, AT), JSON.stringify(result)).toBeNull();
  });
});

describe("what a transcript recorded", () => {
  const primary = { used_percent: 0, window_minutes: MONTH_MINUTES, resets_at: AT.getTime() / 1000 + MONTH_MINUTES * 60 };
  it("is read at its own time", () => {
    const record = { at: AT.toISOString(), plan: "go", primary, secondary: null };
    expect(readRecorded(record)).toEqual({ readAt: AT.toISOString(), plan: "go", windows: [{ id: "primary", seconds: 2_592_000, scope: null, usedPercent: 0, resetsAt: null }] });
    expect(readRecorded({ ...record, primary: { ...primary, used_percent: "?" } })).toBeNull();
  });
});
