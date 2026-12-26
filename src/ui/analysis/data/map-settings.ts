// What the map's settings are after a change, before the backend has said so.

import type { GraphMapSettings, SetGraphMapParams } from "../../../shared/graph-map.ts";

const without = (all: readonly string[], out: readonly string[] = []): string[] => all.filter((one) => !out.includes(one));
const withAll = (all: readonly string[], more: readonly string[] = []): string[] => [...without(all, more), ...more];

/** `userId`: the user's own node, which is shown or hidden by a switch of its own though `hide` and `show` may name it. */
export function settingsAfter(now: GraphMapSettings, { look, hide, show, hideKinds, showKinds, user, orphans }: SetGraphMapParams, userId: string | null): GraphMapSettings {
  const named = (ids: readonly string[] | undefined): boolean => userId !== null && (ids?.includes(userId) ?? false);
  return {
    ...now,
    look: look ?? now.look,
    hidden: without(withAll(without(now.hidden, show), hide), userId === null ? [] : [userId]),
    hiddenKinds: withAll(without(now.hiddenKinds, showKinds), hideKinds),
    user: user ?? (named(show) ? true : named(hide) ? false : now.user),
    orphans: orphans ?? now.orphans,
  };
}

/** Whether two of them hide the same, so that a map of the one is a map of the other. */
export const hideTheSame = (a: GraphMapSettings, b: GraphMapSettings): boolean => a.user === b.user && isSameSet(a.hidden, b.hidden) && isSameSet(a.hiddenKinds, b.hiddenKinds);
const isSameSet = (a: readonly string[], b: readonly string[]): boolean => new Set([...a, ...b]).size === new Set(a).size && new Set(a).size === new Set(b).size;
