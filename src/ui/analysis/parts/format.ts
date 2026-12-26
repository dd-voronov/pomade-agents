// How the screens of the analysis and Numbers write tokens, money, times and counts. A moment that was ("today, 09:05") is `inlineStamp` of
// `../../sessions/table-model.ts`, as in the Sessions table.

import type { TokenTotals } from "../../../shared/sessions.ts";
import { formatMoney } from "../../sessions/table-model.ts";

const WHOLE = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** "1,234". */
export const numberText = (n: number): string => WHOLE.format(n);

/** "1 piece", "1,234 pieces"; `many` where an s does not do it. */
export const countText = (n: number, one: string, many = `${one}s`): string => `${numberText(n)} ${n === 1 ? one : many}`;

const TIMES = ["", "once", "twice", "three times"];
/** "once", "three times", "5 times". */
export const timesText = (n: number): string => TIMES[n] ?? countText(n, "time");

export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
/** A type as the backend names it: `not-accurate` as "Not accurate". */
export const typeText = (type: string): string => capital(type.replace(/[-_]+/g, " "));

/** Tokens spent that were not read from the cache: what the user and the agent added to the conversation. */
export const newTokens = ({ input, output, cacheWrite }: TokenTotals): number => input + output + cacheWrite;
export const anyTokens = (tokens: TokenTotals): boolean => newTokens(tokens) + tokens.cacheRead > 0;

/** "820", "159K", "2.3M", "140M", "1.2B". */
export function tokensText(n: number): string {
  if (n >= 999_500_000) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 99_950_000) return `${Math.round(n / 1e6)}M`;
  if (n >= 999_500) return `${(n / 1e6).toFixed(1)}M`;
  return n >= 1000 ? `${Math.round(n / 1000)}K` : String(Math.round(n));
}

/** Tokens spent, as every place shows them. Kept apart, as a sum would hide the new ones: the cache gives the whole conversation again on each turn,
 *  at a small part of the price. */
export interface TokenPair {
  /** The new ones: "1.2M". */
  main: string;
  /** Those read from the cache, "884M"; `null`: none. */
  cached: string | null;
  /** What the two are, in words. */
  title: string;
}

export function tokenPair(tokens: TokenTotals): TokenPair {
  const main = tokensText(newTokens(tokens));
  const cached = tokens.cacheRead > 0 ? tokensText(tokens.cacheRead) : null;
  const added = `${main} new: what you and the agent added to the conversation`;
  return { main, cached, title: cached === null ? added : `${added}\n${cached} cached: the same text read again on each turn, at a small part of the price` };
}

/** "1.2M (884M) tokens", where there is only text. */
export function spentText(tokens: TokenTotals): string {
  const { main, cached } = tokenPair(tokens);
  return `${main}${cached === null ? "" : ` (${cached})`} ${newTokens(tokens) + tokens.cacheRead === 1 ? "token" : "tokens"}`;
}

/** "~$4.82", from a hundred on without cents: "~$1,234". */
export const costText = (usd: number): string => (usd >= 99.995 ? `~$${numberText(usd)}` : formatMoney(usd));

/** How long something took: "under 1m", "42m", "1h 05m", from a hundred hours on "104h". */
export function durationText(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "under 1m";
  if (minutes < 60) return `${minutes}m`;
  if (minutes >= 6000) return `${numberText(minutes / 60)}h`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A day (`2026-12-24`) is the one the user's calendar has, a time the day it falls on here. `null`: neither. */
function parsed(iso: string | null): Date | null {
  if (iso === null) return null;
  const at = new Date(/^\d{4}-\d\d-\d\d$/.test(iso) ? `${iso}T00:00:00` : iso);
  return Number.isNaN(at.getTime()) ? null : at;
}
const monthDay = (at: Date, now: Date): string => `${MONTHS[at.getMonth()] ?? ""} ${at.getDate()}${at.getFullYear() === now.getFullYear() ? "" : `, ${at.getFullYear()}`}`;

/** The day of a date or a time: "Dec 24", "Dec 24, 2025"; "no date" for `null`. */
export function dayText(iso: string | null, now: Date): string {
  const at = parsed(iso);
  return at === null ? "no date" : monthDay(at, now);
}

/** "03:00". */
export const clockOf = (at: Date): string => `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;

/** Days from `now` to `at` by the calendar: 1 is tomorrow. */
const daysAhead = (at: Date, now: Date): number => Math.round((Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);

/** A day that comes: "today", "tomorrow", "Fri", from a week on "Fri, Jan 1, 2027". */
export function dayInWeek(at: Date, now: Date): string {
  const ahead = daysAhead(at, now);
  if (ahead === 0) return "today";
  if (ahead === 1) return "tomorrow";
  const week = WEEK[at.getDay()] ?? "";
  return ahead < 7 ? week : `${week}, ${monthDay(at, now)}`;
}

/** A moment that comes, inside a sentence: "tonight at 03:00", "today at 18:00", "on Mon at 03:00"; `null` for `null`. */
export function comingText(iso: string | null, now: Date): string | null {
  const at = parsed(iso);
  if (at === null) return null;
  const ahead = daysAhead(at, now);
  const day = ahead === 1 && at.getHours() < 6 ? "tonight" : ahead <= 1 ? dayInWeek(at, now) : `on ${dayInWeek(at, now)}`;
  return `${day} at ${clockOf(at)}`;
}

const WEEK_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Friday". */
export const weekdayText = (at: Date): string => WEEK_LONG[at.getDay()] ?? "";
