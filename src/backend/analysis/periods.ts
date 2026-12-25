// The periods the numbers are asked for, as quarters of an hour (`../stores/timeline.ts`) in the user's calendar. A day begins at the
// first quarter that has its date, so a day of 23 or 25 hours is whole.

import type { BarUnit, NumbersPeriod } from "../../shared/numbers.ts";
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

const DAYS: Record<BarUnit, number> = { day: 1, week: 7 };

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

/** What a bar of a period stands for. */
export const unitOf = (period: NumbersPeriod): BarUnit => (period === "this-week" || period === "last-week" ? "day" : "week");

/** The day, or the Monday of the week, that a quarter is in; quick for quarters that come in order of time. */
export function barsIn(unit: BarUnit, dateOf: Calendar): (quarter: number) => string {
  const days = DAYS[unit];
  const known: (QuarterSpan & { start: string })[] = [];
  let last: (typeof known)[number] | undefined;
  return (quarter) => {
    if (last !== undefined && isIn(last, quarter)) return last.start;
    last = known.find((bar) => isIn(bar, quarter));
    if (last === undefined) {
      const date = dateOf(quarter);
      const start = unit === "day" ? date : mondayOf(date);
      last = { start, from: startOf(start, dateOf), to: startOf(dayAfter(start, days), dateOf) };
      known.push(last);
    }
    return last.start;
  };
}

/** Where each bar of a period begins: of a week all its seven days, else every week from the first of `filled` to the last. */
export function barStarts(period: NumbersPeriod, now: number, dateOf: Calendar, filled: readonly string[]): string[] {
  if (unitOf(period) === "day") {
    const monday = dayAfter(mondayOf(dateOf(quarterOf(now))), period === "this-week" ? 0 : -7);
    return Array.from({ length: 7 }, (_, i) => dayAfter(monday, i));
  }
  const sorted = [...filled].sort();
  const starts: string[] = [];
  const last = sorted.at(-1) ?? "";
  for (let start = sorted[0]; start !== undefined && start <= last; start = dayAfter(start, 7)) starts.push(start);
  return starts;
}
