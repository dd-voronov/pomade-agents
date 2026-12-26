// What sessions, their sub-agents included, spent on each calendar day (docs/contracts/session-reads.md "Usage by day").
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import { isTokenTotals, type TokenTotals } from "./sessions.ts";

/** The named sessions' tokens and ~$ per day; answers `UsageByDayAnswer`. */
export const SESSIONS_USAGE_BY_DAY_METHOD = "sessions.usageByDay";

export type UsageByDayParams = {
  /** Session ids. */
  ids: string[];
  /** The IANA time zone whose calendar the days are of (`Europe/Madrid`): the user's. */
  timeZone: string;
};

export type Spent = {
  tokens: TokenTotals;
  /** Estimated cost in USD; `null` when any of these tokens ran on a model the price table lacks. */
  costUsd: number | null;
};

export type UsageDay = Spent & {
  /** The calendar day, `YYYY-MM-DD`. */
  date: string;
};

export type SessionUsage = {
  id: string;
  /** The whole session: the tokens and ~$ of its summary. */
  total: Spent;
  /** Every day the session was active or its sub-agents spent, earliest first; a day nothing was spent has zero tokens. */
  days: UsageDay[];
  /** What the transcripts give no time for, so no day holds it; `null`: nothing. */
  undated: Spent | null;
};

export type UsageByDayAnswer = {
  /** In the order asked; an id no transcript is known of is left out. */
  sessions: SessionUsage[];
};

/** On how many of `days` anything was spent: a day with records and no turn does not count. */
export function daysSpent(days: readonly UsageDay[]): number {
  return days.filter(({ tokens, costUsd }) => costUsd !== 0 || Object.values(tokens).some((n) => n > 0)).length;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isSpent = (v: unknown): v is Record<string, unknown> => isObject(v) && isTokenTotals(v.tokens) && (v.costUsd === null || typeof v.costUsd === "number");

/** True for a well-formed `sessions.usageByDay` answer. */
export function isUsageByDayAnswer(value: unknown): value is UsageByDayAnswer {
  return (
    isObject(value) &&
    Array.isArray(value.sessions) &&
    value.sessions.every(
      (s: unknown) =>
        isObject(s) &&
        typeof s.id === "string" &&
        isSpent(s.total) &&
        (s.undated === null || isSpent(s.undated)) &&
        Array.isArray(s.days) &&
        s.days.every((day: unknown) => isSpent(day) && typeof day.date === "string"),
    )
  );
}
