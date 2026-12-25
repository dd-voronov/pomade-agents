// The periods of the numbers in the user's calendar, over days of 23 and 25 hours.

import { describe, expect, it } from "vitest";

import type { NumbersPeriod } from "../../shared/numbers.ts";
import { QUARTER_MS, calendarIn, quarterOf } from "../stores/timeline.ts";
import { mondaysTo, partIn, periodAt, weeksIn, type QuarterSpan } from "./periods.ts";

const MADRID = calendarIn("Europe/Madrid");
const iso = (span: QuarterSpan | null): string[] | null => (span === null ? null : [span.from, span.to].map((quarter) => new Date(quarter * QUARTER_MS).toISOString().slice(0, 16)));
const at = (period: NumbersPeriod, now: string, calendar = MADRID): (string[] | null)[] => {
  const spans = periodAt(period, Date.parse(now), calendar);
  return [iso(spans.period), iso(spans.before)];
};

describe("the periods", () => {
  // Wednesday, 13:07 in Madrid.
  const WEDNESDAY = "2026-11-18T12:07:00.000Z";

  it("are the week so far beside the same part of last week", () => {
    expect(at("this-week", WEDNESDAY)).toEqual([["2026-11-15T23:00", "2026-11-18T12:15"], ["2026-11-08T23:00", "2026-11-11T12:15"]]);
    // On a Sunday the week is the one that ends; just after midnight on Monday it is a quarter old.
    expect(at("this-week", "2026-11-22T22:59:00.000Z")).toEqual([["2026-11-15T23:00", "2026-11-22T23:00"], ["2026-11-08T23:00", "2026-11-15T23:00"]]);
    expect(at("this-week", "2026-11-22T23:01:00.000Z")).toEqual([["2026-11-22T23:00", "2026-11-22T23:15"], ["2026-11-15T23:00", "2026-11-15T23:15"]]);
  });

  it("are last week beside the one before, and 30 days beside the 30 before", () => {
    expect(at("last-week", WEDNESDAY)).toEqual([["2026-11-08T23:00", "2026-11-15T23:00"], ["2026-11-01T23:00", "2026-11-08T23:00"]]);
    expect(at("30-days", WEDNESDAY)).toEqual([["2026-10-19T22:00", "2026-11-18T12:15"], ["2026-09-19T22:00", "2026-10-19T11:15"]]);
  });

  it("follow the clock over its changes", () => {
    // The clocks went back on Sunday, 2026-10-25, and forward on Sunday, 2026-03-29.
    expect(at("last-week", "2026-10-28T12:00:00.000Z")).toEqual([["2026-10-18T22:00", "2026-10-25T23:00"], ["2026-10-11T22:00", "2026-10-18T22:00"]]);
    expect(at("this-week", "2026-04-01T10:00:00.000Z")).toEqual([["2026-03-29T22:00", "2026-04-01T10:15"], ["2026-03-22T23:00", "2026-03-25T11:15"]]);
    // The last quarter of a day of 25 hours has none beside it in one of 24.
    expect(at("this-week", "2026-10-25T22:59:00.000Z")).toEqual([["2026-10-18T22:00", "2026-10-25T23:00"], ["2026-10-11T22:00", "2026-10-18T22:00"]]);
  });

  it("are of the zone asked for, a quarter of an hour off too", () => {
    expect(at("last-week", WEDNESDAY, calendarIn("Asia/Kathmandu"))[0]).toEqual(["2026-11-08T18:15", "2026-11-15T18:15"]);
    expect(at("last-week", WEDNESDAY, calendarIn("Pacific/Kiritimati"))[0]).toEqual(["2026-11-08T10:00", "2026-11-15T10:00"]);
  });

  it("have weeks by their Mondays, whatever order the quarters come in", () => {
    const mondayAt = weeksIn(MADRID);
    const monday = (time: string): string => mondayAt(quarterOf(Date.parse(time)));
    expect(["2026-11-15T22:59:00Z", "2026-11-15T23:00:00Z", "2026-11-15T22:45:00Z", "2027-01-01T12:00:00Z", "2026-11-22T22:45:00Z"].map(monday)).toEqual(["2026-11-09", "2026-11-16", "2026-11-09", "2026-12-28", "2026-11-16"]);
  });

  it("are shown among the last twelve weeks, each wholly, partly or not in them", () => {
    const now = Date.parse(WEDNESDAY);
    const mondays = mondaysTo(now, MADRID);
    expect([mondays.length, mondays[0], mondays.at(-1)]).toEqual([12, "2026-08-31", "2026-11-16"]);
    expect(mondaysTo(now, MADRID, "2026-10-26")).toEqual(["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16"]);
    const shown = (name: NumbersPeriod): string[] => mondays.slice(-6).map((monday) => partIn(periodAt(name, now, MADRID).period, monday, now, MADRID));
    // This week as far as it has gone.
    expect(shown("this-week")).toEqual(["none", "none", "none", "none", "none", "whole"]);
    expect(shown("last-week")).toEqual(["none", "none", "none", "none", "whole", "none"]);
    // From Tuesday, 20 October.
    expect(shown("30-days")).toEqual(["none", "part", "whole", "whole", "whole", "whole"]);
    expect(shown("all")).toEqual(Array(6).fill("whole"));
  });
});
