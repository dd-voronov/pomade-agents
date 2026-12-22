import { describe, expect, it } from "vitest";

import type { LimitAccount, LimitAgent, LimitsAnswer, LimitWindow } from "../../shared/limits.ts";
import { agoText, briefOf, cardAccount, isSignedOut, leadWindow, noAccounts, planText, readProblem, timeLeft, timeLeftShort, toneOf, usedOf, windowLabel, windowNote, windowShort, windowTip } from "./limits-model.ts";

// Local time throughout, as the screens show it.
const NOW = new Date(2026, 10, 23, 11, 40);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const inMs = (ms: number): string => new Date(NOW.getTime() + ms).toISOString();

const window = (usedPercent: number, over: Partial<LimitWindow> = {}): LimitWindow => ({ id: "weekly_all", seconds: 7 * 86_400, scope: null, usedPercent, resetsAt: inMs(6 * DAY + 22 * HOUR), ...over });
const session = (usedPercent: number): LimitWindow => window(usedPercent, { id: "session", seconds: 18_000, resetsAt: inMs(2 * HOUR + 20 * 60_000) });
const fable = (usedPercent: number): LimitWindow => window(usedPercent, { id: "weekly_scoped:fable", scope: { kind: "model", name: "Fable" } });
const account = (windows: LimitWindow[], over: Partial<LimitAccount> = {}): LimitAccount => ({ id: "a", provider: "claude", name: "Claude", email: null, plan: "max", agents: ["claude"], state: "ok", readAt: inMs(-60_000), windows, extraUsage: null, ...over });
const answer = (over: Partial<LimitsAnswer> = {}): LimitsAnswer => ({ epoch: "e", revision: 1, reading: false, checkedAt: inMs(0), problem: null, accounts: [], agents: [], ...over });

describe("an account in short", () => {
  const short = (a: LimitAccount): string => {
    const { share, time } = briefOf(a, NOW);
    return time === null ? share : `${share} · ${time}`;
  };

  it("says what is left of its longest limit", () => {
    expect(short(account([session(15), window(77, { resetsAt: inMs(2 * DAY + 22 * HOUR) }), fable(99)]))).toBe("23% left · 3 d");
    expect(short(account([window(15, { id: "month", seconds: 30 * 86_400, resetsAt: inMs(16 * DAY) })]))).toBe("85% left · 16 d");
  });

  it("gives way to a shorter one that is nearly gone, when that has less left", () => {
    expect(short(account([session(86), window(35)]))).toBe("14% left · 2 h");
    expect(short(account([session(74), window(35)]))).toBe("65% left · 7 d");
    expect(short(account([session(80), window(95)]))).toBe("5% left · 7 d");
    expect(leadWindow([fable(10)])?.id).toBe("weekly_scoped:fable");
  });

  it("is unknown past 30 minutes, never zero", () => {
    expect(short(account([window(2)], { readAt: inMs(-31 * 60_000) }))).toBe("unknown");
    expect(short(account([], { state: "unreadable", readAt: null }))).toBe("unknown");
    expect(short(account([], { state: "pending", readAt: null }))).toBe("reading…");
    expect(short(account([window(2)], { state: "unreadable" }))).toBe("98% left · 7 d");
  });
});

