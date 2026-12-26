// What the map keeps while the user is on another page: where it was looked at and what was chosen. That a hint is not to come again it keeps for good.

import type { Spot } from "./drawing/spot.ts";

/** `id`: the chosen node. */
export const kept: { spot: Spot | null; id: string | null } = { spot: null, id: null };

const STORAGE_KEY = "pomade-agents.map.too-large-is-fine";
/** Ids of nodes that are too large and that the user wants to see all the same. */
export function keptLarge(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}
export function keepLarge(id: string): string[] {
  const ids = [...new Set([...keptLarge(), id])];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // It holds until the page is left.
  }
  return ids;
}
