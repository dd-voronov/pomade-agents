// What the sessions cost and took, by period (docs/CONTRACTS.md "Numbers"): dollars and tokens, the time the agents worked, what the user
// wrote, and how many sessions were active.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import type { SessionKind } from "./session-kinds.ts";
import { isTokenTotals, type TokenTotals } from "./sessions.ts";
import type { Spent } from "./usage-by-day.ts";

/** Answers `NumbersAnswer` for `NumbersParams`. */
export const SESSIONS_NUMBERS_METHOD = "sessions.numbers";

/** Weeks begin on Monday; `30-days` are today and the 29 days before it. */
export type NumbersPeriod = "this-week" | "last-week" | "30-days" | "all";

export const NUMBERS_PERIODS: readonly NumbersPeriod[] = ["this-week", "last-week", "30-days", "all"];

export const isNumbersPeriod = (v: unknown): v is NumbersPeriod => (NUMBERS_PERIODS as readonly unknown[]).includes(v);

export type NumbersParams = {
  period: NumbersPeriod;
  /** The IANA time zone whose days and weeks they are (`Europe/Madrid`): the user's. */
  timeZone: string;
  /** Only the sessions of this project, by its stable id; `"__workspace__"`: those of none. Absent: every session. */
  project?: string;
};

/** Dollars and tokens, what has no price told apart. */
export type Cost = {
  tokens: TokenTotals;
  /** Estimated, without the tokens no price is known for; `null`: there are only such. */
  costUsd: number | null;
  /** How many of `tokens`, of every sort, ran on a model without a price: with any, the true cost is above `costUsd`. */
  unpricedTokens: number;
};

/** The numbers of some sessions within some time, each session's sub-agents in them. */
export type Numbers = Cost & {
  /** How long the sessions' agents worked: in each session, the time in which its agent or any of its sub-agents did. */
  workMs: number;
  /** The part of `workMs` in which only sub-agents worked, the session's own agent having ended its turn. */
  subAgentsMs: number;
  /** What the user wrote: messages, and words typed, in answers to dialogs too. */
  messages: number;
  words: number;
  /** Sessions in which anything of the above happened. */
  sessions: number;
  /** How many of them have only their cost here: their work and words are not counted (`NumbersAnswer.uncounted` says why). */
  uncounted: number;
};

/** What stands out in a session: of the whole session, not only of the period. */
export type StandsOut =
  /** Its sub-agents cost most of it. `count`: how many there were; `null`: not counted yet. */
  | { what: "sub-agents"; share: number; costUsd: number; count: number | null }
  /** One of the most expensive models cost most of it. */
  | { what: "model"; model: string; share: number; costUsd: number }
  /** Tests ran for long beside the time the agents worked, its sub-agents' tests too; those that ran at once count once. */
  | { what: "tests"; ms: number; workMs: number }
  /** Its own agent mostly waited for tools, tests and sub-agents not among them. */
  | { what: "tools"; ms: number; workMs: number }
  /** Its context was made shorter many times. */
  | { what: "compactions"; count: number }
  /** The user wrote many more messages in it than usual. `usual`: in the middle one of the user's sessions of the last weeks. */
  | { what: "messages"; count: number; usual: number };

/** Its `Numbers` are of the period; `sessions` is 1. */
export type ExpensiveSession = Numbers & {
  id: string;
  /** All it ever spent, as in its summary. */
  whole: Spent;
  /** The most telling first; without its facts (`uncounted`) only what its cost tells. */
  standsOut: StandsOut[];
};

/** From `from` on and before `to`, ISO 8601; `null`: from the first session on. */
export type NumbersSpan = { from: string | null; to: string };

