// What sessions, their sub-agents included, spent on each calendar day (docs/CONTRACTS.md "Usage by day").
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import type { TokenTotals } from "./sessions.ts";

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
