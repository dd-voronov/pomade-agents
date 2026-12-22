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

// A limit's pace against its reset clock: how much of the window has passed, and when the spending so
// far would use it up. Pure and worked out from a window and a clock, never kept: a projection is
// only honest at the moment it is read. What cannot be worked out is said, never guessed.

import type { LimitWindow } from "./limits.ts";

/** A window less than this share elapsed projects from too little: its confidence is early. */
const EARLY_ELAPSED_PERCENT = 10;

export type WindowSignals =
  | {
      kind: "measured";
      elapsedPercent: number;
      /** When the window's average spending uses it up, ms since the epoch; `null` with nothing used. */
      exhaustedAtMs: number | null;
      confidence: "early" | "established";
    }
  /** No reset clock and nothing used: fully available, not started. */
  | { kind: "untriggered" }
  /** The share may be known, but no pace can be worked out. */
  | { kind: "unmeasurable" };

/** The pace of `window` at `nowMs`, from its reset time and its length alone. */
export function windowSignals(window: Pick<LimitWindow, "usedPercent" | "resetsAt" | "seconds">, nowMs: number): WindowSignals {
  const { usedPercent: used, resetsAt, seconds } = window;
  if (resetsAt === null) return used <= 0 ? { kind: "untriggered" } : { kind: "unmeasurable" };
  if (seconds === null || seconds <= 0) return { kind: "unmeasurable" };
  const remainingSeconds = (Date.parse(resetsAt) - nowMs) / 1000;
  // A reset that has passed says nothing of the window that runs now.
  if (!(remainingSeconds > 0)) return { kind: "unmeasurable" };
  const elapsedSeconds = Math.max(0, seconds - remainingSeconds);
  if (elapsedSeconds === 0 && used > 0) return { kind: "unmeasurable" };
  const elapsedPercent = (100 * elapsedSeconds) / seconds;
  return {
    kind: "measured",
    elapsedPercent,
    exhaustedAtMs: used > 0 ? nowMs + (Math.max(0, 100 - used) / (used / elapsedSeconds)) * 1000 : null,
    confidence: elapsedPercent < EARLY_ELAPSED_PERCENT ? "early" : "established",
  };
}

/** When `window` runs out ahead of its reset at the pace so far; `null` when it lasts, is used up
 *  already, or too little of it has passed to tell. */
export function runsOutAt(window: Pick<LimitWindow, "usedPercent" | "resetsAt" | "seconds">, nowMs: number): Date | null {
  const signals = windowSignals(window, nowMs);
  if (window.usedPercent >= 100 || window.resetsAt === null || signals.kind !== "measured" || signals.confidence === "early") return null;
  const { exhaustedAtMs } = signals;
  return exhaustedAtMs !== null && exhaustedAtMs < Date.parse(window.resetsAt) ? new Date(exhaustedAtMs) : null;
}
