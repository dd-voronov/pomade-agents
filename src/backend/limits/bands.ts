/*! Ported from Infinitary, src/shared/quotaSignals.ts (commit 205dcebba).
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

// How an account stands for one model, in four bands: it lasts through its resets, it would run out
// first, a tenth or less is left, or nobody knows. Windows that bound the whole account bound every
// model; one that names a model bounds that model alone, and one of another surface bounds none.
// What is not known is never taken for zero, nor for full.

import { runsOutAt, windowSignals } from "../../shared/limits-pace.ts";
import { readingKnown, type LimitAccount, type LimitWindow } from "../../shared/limits.ts";
import { BANDS, modelOf, type Band, type LevelModel } from "../../shared/model-choice.ts";

/** At or below this share left, an allowance ranks after every one above it. */
const NEAR_FLOOR_PERCENT = 10;

export type Allowance =
  /** Nothing runs until `backAt`; `null`: a spent limit does not say when it resets. */
  | { spent: true; backAt: string | null }
  /** `left`: the share left of the limit with the least left; `null` when it is not known. */
  | { spent: false; band: Band; left: number | null };

const UNKNOWN: Allowance = { spent: false, band: "unknown", left: null };

const bounds = (window: LimitWindow, model: LevelModel): boolean => window.scope === null || (window.scope.kind === "model" && modelOf(window.scope.name) === model);

/** What `account` has left for `model`. */
export function allowanceOf(account: Pick<LimitAccount, "state" | "readAt" | "windows">, model: LevelModel, now: Date): Allowance {
  if (account.state !== "ok" || !readingKnown(account, now)) return UNKNOWN;
  const nowMs = now.getTime();
  const windows = account.windows.filter((window) => bounds(window, model));
  // A window whose reset has passed since the reading runs anew: what it has used now is not known.
  const current = windows.filter(({ resetsAt }) => resetsAt === null || Date.parse(resetsAt) > nowMs);

  const spent = current.filter((window) => window.usedPercent >= 100);
  if (spent.length > 0) {
    // All of them must be back.
    const resets = spent.map((window) => window.resetsAt);
    return { spent: true, backAt: resets.includes(null) ? null : latest(resets as string[]) };
  }
  if (current.length === 0 || current.length < windows.length) return UNKNOWN;

  const left = 100 - Math.max(...current.map((window) => window.usedPercent));
  if (left <= NEAR_FLOOR_PERCENT) return { spent: false, band: "near-floor", left };
  if (current.some((window) => windowSignals(window, nowMs).kind === "unmeasurable")) return { spent: false, band: "unknown", left };
  // Too little of a window has passed to tell its pace: it counts as lasting, as it does on the screens.
  const runsOut = current.some((window) => runsOutAt(window, nowMs) !== null);
  return { spent: false, band: runsOut ? "conserve" : "room", left };
}

const byTime = (a: string, b: string): number => Date.parse(a) - Date.parse(b);
const latest = (times: readonly string[]): string | null => [...times].sort(byTime).at(-1) ?? null;
export const earliest = (times: readonly string[]): string | null => [...times].sort(byTime)[0] ?? null;

/** The better band first; within a band the one with the most left, an unknown share last. Equal ones
 *  compare 0, so the caller's order decides. */
export function compareAllowance(a: { band: Band; left: number | null }, b: { band: Band; left: number | null }): number {
  return BANDS.indexOf(a.band) - BANDS.indexOf(b.band) || (b.left ?? -1) - (a.left ?? -1);
}
