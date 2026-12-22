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

const QUARTER_MS = 15 * 60_000;

/** The key of usage no time is known for: a record without one, before any record with one. */
const UNDATED = "undated";

/** Quarter number (`floor(ms / 15 min)`), or `undated`, → what was spent then. The numbers are
 *  array indexes to JavaScript, so the keys always come in order of time, `undated` last. */
export type Timeline = Record<string, Usage>;

const quarterOf = (ms: number): number => Math.floor(ms / QUARTER_MS);

/** The session wrote a record at `ms`. */
export function noteActive(timeline: Timeline, ms: number): void {
  timeline[String(quarterOf(ms))] ??= {};
}

/** Count one turn's tokens at `ms`; `null`: no time is known for them. */
export function spend(timeline: Timeline, ms: number | null, model: string, tier: PriceTier, tokens: Tokens): void {
  addUsage((timeline[ms === null ? UNDATED : String(quarterOf(ms))] ??= {}), model, tier, tokens);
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

/** Estimated dollars of the turns from `from` (ms) on, the quarter it falls in included: those whose
 *  model has a price. `null` when there are turns and none has one. */
export function costSince(timeline: Timeline, from: number): number | null {
  const first = quarterOf(from);
  const usage: Usage = {};
  for (const [quarter, spent] of Object.entries(timeline)) if (quarter !== UNDATED && Number(quarter) >= first) mergeUsage(usage, spent);
  return knownCostOf(usage);
}

const spentOf = (usage: Usage): Spent => ({ tokens: totalsOf(usage), costUsd: costOf(usage) });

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
export function usageByDay(timeline: Timeline, dateOf: Calendar): Omit<SessionUsage, "id"> {
  const days = new Map<string, Usage>();
  for (const [quarter, spent] of Object.entries(timeline)) {
    if (quarter === UNDATED) continue;
    const date = dateOf(Number(quarter));
    const day = days.get(date) ?? {};
    mergeUsage(day, spent);
    days.set(date, day);
  }
  const undated = timeline[UNDATED];
  return {
    total: spentOf(wholeUsage(timeline)),
    days: [...days].map(([date, usage]) => ({ date, ...spentOf(usage) })).sort((a, b) => (a.date < b.date ? -1 : 1)),
    undated: undated === undefined ? null : spentOf(undated),
  };
}

/** True for a key of a `Timeline`. */
export const isTimelineKey = (key: string): boolean => key === UNDATED || /^-?\d+$/.test(key);
