// How the map's page says things: kinds, links as they are read from either end, shares and counts.

import type { GraphMapSettings, MapHidden, MapKind, MapSpot } from "../../../shared/graph-map.ts";
import { countText, typeText } from "../parts/format.ts";

const KINDS: Record<string, readonly [one: string, many: string]> = {
  project: ["Project", "Projects"],
  app: ["App", "Apps"],
  tool: ["Tool", "Tools"],
  concept: ["Concept", "Concepts"],
  org: ["Organization", "Organizations"],
  persona: ["Person", "People"],
  other: ["Other", "Others"],
};
export const kindText = (kind: string): string => KINDS[kind]?.[0] ?? typeText(kind);
export const kindsText = (kind: string): string => KINDS[kind]?.[1] ?? `${typeText(kind)}s`;

const RELS: Record<string, readonly [there: string, back: string]> = {
  about: ["about", "about it"],
  involves: ["involves", "involves it"],
  extracted_from: ["from session", "from it"],
  supersedes: ["replaces", "replaced by"],
  contradicts: ["contradicts", "contradicted by"],
  supports: ["supports", "supported by"],
  part_of: ["part of", "part of it"],
  uses: ["uses", "used by"],
};
/** `out`: read from the end where the link begins. */
export function relText(rel: string, out = true): string {
  const word = rel.replaceAll("_", " ");
  const [there, back] = RELS[rel] ?? [word, `${word} (from there)`];
  return out ? there : back;
}

/** "half", "38%". */
export const shareText = (share: number): string => (share > 0.47 && share < 0.53 ? "half" : `${Math.round(share * 100)}%`);

/** Single nodes that are hidden, with what was just picked. `userId`: the user's own node. */
export const hiddenNow = (hidden: readonly MapHidden[], settings: GraphMapSettings, userId: string | null): MapHidden[] =>
  hidden.filter(({ id }) => (id === userId ? !settings.user : settings.hidden.includes(id)));
/** How many are hidden: single ones, and all of a kind. */
export function hiddenCount(hidden: readonly MapHidden[], kinds: readonly MapKind[], settings: GraphMapSettings): number {
  const isWhole = (kind: string | null): boolean => kind !== null && settings.hiddenKinds.includes(kind);
  return hidden.filter(({ kind }) => !isWhole(kind)).length + kinds.reduce((sum, { kind, count }) => sum + (isWhole(kind) ? count : 0), 0);
}

/** Why a node is not on the map; `null`: it is there. */
export function absentText({ hiddenBy, orphan, place }: MapSpot, kind: string | null, orphansShown: boolean): string | null {
  if (hiddenBy === "kind" && kind !== null) return `Hidden from the map with all ${kindsText(kind).toLowerCase()}`;
  if (hiddenBy !== null) return "Hidden from the map";
  if (orphan && !orphansShown) return "Linked to nothing, and orphans are not shown";
  return place === null && !orphan ? "Nothing is linked to it, so it has no place on the map" : null;
}

/** Under a found one: "Hidden", its area, or how many pieces it has. */
export const foundText = (kind: string | null, count: number, spot: MapSpot | null, area: string | null): string => (spot !== null && spot.hiddenBy !== null ? "Hidden" : kind === null ? (area ?? "") : countText(count, "piece"));
