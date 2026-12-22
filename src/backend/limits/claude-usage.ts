/*! Ported from Infinitary, src/core/quota/providers/claude.ts (commit 205dcebba).
 *
 * MIT License
 *
 * Copyright (c) 2026 Infinitary Labs, Inc.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

// Claude's usage report as Claude Code gives it (`usage_report.rate_limits` of `/usage`): the
// account's windows and its extra usage. `limits` is the vendor's own list and carries every window
// the account has, the ones that bound one model included, so a new limit shows without a change
// here. A share is a percentage, 0 to 100, never a fraction.

import type { ExtraUsage, LimitScope, LimitWindow } from "../../shared/limits.ts";

const SESSION_SECONDS = 5 * 60 * 60;
const WEEK_SECONDS = 7 * 24 * 60 * 60;

export interface ClaudeUsage {
  windows: LimitWindow[];
  extraUsage: ExtraUsage | null;
}

type Shape = Record<string, unknown>;

const asRecord = (v: unknown): Shape | undefined => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Shape) : undefined);
const asNumber = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const asString = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);
const clampPercent = (n: number): number => Math.min(100, Math.max(0, n));

const slugify = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const timeOf = (value: unknown): string | null => {
  const text = asString(value);
  const ms = text === undefined ? NaN : Date.parse(text);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
};

/** What the entry bounds; `undefined` when it names something this build cannot read. */
function scopeOf(raw: unknown): LimitScope | null | undefined {
  const scope = asRecord(raw);
  if (scope === undefined) return raw === null || raw === undefined ? null : undefined;
  const model = asRecord(scope.model);
  const modelName = asString(model?.display_name) ?? asString(model?.id);
  if (modelName !== undefined) return { kind: "model", name: modelName };
  const surface = asString(scope.surface) ?? asString(asRecord(scope.surface)?.display_name);
  if (surface !== undefined) return { kind: "surface", name: surface };
  return Object.values(scope).every((v) => v === null) ? null : undefined;
}

/** One entry of `limits`; `undefined` when it lacks what a window needs. */
function windowOf(raw: unknown): LimitWindow | undefined {
  const entry = asRecord(raw);
  const kind = asString(entry?.kind) ?? asString(entry?.group);
  const usedPercent = asNumber(entry?.percent);
  const scope = scopeOf(entry?.scope);
  if (entry === undefined || kind === undefined || usedPercent === undefined || scope === undefined) return undefined;
  const group = asString(entry.group);
  return {
    id: scope === null ? kind : `${kind}:${slugify(scope.name)}`,
    seconds: group === "session" ? SESSION_SECONDS : group === "weekly" ? WEEK_SECONDS : null,
    scope,
    usedPercent: clampPercent(usedPercent),
    resetsAt: timeOf(entry.resets_at),
  };
}

function extraUsageOf(raw: unknown): ExtraUsage | null {
  const extra = asRecord(raw);
  if (extra?.is_enabled === false) return { state: "off", usedPercent: null };
  if (extra?.is_enabled !== true) return null;
  if (extra.spend_limit_reached === true) return { state: "spent", usedPercent: 100 };
  const used = asNumber(extra.utilization);
  if (used === undefined) return { state: "available", usedPercent: null };
  return { state: used >= 100 ? "spent" : "available", usedPercent: clampPercent(used) };
}

/** Shortest first, a window of unknown length last; the whole account's before the scoped ones. */
export const windowOrder = (a: LimitWindow, b: LimitWindow): number =>
  Number(a.scope !== null) - Number(b.scope !== null) || (a.seconds ?? Infinity) - (b.seconds ?? Infinity) || a.id.localeCompare(b.id);

/** The report's windows and extra usage; `null` when it is not one this build can read: no list of
 *  limits, or none among them that bounds the whole account. */
export function parseClaudeUsage(rateLimits: unknown): ClaudeUsage | null {
  const root = asRecord(rateLimits);
  if (root === undefined || !Array.isArray(root.limits)) return null;
  const windows: LimitWindow[] = [];
  for (const raw of root.limits) {
    const window = windowOf(raw);
    // An entry for the whole account that cannot be read would leave the rest looking complete.
    if (window === undefined && scopeOf(asRecord(raw)?.scope) === null && ["session", "weekly"].includes(asString(asRecord(raw)?.group) ?? "")) return null;
    if (window !== undefined && !windows.some((w) => w.id === window.id)) windows.push(window);
  }
  if (!windows.some((w) => w.scope === null)) return null;
  // `Infinity - Infinity` is NaN, which `||` takes for equal.
  windows.sort(windowOrder);
  return { windows, extraUsage: extraUsageOf(root.extra_usage) };
}
