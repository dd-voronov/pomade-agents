// Codex's limits as LimitWindows: from `codex app-server`'s `account/rateLimits/read`, and from the
// `rate_limits` a session's transcript recorded. The account's own limit has up to two windows of any
// length (`primary`, `secondary`); others, by `limitId`, bound one model and stand beside it as such.

import type { LimitScope, LimitWindow } from "../../shared/limits.ts";
import type { CodexLimits } from "../stores/session-state.ts";
import { windowOrder } from "./claude-usage.ts";

/** The id of the account's own limit. */
const OWN_LIMIT = "codex";
/** How far the reset of a window that has not started may be from the read time plus its length. */
const NOT_STARTED_MS = 5 * 60_000;

type Shape = Record<string, unknown>;
const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const numberOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const textOrNull = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/** What a transcript recorded, read. */
export interface CodexReading {
  readAt: string;
  plan: string | null;
  windows: LimitWindow[];
}

interface RawWindow {
  used: unknown;
  minutes: unknown;
  /** Seconds since the epoch. */
  resets: unknown;
}

/** One window as it was at `atMs`; `null` when it has no share. */
function windowOf(id: string, scope: LimitScope | null, { used, minutes, resets }: RawWindow, atMs: number): LimitWindow | null {
  const share = numberOrNull(used);
  if (share === null) return null;
  const length = numberOrNull(minutes);
  const seconds = length !== null && length > 0 ? length * 60 : null;
  const reset = numberOrNull(resets);
  // An unused window has no fixed reset: Codex gives the read time plus the whole length, which moves with every read.
  const notStarted = share <= 0 && seconds !== null && reset !== null && (reset - seconds) * 1000 >= atMs - NOT_STARTED_MS;
  return {
    id,
    seconds,
    scope,
    usedPercent: Math.min(100, Math.max(0, share)),
    resetsAt: reset === null || notStarted || Number.isNaN(new Date(reset * 1000).getTime()) ? null : new Date(reset * 1000).toISOString(),
  };
}

/** The windows of one limit; `null` when one of them cannot be read: the rest would look complete. */
function windowsOf(limit: Shape, prefix: string, scope: LimitScope | null, raw: (window: Shape) => RawWindow, atMs: number): LimitWindow[] | null {
  const windows: LimitWindow[] = [];
  for (const id of ["primary", "secondary"]) {
    const given = limit[id] ?? null;
    if (given === null) continue;
    const window = isObject(given) ? windowOf(`${prefix}${id}`, scope, raw(given), atMs) : null;
    if (window === null) return null;
    windows.push(window);
  }
  return windows;
}

const answered = (w: Shape): RawWindow => ({ used: w.usedPercent, minutes: w.windowDurationMins, resets: w.resetsAt });
const recorded = (w: Shape): RawWindow => ({ used: w.used_percent, minutes: w.window_minutes, resets: w.resets_at });

/** The answer to `account/rateLimits/read`, read at `at`: `none` when the account has no window, `null` when this build cannot
 *  read its own limit. Another limit that cannot be read is left out. */
export function parseCodexLimits(result: unknown, at: Date): LimitWindow[] | "none" | null {
  if (!isObject(result)) return null;
  const byId = isObject(result.rateLimitsByLimitId) ? result.rateLimitsByLimitId : {};
  const own = isObject(byId[OWN_LIMIT]) ? byId[OWN_LIMIT] : result.rateLimits;
  if (!isObject(own)) return null;
  const windows = windowsOf(own, "", null, answered, at.getTime());
  if (windows === null) return null;
  if (windows.length === 0) return "none";
  const ownId = textOrNull(own.limitId) ?? OWN_LIMIT;
  for (const [id, limit] of Object.entries(byId)) {
    if (id === OWN_LIMIT || id === ownId || !isObject(limit)) continue;
    windows.push(...(windowsOf(limit, `${id}:`, { kind: "model", name: textOrNull(limit.limitName) ?? id }, answered, at.getTime()) ?? []));
  }
  return windows.sort(windowOrder);
}

/** What a transcript recorded; `null` when it cannot be read. */
export function readRecorded(limits: CodexLimits): CodexReading | null {
  const at = new Date(limits.at);
  const windows = windowsOf({ primary: limits.primary, secondary: limits.secondary }, "", null, recorded, at.getTime());
  return windows === null || windows.length === 0 ? null : { readAt: at.toISOString(), plan: limits.plan, windows: windows.sort(windowOrder) };
}
