// The accounts' usage limits (ARCHITECTURE §3.9, docs/contracts/models-and-limits.md "Limits") as the UI, the backend and
// other readers know them: the method that answers them, the one that has them read now, the event
// that says they changed.
//
// A limit belongs to an account, not to an agent: agents signed in to one account share one entry.
// Shares are used shares as the provider gives them, unrounded; a window has any length and may
// bound one model only. What a reading is worth depends on the clock, so the reader asks
// `readingKnown` rather than finding it in the answer.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import type { AgentProvider } from "./roster.ts";

/** Answers `LimitsAnswer`: every account, whole, as last read. Never waits for a read. */
export const LIMITS_LIST_METHOD = "limits.list";

/** Has the limits read now and answers `LimitsAnswer` at once, `reading` on; joins a round already under way. */
export const LIMITS_REFRESH_METHOD = "limits.refresh";

/** Published by the backend, unqualified, whenever `limits.list` would answer differently; payload `LimitsChanged`. */
export const LIMITS_CHANGED_EVENT = "limits.changed";

/** A reading older than this says nothing about now: its numbers are unknown, never zero. */
export const READING_KNOWN_MS = 30 * 60_000;

/** What a window bounds when it is not the whole account: one model, or one surface of the provider's product. */
export type LimitScope = { kind: "model" | "surface"; name: string };

/** One limit of an account over one span of time. */
export type LimitWindow = {
  /** Unique within its account; the same limit keeps it from read to read. */
  id: string;
  /** The window's length; `null` when the provider's answer does not tell. */
  seconds: number | null;
  /** `null`: it bounds everything the account runs. */
  scope: LimitScope | null;
  /** The share used, 0 to 100, unrounded. */
  usedPercent: number;
  /** ISO 8601; `null` while the window has not started, or when the provider does not say. */
  resetsAt: string | null;
};

/** Paid usage past the plan's limits: switched off, available with the share of its own cap used, or used up. */
export type ExtraUsage = { state: "off" | "available" | "spent"; usedPercent: number | null };

export type LimitAccount = {
  /** Opaque; the same account keeps it across restarts. */
  id: string;
  provider: AgentProvider;
  /** What the app calls it: the name the user gave it, else the provider's while it is the provider's only account, else its e-mail. */
  name: string;
  email: string | null;
  /** The provider's word for the subscription ("max", "team"); `null` when it gives none. */
  plan: string | null;
  /** Roster ids of the agents signed in to it, in the roster's order. */
  agents: string[];
  /** The latest try: not made yet, read, or failed (`windows` then hold the reading before it). */
  state: "pending" | "ok" | "unreadable";
  /** When `windows` were read (ISO 8601); `null` before the first reading. */
  readAt: string | null;
  /** Shortest first, the ones that bound the whole account before the scoped ones; empty before the first reading. */
  windows: LimitWindow[];
  /** `null`: the provider says nothing of it. */
  extraUsage: ExtraUsage | null;
};

/** How an agent whose provider is read stands. */
export type LimitAgent = {
  /** Roster id. */
  agent: string;
  /** `account`: signed in to `account`; `unknown`: it could not be asked. */
  state: "account" | "signed-out" | "no-subscription" | "unknown";
  /** The id among `accounts` when `state` is `account`, else `null`. */
  account: string | null;
};

export type LimitsAnswer = {
  /** Names one backend run; revisions count within it. */
  epoch: string;
  revision: number;
  /** A round of reads is under way. */
  reading: boolean;
  /** When the last round ended (ISO 8601); `null` before the first one has. */
  checkedAt: string | null;
  /** Why no Claude Code agent could be asked at all, one sentence; `null` when they could. */
  problem: string | null;
  accounts: LimitAccount[];
  agents: LimitAgent[];
};

/** `limits.changed` payload: a caller behind this revision asks `limits.list` again. */
export type LimitsChanged = { epoch: string; revision: number };

/** True while the account's `windows` still tell what is used now. */
export function readingKnown(account: Pick<LimitAccount, "readAt">, now: Date): boolean {
  return account.readAt !== null && now.getTime() - Date.parse(account.readAt) <= READING_KNOWN_MS;
}

// ── Checks for values that crossed the broker ──────────────────────────────

type Shape = Record<string, unknown>;

const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const isStringOrNull = (v: unknown): v is string | null => v === null || typeof v === "string";
const isNumberOrNull = (v: unknown): v is number | null => v === null || typeof v === "number";
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const isRevision = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

function isWindow(v: unknown): v is LimitWindow {
  if (!isObject(v)) return false;
  const { scope } = v;
  const scoped = scope === null || (isObject(scope) && (scope.kind === "model" || scope.kind === "surface") && isText(scope.name));
  return isText(v.id) && isNumberOrNull(v.seconds) && scoped && typeof v.usedPercent === "number" && isStringOrNull(v.resetsAt);
}

function isAccount(v: unknown): v is LimitAccount {
  return (
    isObject(v) &&
    isText(v.id) &&
    (v.provider === "claude" || v.provider === "codex") &&
    isText(v.name) &&
    isStringOrNull(v.email) &&
    isStringOrNull(v.plan) &&
    Array.isArray(v.agents) &&
    v.agents.every(isText) &&
    (v.state === "pending" || v.state === "ok" || v.state === "unreadable") &&
    isStringOrNull(v.readAt) &&
    Array.isArray(v.windows) &&
    v.windows.every(isWindow)
  );
}

function isAgent(v: unknown): v is LimitAgent {
  return isObject(v) && isText(v.agent) && ["account", "signed-out", "no-subscription", "unknown"].includes(v.state as string) && isStringOrNull(v.account);
}

/** True for a well-formed `limits.list` answer. */
export function isLimitsAnswer(value: unknown): value is LimitsAnswer {
  return (
    isObject(value) &&
    typeof value.epoch === "string" &&
    isRevision(value.revision) &&
    typeof value.reading === "boolean" &&
    isStringOrNull(value.checkedAt) &&
    isStringOrNull(value.problem) &&
    Array.isArray(value.accounts) &&
    value.accounts.every(isAccount) &&
    Array.isArray(value.agents) &&
    value.agents.every(isAgent)
  );
}

/** True for a well-formed `limits.changed` payload. */
export function isLimitsChanged(value: unknown): value is LimitsChanged {
  return isObject(value) && typeof value.epoch === "string" && isRevision(value.revision);
}
