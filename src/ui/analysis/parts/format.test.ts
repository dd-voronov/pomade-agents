import { describe, expect, it } from "vitest";

import { anyTokens, comingText, costText, countText, dayText, durationText, newTokens, numberText, spentText, timesText, tokenPair, tokensText, typeText, weekdayText } from "./format.ts";

const now = new Date(2026, 11, 18, 15, 40);
const at = (day: number, hour: number, minute = 0): string => new Date(2026, 11, day, hour, minute).toISOString();

it("names the day of the week", () => {
  expect([weekdayText(now), weekdayText(new Date(2026, 11, 20))]).toEqual(["Friday", "Sunday"]);
});

it("names types and times", () => {
  expect(["preference", "not_accurate", "x-ray"].map(typeText)).toEqual(["Preference", "Not accurate", "X ray"]);
  expect([1, 3, 4].map(timesText)).toEqual(["once", "three times", "4 times"]);
});

describe("numbers", () => {
  it("counts things", () => {
    expect(numberText(1234.4)).toBe("1,234");
    expect(countText(1, "piece")).toBe("1 piece");
    expect(countText(0, "piece")).toBe("0 pieces");
    expect(countText(1200, "reply", "replies")).toBe("1,200 replies");
  });

  it("shortens tokens, and never writes 1000K or 1000M", () => {
    const cases: [number, string][] = [[0, "0"], [820, "820"], [1000, "1K"], [158_900, "159K"], [999_499, "999K"], [999_500, "1.0M"], [2_340_000, "2.3M"], [99_949_999, "99.9M"], [99_950_000, "100M"], [140_200_000, "140M"], [999_500_000, "1.0B"], [1_230_000_000, "1.2B"]];
    for (const [n, text] of cases) expect(tokensText(n), String(n)).toBe(text);
  });

  it("tells the tokens read from the cache apart from the new ones", () => {
    const spent = { input: 200_000, output: 300_000, cacheRead: 884_000_000, cacheWrite: 700_000 };
    expect(newTokens(spent)).toBe(1_200_000);
    expect(tokenPair(spent)).toEqual({
      main: "1.2M",
      cached: "884M",
      title: "1.2M new: what you and the agent added to the conversation\n884M cached: the same text read again on each turn, at a small part of the price",
    });
    expect(spentText(spent)).toBe("1.2M (884M) tokens");
    expect(tokenPair({ ...spent, cacheRead: 0 })).toEqual({ main: "1.2M", cached: null, title: "1.2M new: what you and the agent added to the conversation" });
  });

  it("knows no tokens from cached ones alone", () => {
    const none = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    expect([anyTokens(none), spentText(none)]).toEqual([false, "0 tokens"]);
    expect([anyTokens({ ...none, cacheRead: 5000 }), spentText({ ...none, cacheRead: 5000 })]).toEqual([true, "0 (5K) tokens"]);
    expect(spentText({ ...none, output: 1 })).toBe("1 token");
  });

  it("writes dollars, from a hundred on without cents", () => {
    expect([4.823, 0, 99.99, 99.996, 1234.5].map(costText)).toEqual(["~$4.82", "~$0.00", "~$99.99", "~$100", "~$1,235"]);
  });

  it("writes how long something took", () => {
    const cases: [number, string][] = [[0, "under 1m"], [0.4, "under 1m"], [0.6, "1m"], [42, "42m"], [59.6, "1h 00m"], [65, "1h 05m"], [5999, "99h 59m"], [6000, "100h"], [90_000, "1,500h"]];
    for (const [minutes, text] of cases) expect(durationText(minutes * 60_000), String(minutes)).toBe(text);
  });
});

describe("days", () => {
  it("writes the day of a date or a time", () => {
    expect(dayText("2026-12-24", now)).toBe("Dec 24");
    expect(dayText("2025-01-02", now)).toBe("Jan 2, 2025");
    expect(dayText(at(3, 23, 59), now)).toBe("Dec 3");
    expect(dayText(null, now)).toBe("no date");
    expect(dayText("soon", now)).toBe("no date");
  });

  it("writes a moment that comes", () => {
    const cases: [string, string][] = [[at(18, 18), "today at 18:00"], [at(19, 3), "tonight at 03:00"], [at(19, 9, 5), "tomorrow at 09:05"], [at(21, 3), "on Mon at 03:00"], [at(25, 3), "on Fri, Dec 25 at 03:00"], [new Date(2027, 0, 1, 9).toISOString(), "on Fri, Jan 1, 2027 at 09:00"]];
    for (const [iso, text] of cases) expect(comingText(iso, now), iso).toBe(text);
    expect(comingText(null, now)).toBeNull();
  });
});