describe("a window", () => {
  it("is named by its length, or by the model it bounds", () => {
    expect([session(0), window(0), fable(0), window(0, { seconds: 30 * 86_400 }), window(0, { id: "monthly_all", seconds: null })].map((w) => [windowLabel(w), windowShort(w)])).toEqual([
      ["5 hours", "5 h"],
      ["Week", "Week"],
      ["Fable, week", "Fable"],
      ["30 days", "30 d"],
      ["Monthly all", "Monthly all"],
    ]);
  });

  it("shows 100 only when nothing is left, and colours from 75 and 90", () => {
    expect([14.6, 99.7, 100].map((n) => usedOf(window(n)))).toEqual([15, 99, 100]);
    expect([74.9, 75, 90].map((n) => toneOf(window(n)))).toEqual(["ok", "warn", "bad"]);
  });

  it("says its reset, its return, or when it runs out before that", () => {
    const week = (used: number): string => windowNote(window(used, { resetsAt: inMs(3 * DAY) }), true, NOW).text;
    expect(windowNote(session(10), true, NOW)).toEqual({ text: "resets today 14:00", strong: false });
    expect(week(50)).toBe("resets Thu 26 Nov, 11:40");
    expect(week(80)).toBe("runs out Tue 24 Nov");
    expect(week(100)).toBe("back Thu 26 Nov, 11:40");
    expect(windowNote(session(100), false, NOW).text).toBe("unknown now");
    expect(windowNote(window(0, { resetsAt: null }), true, NOW).text).toBe("not started");
    expect(windowTip(window(80, { resetsAt: inMs(3 * DAY) }), NOW)).toBe("Week: 80% used, 20% left. Resets Thu 26 Nov, 11:40 (in 3 d). At this pace it runs out Tue 24 Nov.");
  });
});

describe("times", () => {
  it("are in the unit that matters", () => {
    expect([16.2 * DAY, 6 * DAY + 22 * HOUR, 2 * HOUR + 20 * 60_000, 5 * 60_000, 1, -1].map((ms) => timeLeft(inMs(ms), NOW))).toEqual(["16 d", "6 d 22 h", "2 h 20 min", "5 min", "1 min", "now"]);
    expect([2.9 * DAY, 23.5 * HOUR, 40 * 60_000].map((ms) => timeLeftShort(inMs(ms), NOW))).toEqual(["3 d", "23 h", "40 min"]);
    expect([0, -3 * 60_000, -125 * 60_000].map((ms) => agoText(inMs(ms), NOW))).toEqual(["just now", "3 min ago", "2 h ago"]);
  });
});

describe("who and what is wrong", () => {
  it("names the plan and the last good read", () => {
    expect(planText(account([]))).toBe("Claude Max");
    expect(planText(account([], { plan: null }))).toBe("");
    expect(readProblem(account([window(1)]), NOW)).toBeNull();
    expect(readProblem(account([window(1)], { state: "unreadable", readAt: inMs(-47 * 60_000) }), NOW)).toBe("Could not read since 10:53");
    expect(readProblem(account([window(1)], { readAt: inMs(-47 * 60_000) }), NOW)).toBe("Last read 10:53");
    expect(readProblem(account([], { state: "unreadable", readAt: null }), NOW)).toBe("Could not read");
  });

  it("tells why there is no account", () => {
    const agents = (...states: LimitAgent["state"][]): LimitAgent[] => states.map((state, i) => ({ agent: `a${i}`, state, account: null }));
    expect(noAccounts(null).short).toBe("reading…");
    expect(noAccounts(answer({ checkedAt: null })).short).toBe("reading…");
    expect(noAccounts(answer({ problem: "x", agents: agents("unknown") }))).toEqual({ state: "problem", short: "unknown" });
    expect(noAccounts(answer({ agents: agents("signed-out", "unknown") })).short).toBe("unknown");
    expect(noAccounts(answer({ agents: agents("signed-out", "no-subscription") })).short).toBe("not signed in");
    expect(noAccounts(answer({ agents: agents("no-subscription") })).short).toBe("no subscription");
  });

  it("names a card's account only when there are two of Claude's to tell apart", () => {
    const agents: LimitAgent[] = [{ agent: "x", state: "account", account: "a" }, { agent: "y", state: "signed-out", account: null }];
    const two = answer({ accounts: [account([]), account([], { id: "b" })], agents });
    expect(cardAccount(two, "x")?.id).toBe("a");
    expect(cardAccount(two, "y")).toBeNull();
    expect(cardAccount(two, "codex")).toBeUndefined();
    expect(cardAccount(answer({ accounts: [account([])], agents }), "x")).toBeUndefined();
    expect([isSignedOut(two, "y"), isSignedOut(two, "x"), isSignedOut(null, "y")]).toEqual([true, false, false]);
  });
});
