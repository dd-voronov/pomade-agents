// The colors of the projects in the chart: a project keeps the one it has, whatever is shown and whichever cost most this time, so they are
// remembered on this device. There are fewer colors than there may be projects: those without one are told together as "Other projects".

import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import type { NumbersWeek } from "../../../shared/numbers.ts";

/** `--series-1` … `--series-6`; the seventh is the sessions' of no project. */
const PROJECT_SLOTS = 6;
export const WORKSPACE_SLOT = 7;
/** Gray: every project without a color of its own. */
export const OTHER_SLOT = 8;

/** Project ids and their slots. */
export type Slots = Readonly<Record<string, number>>;

/** The weeks every period shows: what costs most in them does not depend on the period. */
const LATELY = 12;

/** The projects of the weeks, the most expensive of the last twelve first. */
export function rankedProjects(weeks: readonly NumbersWeek[]): string[] {
  const sums = new Map<string, { lately: number; ever: number }>();
  weeks.forEach(({ parts }, i) => {
    for (const { key, costUsd } of parts) {
      if (key === WORKSPACE_PROJECT_ID) continue;
      const sum = sums.get(key) ?? { lately: 0, ever: 0 };
      sums.set(key, { lately: sum.lately + (i >= weeks.length - LATELY ? (costUsd ?? 0) : 0), ever: sum.ever + (costUsd ?? 0) });
    }
  });
  return [...sums].sort(([a, x], [b, y]) => y.lately - x.lately || y.ever - x.ever || (a < b ? -1 : 1)).map(([id]) => id);
}

/** The slots after `ranked` was seen: what has one keeps it; the first of `ranked` without one take the free ones, and when none is free that
 *  of a project no longer among the first. */
export function slotsFor(kept: Slots, ranked: readonly string[]): Slots {
  const slots = new Map(Object.entries(kept));
  const rank = (id: string): number => (ranked.includes(id) ? ranked.indexOf(id) : Infinity);
  for (const id of ranked.slice(0, PROJECT_SLOTS)) {
    if (slots.has(id)) continue;
    const taken = new Set(slots.values());
    const free = Array.from({ length: PROJECT_SLOTS }, (_, i) => i + 1).find((slot) => !taken.has(slot));
    if (free !== undefined) {
      slots.set(id, free);
      continue;
    }
    const [last] = [...slots].filter(([one]) => rank(one) >= PROJECT_SLOTS).sort(([a], [b]) => (rank(a) === rank(b) ? 0 : rank(b) - rank(a)));
    if (last === undefined) break;
    slots.delete(last[0]);
    slots.set(id, last[1]);
  }
  return Object.fromEntries(slots);
}

const STORAGE_KEY = "pomade-agents.numbers.colors";

const isSlots = (v: unknown): v is Slots => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const all: unknown[] = Object.values(v);
  return new Set(all).size === all.length && all.every((slot) => typeof slot === "number" && Number.isInteger(slot) && slot >= 1 && slot <= PROJECT_SLOTS);
};

/** What is remembered; nothing when it cannot be read. */
export function readSlots(): Slots {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return isSlots(kept) ? kept : {};
  } catch {
    return {};
  }
}

export function keepSlots(slots: Slots): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(slots));
  } catch {
    // The colors hold for this page then.
  }
}
