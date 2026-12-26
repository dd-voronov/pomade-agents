// What the page keeps while the user reads a session and comes back: list or map, what the list is set to, and the walk from neighbor to neighbor.

import { useCallback, useEffect, useState } from "react";

import { usePageShown } from "../../core/page.ts";
import { graphKeysOf, graphRoute } from "../../core/routes.ts";
import { NO_FILTERS, type GraphView, type Look } from "./graph-model.ts";
import { joined, sameKeys } from "./search-keys.ts";

/** The nodes that were walked through on the way to `at`, the last one last. */
interface Walk {
  at: string | null;
  before: readonly string[];
}

const PLAIN: Look = { ...NO_FILTERS, group: null };
const kept: { view: GraphView; look: Look; walk: Walk } = { view: "list", look: PLAIN, walk: { at: null, before: [] } };

/** The next visit starts with what its route says, and nothing else. */
export function forgetLook(): void {
  kept.look = PLAIN;
}

/** What the list is set to at `route`: a link with other keys than `look` has brings a list of its own; a route without keys leaves all as it was. */
export function lookAt(route: string, look: Look): Look {
  const keys = joined([], graphKeysOf(route));
  return keys.length === 0 || sameKeys(keys, look.keys) ? look : { ...PLAIN, keys };
}

/** The keys of the search are in the route too, beside the open node, while the list shows. */
export function useLook(route: string, selected: string | null, navigate: (route: string) => void): [Look, (next: Partial<Look>) => void] {
  const [look, setLook] = useState(() => lookAt(route, kept.look));
  const [at, setAt] = useState(route);
  if (at !== route) {
    setAt(route);
    setLook(lookAt(route, look));
  }
  // Of two visits on the tab's way back, the one that shows is the last one.
  const isShown = usePageShown();
  useEffect(() => {
    if (isShown) kept.look = look;
  }, [isShown, look]);
  const change = (next: Partial<Look>): void => {
    setLook({ ...look, ...next });
    if (next.keys !== undefined && !sameKeys(next.keys, look.keys)) navigate(graphRoute(selected, next.keys));
  };
  return [look, change];
}

/** `named`: the route names a node or keys. They are of the list, so the page shows that. */
export function useView(named: boolean): [GraphView, (view: GraphView) => void] {
  const [view, setView] = useState(kept.view);
  const change = useCallback((next: GraphView) => {
    kept.view = next;
    setView(next);
  }, []);
  useEffect(() => {
    if (named) change("list");
  }, [named, change]);
  return [named ? "list" : view, change];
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
