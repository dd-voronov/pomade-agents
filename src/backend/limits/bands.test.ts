import { describe, expect, it } from "vitest";

import type { LimitAccount, LimitWindow } from "../../shared/limits.ts";
import { allowanceOf, compareAllowance, earliest } from "./bands.ts";

const NOW = new Date("2026-11-23T12:00:00Z");
const HOUR = 3600;
const inHours = (h: number): string => new Date(NOW.getTime() + h * HOUR * 1000).toISOString();
/** 5 hours, half gone; the week, half gone; Fable's week, half gone. */
const session = (usedPercent: number, resetsAt: string | null = inHours(2.5)): LimitWindow => ({ id: "session", seconds: 5 * HOUR, scope: null, usedPercent, resetsAt });
const week = (usedPercent: number, resetsAt: string | null = inHours(84)): LimitWindow => ({ id: "week", seconds: 168 * HOUR, scope: null, usedPercent, resetsAt });
const fable = (usedPercent: number, resetsAt: string | null = inHours(84)): LimitWindow => ({ id: "fable", seconds: 168 * HOUR, scope: { kind: "model", name: "Fable" }, usedPercent, resetsAt });
const read = (windows: LimitWindow[], over: Partial<LimitAccount> = {}) => ({ state: "ok" as const, readAt: NOW.toISOString(), windows, ...over });
const opus = (windows: LimitWindow[], over: Partial<LimitAccount> = {}) => allowanceOf(read(windows, over), "opus", NOW);

describe("the band", () => {
  it("is room while every limit lasts to its reset, with the share left of the tightest", () => {
    expect(opus([session(20), week(50)])).toEqual({ spent: false, band: "room", left: 50 });
    expect(opus([session(0), week(0)])).toEqual({ spent: false, band: "room", left: 100 });
  });

  it("is room for limits that have not started, known to be whole", () => {
    expect(opus([session(0, null), week(0, null)])).toEqual({ spent: false, band: "room", left: 100 });
    expect(opus([session(0, null), week(10)])).toEqual({ spent: false, band: "room", left: 90 });
  });

  it("is conserve when a limit runs out before its reset at the pace so far", () => {
    expect(opus([session(51), week(10)])).toEqual({ spent: false, band: "conserve", left: 49 });
  });

  it("is room while less than a tenth of a limit's span has passed, which is too little to tell a pace", () => {
    expect(opus([session(9, inHours(4.6)), week(3, inHours(166))])).toEqual({ spent: false, band: "room", left: 91 });
  });

  it("is near-floor from a tenth left down, whatever the pace", () => {
    expect(opus([session(89.9, inHours(0.1)), week(0)])).toMatchObject({ band: "room" });
    expect(opus([session(90, inHours(0.1)), week(0)])).toEqual({ spent: false, band: "near-floor", left: 10 });
    expect(opus([session(99.5), week(0)])).toEqual({ spent: false, band: "near-floor", left: 0.5 });
  });

  it("is unknown with the share kept when the pace cannot be told", () => {
    expect(opus([{ ...session(30), seconds: null }, week(10)])).toEqual({ spent: false, band: "unknown", left: 70 });
    expect(opus([session(30, null), week(10)])).toEqual({ spent: false, band: "unknown", left: 70 });
  });

  const unknown = { spent: false, band: "unknown", left: null };
  it.each<[string, Partial<LimitAccount>]>([
    ["older than 30 minutes", { readAt: new Date(NOW.getTime() - 30 * 60_000 - 1).toISOString() }],
    ["failed", { state: "unreadable" }],
    ["pending", { state: "pending", readAt: null }],
  ])("is unknown for a reading that is %s, neither zero nor full", (_what, over) => {
    expect(opus([session(100), week(0)], over)).toEqual(unknown);
    expect(opus([session(0), week(0)], over)).toEqual(unknown);
  });
  it("still holds at exactly 30 minutes", () => {
    expect(opus([session(0), week(0)], { readAt: new Date(NOW.getTime() - 30 * 60_000).toISOString() })).toMatchObject({ band: "room" });
  });

  it("is unknown once a reset has passed since the reading, a used-up limit included; another spent one still holds", () => {
    expect(opus([session(100, inHours(-0.1)), week(10)])).toEqual(unknown);
    expect(opus([session(5, inHours(-0.1)), week(100)])).toEqual({ spent: true, backAt: inHours(84) });
  });
});

describe("a spent allowance", () => {
  it("is back when all its spent limits are; not known when one of them does not say", () => {
    expect(opus([session(100), week(40)])).toEqual({ spent: true, backAt: inHours(2.5) });
    expect(opus([session(100), week(100)])).toEqual({ spent: true, backAt: inHours(84) });
    expect(opus([session(100), week(100, null)])).toEqual({ spent: true, backAt: null });
  });

  it("of one model bounds that model alone, and one of another surface none", () => {
    const windows = [session(10), week(10), fable(100), { ...week(100), id: "review", scope: { kind: "surface" as const, name: "Code review" } }];
    expect(allowanceOf(read(windows), "fable", NOW)).toEqual({ spent: true, backAt: inHours(84) });
    expect(allowanceOf(read(windows), "opus", NOW)).toEqual({ spent: false, band: "room", left: 90 });
  });
});

it("orders by band, then by the share left, an unknown share last", () => {
  const order = [
    { band: "unknown" as const, left: null },
    { band: "near-floor" as const, left: 9 },
    { band: "unknown" as const, left: 70 },
    { band: "conserve" as const, left: 95 },
    { band: "room" as const, left: 20 },
    { band: "room" as const, left: 60 },
  ].sort(compareAllowance);
  expect(order.map((a) => [a.band, a.left])).toEqual([["room", 60], ["room", 20], ["conserve", 95], ["near-floor", 9], ["unknown", 70], ["unknown", null]]);
  expect(earliest([])).toBeNull();
});
