// The periods the numbers are asked for, as quarters of an hour (`../stores/timeline.ts`) in the user's calendar. A day begins at the
// first quarter that has its date, so a day of 23 or 25 hours is whole.

import type { NumbersPeriod, WeekInPeriod } from "../../shared/numbers.ts";
import { QUARTER_MS, quarterOf, type Calendar } from "../stores/timeline.ts";

/** From the quarter `from` on, before the quarter `to`. */
export interface QuarterSpan {
  from: number;
  to: number;
}

export const isIn = ({ from, to }: QuarterSpan, quarter: number): boolean => quarter >= from && quarter < to;

/** Time zones are less than a day from UTC. */
const DAY_QUARTERS = 96;
const DAY_MS = DAY_QUARTERS * QUARTER_MS;

const WEEKS_SHOWN = 12;

const dayAfter = (date: string, days: number): string => new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
/** The Monday of the week `date` is in. */
const mondayOf = (date: string): string => dayAfter(date, -((new Date(date).getUTCDay() + 6) % 7));

/** The first quarter of `date`. */
function startOf(date: string, dateOf: Calendar): number {
  const utc = quarterOf(Date.parse(date));
  let before = utc - DAY_QUARTERS;
  let from = utc + DAY_QUARTERS;
  while (from - before > 1) {
    const middle = Math.floor((before + from) / 2);
    if (dateOf(middle) >= date) from = middle;
    else before = middle;
  }
  return from;
}

/** The period at `now` (ms), and the one of the same length before it; one that goes on ends with the quarter of now, and the one before it
 *  at the same time of its last day. */
export function periodAt(period: NumbersPeriod, now: number, dateOf: Calendar): { period: QuarterSpan; before: QuarterSpan | null } {
  const today = dateOf(quarterOf(now));
  const begins = (date: string): number => startOf(date, dateOf);
  if (period === "all") return { period: { from: -Infinity, to: Infinity }, before: null };
  if (period === "last-week") {
    const monday = mondayOf(today);
    const [older, old, recent] = [-14, -7, 0].map((days) => begins(dayAfter(monday, days))) as [number, number, number];
    return { period: { from: old, to: recent }, before: { from: older, to: old } };
  }
  const first = period === "this-week" ? mondayOf(today) : dayAfter(today, -29);
  const length = period === "this-week" ? 7 : 30;
  const to = quarterOf(now) + 1;
  const back = dayAfter(today, -length);
  // A day an hour shorter than this one ends sooner.
  const until = Math.min(begins(back) + (to - begins(today)), begins(dayAfter(back, 1)));
  return { period: { from: begins(first), to }, before: { from: begins(dayAfter(first, -length)), to: until } };
}

/** Tells the Monday of the week a quarter is in; quick for quarters that come in order of time. */
export function weeksIn(dateOf: Calendar): (quarter: number) => string {
  const known: (QuarterSpan & { monday: string })[] = [];
  let last: (typeof known)[number] | undefined;
  return (quarter) => {
    if (last !== undefined && isIn(last, quarter)) return last.monday;
    last = known.find((week) => isIn(week, quarter));
    if (last === undefined) {
      const monday = mondayOf(dateOf(quarter));
      last = { monday, ...weekFrom(monday, dateOf) };
      known.push(last);
    }
    return last.monday;
  };
}

const weekFrom = (monday: string, dateOf: Calendar): QuarterSpan => ({ from: startOf(monday, dateOf), to: startOf(dayAfter(monday, 7), dateOf) });

/** The Mondays of the calendar weeks up to that of `now`: the last twelve, or all since `first`. */
export function mondaysTo(now: number, dateOf: Calendar, first?: string): string[] {
  const last = mondayOf(dateOf(quarterOf(now)));
  const mondays: string[] = [];
  for (let monday = first ?? dayAfter(last, -7 * (WEEKS_SHOWN - 1)); monday <= last; monday = dayAfter(monday, 7)) mondays.push(monday);
  return mondays;
}

/** How much of a week, as far as it has gone by `now`, is in `period`. */
export function partIn(period: QuarterSpan, monday: string, now: number, dateOf: Calendar): WeekInPeriod {
  const week = weekFrom(monday, dateOf);
  const to = Math.min(week.to, quarterOf(now) + 1);
  if (to <= period.from || week.from >= period.to) return "none";
  return week.from >= period.from && to <= period.to ? "whole" : "part";
}
