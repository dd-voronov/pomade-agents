// What the page keeps while the user reads a session and comes back: what the list is set to, and the walk from neighbor to neighbor.

import { useCallback, useState } from "react";

import { NO_FILTERS, type Look } from "./graph-model.ts";

/** The nodes that were walked through on the way to `at`, the last one last. */
interface Walk {
  at: string | null;
  before: readonly string[];
}

const kept: { look: Look; walk: Walk } = { look: { ...NO_FILTERS, group: null }, walk: { at: null, before: [] } };

export function useLook(): [Look, (next: Partial<Look>) => void] {
  const [look, setLook] = useState(kept.look);
  const change = useCallback((next: Partial<Look>) => {
    kept.look = { ...kept.look, ...next };
    setLook(kept.look);
  }, []);
  return [look, change];
}

/** The walk to `selected`. A node that was opened in any other way, from the list or another page, has none behind it. */
export const walkedBefore = (selected: string): readonly string[] => (kept.walk.at === selected ? kept.walk.before : []);
export function walkTo(from: string, to: string): void {
  kept.walk = { at: to, before: [...walkedBefore(from), from] };
}
/** The node before `selected`, to which the walk goes back; `null`: there is none. */
export function walkBack(selected: string): string | null {
  const before = walkedBefore(selected);
  const last = before.at(-1) ?? null;
  kept.walk = { at: last, before: before.slice(0, -1) };
  return last;
}
