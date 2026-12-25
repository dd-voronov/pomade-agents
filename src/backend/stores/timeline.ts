// When a session spent its tokens: usage kept per quarter of an hour, counted from the UTC epoch.
//
// A transcript records instants, and a calendar day is a day somewhere: the zone comes with the
// question, not with the transcript. Every time zone in use is a whole number of quarters from
// UTC, before and after a daylight-saving change, so a quarter lies in one local day everywhere,
// and the days of any zone are sums of whole quarters. The parse index therefore holds no zone,
// and a Mac that moves to another one needs nothing parsed again.
//
// A quarter is there when the session wrote any record in it, with no usage when it spent nothing:
// the quarters are also when the session was active. What its sub-agents spent is merged into them
// (`mergeTimelines`), which adds the quarters they spent in.

import type { SessionUsage, Spent } from "../../shared/usage-by-day.ts";
import type { PriceTier } from "./prices.ts";
import { addUsage, costOf, knownCostOf, mergeUsage, totalsOf, type Tokens, type Usage } from "./usage.ts";

export const QUARTER_MS = 15 * 60_000;

/** The key of usage no time is known for: a record without one, before any record with one. */
export const UNDATED = "undated";

/** Quarter number (`floor(ms / 15 min)`), or `undated`, → what was spent then. The numbers are
 *  array indexes to JavaScript, so the keys always come in order of time, `undated` last. */
export type Timeline = Record<string, Usage>;

/** Dollars no turn accounts for, by the same keys. */
export type Dollars = Record<string, number>;

/** What a session and its sub-agents spent and when: their turns, and the money beyond them (`recorded.ts`). */
export interface Spending {
  turns: Timeline;
  beyond: Dollars;
}

export const quarterOf = (ms: number): number => Math.floor(ms / QUARTER_MS);

/** The session wrote a record at `ms`. */
export function noteActive(timeline: Timeline, ms: number): void {
  timeline[String(quarterOf(ms))] ??= {};
}

/** The key of the quarter `ms` falls in; `null`: no time is known. */
export const keyAt = (ms: number | null): string => (ms === null ? UNDATED : String(quarterOf(ms)));

/** Count one turn's tokens at the quarter `key` (`keyAt`). */
export function spend(timeline: Timeline, key: string, model: string, tier: PriceTier, tokens: Tokens): void {
  addUsage((timeline[key] ??= {}), model, tier, tokens);
}

/** Several timelines as one, none of them changed. */
export function mergeTimelines(timelines: Iterable<Timeline>): Timeline {
  const merged: Timeline = {};
  for (const timeline of timelines) for (const [quarter, usage] of Object.entries(timeline)) mergeUsage((merged[quarter] ??= {}), usage);
  return merged;
}

/** Everything the session spent, whenever it was. */
export function wholeUsage(timeline: Timeline): Usage {
  const whole: Usage = {};
  for (const usage of Object.values(timeline)) mergeUsage(whole, usage);
  return whole;
}

/** Estimated dollars spent from `from` (ms) on, the quarter it falls in included: the turns whose
 *  model has a price, and the money beyond turns. `null` when there are turns, none has a price and there is no such money. */
export function costSince({ turns, beyond }: Spending, from: number): number | null {
  const first = quarterOf(from);
  const since = (quarter: string): boolean => quarter !== UNDATED && Number(quarter) >= first;
  const usage: Usage = {};
  for (const [quarter, spent] of Object.entries(turns)) if (since(quarter)) mergeUsage(usage, spent);
  const known = knownCostOf(usage);
  let more = 0;
  for (const [quarter, usd] of Object.entries(beyond)) if (since(quarter)) more += usd;
  return known === null && more === 0 ? null : (known ?? 0) + more;
}

/** What was spent from `from` to `to` (ms), the quarters both fall in included. */
export function spentBetween({ turns, beyond }: Spending, from: number, to: number): Spent {
  const within = (quarter: string): boolean => quarter !== UNDATED && Number(quarter) >= quarterOf(from) && Number(quarter) <= quarterOf(to);
  const usage: Usage = {};
  for (const [quarter, spent] of Object.entries(turns)) if (within(quarter)) mergeUsage(usage, spent);
  return spentOf(usage, Object.entries(beyond).reduce((sum, [quarter, usd]) => (within(quarter) ? sum + usd : sum), 0));
}

/** The dates of `dateOf` on which anything was spent, from `from` (ms) on, the quarter it falls in
 *  included: turns of any model, priced or not, and money beyond turns. A date can come twice. */
export function* daysSpentSince({ turns, beyond }: Spending, from: number, dateOf: Calendar): Iterable<string> {
  const first = quarterOf(from);
  const since = (quarter: string): boolean => quarter !== UNDATED && Number(quarter) >= first;
  for (const [quarter, usage] of Object.entries(turns)) if (since(quarter) && Object.values(totalsOf(usage)).some((n) => n > 0)) yield dateOf(Number(quarter));
  for (const [quarter, usd] of Object.entries(beyond)) if (since(quarter) && usd > 0) yield dateOf(Number(quarter));
}

/** All of `dollars`, whenever it was. */
export const sumOf = (dollars: Dollars): number => Object.values(dollars).reduce((sum, usd) => sum + usd, 0);

/** Tokens and estimated dollars of `usage`, `more` dollars with them; no dollars when a turn has no price. */
export function spentOf(usage: Usage, more = 0): Spent {
  const cost = costOf(usage);
  return { tokens: totalsOf(usage), costUsd: cost === null ? null : cost + more };
}

/** A zone's calendar: the date (`YYYY-MM-DD`) a quarter lies in. */
export type Calendar = (quarter: number) => string;

/** The calendar of an IANA time zone; throws a `RangeError` for a zone there is none of. Naming a date
 *  is slow and sessions share their quarters, so each is named once: one calendar serves a whole answer. */
export function calendarIn(timeZone: string): Calendar {
  const format = new Intl.DateTimeFormat("en-US", { timeZone, calendar: "gregory", numberingSystem: "latn", year: "numeric", month: "2-digit", day: "2-digit" });
  const dates = new Map<number, string>();
  return (quarter) => {
    let date = dates.get(quarter);
    if (date === undefined) {
      const parts = Object.fromEntries(format.formatToParts(quarter * QUARTER_MS).map(({ type, value }) => [type, value]));
      date = `${parts.year}-${parts.month}-${parts.day}`;
      dates.set(quarter, date);
    }
    return date;
  };
}

/** What the session spent on each day it was active. */
export function usageByDay({ turns, beyond }: Spending, dateOf: Calendar): Omit<SessionUsage, "id"> {
  type Day = { usage: Usage; more: number };
  const days = new Map<string, Day>();
  let undated: Day | null = null;
  for (const quarter of new Set([...Object.keys(turns), ...Object.keys(beyond)])) {
    const date = quarter === UNDATED ? null : dateOf(Number(quarter));
    const day: Day = (date === null ? undated : days.get(date)) ?? { usage: {}, more: 0 };
    mergeUsage(day.usage, turns[quarter] ?? {});
    day.more += beyond[quarter] ?? 0;
    if (date === null) undated = day;
    else days.set(date, day);
  }
  return {
    total: spentOf(wholeUsage(turns), sumOf(beyond)),
    days: [...days].map(([date, { usage, more }]) => ({ date, ...spentOf(usage, more) })).sort((a, b) => (a.date < b.date ? -1 : 1)),
    undated: undated === null ? null : spentOf(undated.usage, undated.more),
  };
}

/** True for a key of a `Timeline`. */
export const isTimelineKey = (key: string): boolean => key === UNDATED || /^-?\d+$/.test(key);