export type NumbersAnswer = {
  /** The sessions' `epoch` and `revision` the numbers are of (`sessions.changed`). */
  epoch: string;
  revision: number;
  /** True while the first walk of the stores is still running: sessions are missing. */
  indexing: boolean;
  period: NumbersSpan;
  total: Numbers;
  /** The same length of time before: of a week or 30 days so far, up to the same time of its last day. `null` for `all`. */
  before: (NumbersSpan & { total: Numbers }) | null;
  /** What the transcripts give no time for: in `total` for `all`, else nowhere. `null`: nothing. */
  undated: Numbers | null;
  /** By what the weeks are split: by project, or by kind when `project` was asked for. */
  split: "project" | "kind";
  /** The last twelve calendar weeks, this one included, earliest first; for `all` every week since the first in which something happened. Empty
   *  ones too. Each has all of its week, also what is outside the period, so they do not add up to `total`. */
  weeks: NumbersWeek[];
  /** By project, the most expensive first; `"__workspace__"`: sessions of none. A session in a folder several projects share is in the
   *  first one's alone, so that they add up to `total`. Empty when `project` was asked for. */
  projects: (Numbers & { project: string })[];
  /** The ten that cost most in the period. */
  expensive: ExpensiveSession[];
  /** The part of `total` in sessions that are Done–skip/Failed: what the sums of the Sessions table leave out. */
  leftOut: { sessions: number; costUsd: number | null };
  /** The most expensive first; a session counts in each model it ran on. `model: null`: what Claude Code's own total has above the turns, which names no model. */
  models: (Cost & { model: string | null; sessions: number })[];
  /** By the agent's roster id, the most expensive first. */
  agents: (Numbers & { agent: string })[];
  /** The tools of the sessions and their sub-agents, the longest first; `ms` holds waits for a permission or an answer. */
  tools: ToolNumbers[];
  /** Why sessions active in the period have only their cost, or lag behind. */
  uncounted: {
    /** Their turn comes: ask again. */
    waiting: number;
    /** Their copy cannot be read. */
    failed: number;
    /** The app keeps no copy of them (kind Test). */
    withoutCopy: number;
    /** They are counted, but went on since their last copy, which is made every hour. */
    behind: number;
  };
};

/** How much of a week is in the period; of this week, as far as it has gone. */
export type WeekInPeriod = "whole" | "part" | "none";

export type NumbersWeek = {
  /** Its Monday, `YYYY-MM-DD`. */
  monday: string;
  inPeriod: WeekInPeriod;
  /** `key`: a project's id (`"__workspace__"`: none) or a `SessionKind`, as `split` says; the most expensive first; `[]`: nothing happened. */
  parts: (Numbers & { key: string | SessionKind })[];
};

export type ToolNumbers = { name: string; calls: number; failed: number; ms: number };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const areNumbers = (v: Record<string, unknown>, keys: readonly string[]): boolean => keys.every((key) => typeof v[key] === "number");
const isCost = (v: unknown): v is Record<string, unknown> => isObject(v) && isTokenTotals(v.tokens) && (v.costUsd === null || typeof v.costUsd === "number") && typeof v.unpricedTokens === "number";
const isNumbers = (v: unknown): v is Record<string, unknown> => isCost(v) && areNumbers(v, ["workMs", "subAgentsMs", "messages", "words", "sessions", "uncounted"]);
const all = (v: unknown, is: (one: unknown) => boolean): boolean => Array.isArray(v) && v.every(is);

/** True for a well-formed `sessions.numbers` answer. */
export function isNumbersAnswer(v: unknown): v is NumbersAnswer {
  return (
    isObject(v) &&
    typeof v.epoch === "string" &&
    typeof v.revision === "number" &&
    typeof v.indexing === "boolean" &&
    isObject(v.period) &&
    isNumbers(v.total) &&
    (v.before === null || (isObject(v.before) && isNumbers(v.before.total))) &&
    (v.undated === null || isNumbers(v.undated)) &&
    (v.split === "project" || v.split === "kind") &&
    all(v.weeks, (week) => isObject(week) && typeof week.monday === "string" && typeof week.inPeriod === "string" && all(week.parts, (part) => isNumbers(part) && typeof part.key === "string")) &&
    all(v.projects, (row) => isNumbers(row) && typeof row.project === "string") &&
    all(v.expensive, (row) => isNumbers(row) && typeof row.id === "string" && isObject(row.whole) && all(row.standsOut, (one) => isObject(one) && typeof one.what === "string")) &&
    isObject(v.leftOut) &&
    typeof v.leftOut.sessions === "number" &&
    (v.leftOut.costUsd === null || typeof v.leftOut.costUsd === "number") &&
    all(v.models, (row) => isCost(row) && typeof row.sessions === "number" && (row.model === null || typeof row.model === "string")) &&
    all(v.agents, (row) => isNumbers(row) && typeof row.agent === "string") &&
    all(v.tools, (row) => isObject(row) && typeof row.name === "string" && areNumbers(row, ["calls", "failed", "ms"])) &&
    isObject(v.uncounted) &&
    areNumbers(v.uncounted, ["waiting", "failed", "withoutCopy", "behind"])
  );
}
