// One map, whole: the graph in numbers, what is hidden, every place, the dots of all levels, and what is counted of each area. It never changes.

import { createHash } from "node:crypto";

import { MAP_GIANT, MAP_NEW_DAYS, type GraphMapSettings, type MapHiddenBy } from "../../../../shared/graph-map.ts";
import type { PieceTeller } from "../page.ts";
import type { Graph, GraphNode } from "../shape.ts";
import { NONE } from "./belongs.ts";
import { levelsOf, type Level } from "./levels.ts";
import { isPiece, kindOf, neighborsOf, type Numbered } from "./numbered.ts";
import { LAYOUT_VERSION, placeAll, type KeptMap, type Places } from "./places.ts";
import type { Steps } from "./slices.ts";

const A_STEP = 500;
const DAY_MS = 86_400_000;

export type Hiding = Pick<GraphMapSettings, "hidden" | "hiddenKinds" | "user">;

/** Of an area, in the order of `Places.areas`. Hidden pieces are in none of the counts. */
export interface AreaCounts {
  linked: number;
  standing: number;
  newest: string | null;
  fresh: number;
}

export interface DrawnMap {
  mark: string;
  graph: Graph;
  numbered: Numbered;
  hiddenBy: (node: number) => MapHiddenBy;
  places: Places;
  levels: readonly Level[];
  counts: readonly AreaCounts[];
  /** The pieces on the map, neither hidden nor orphans. */
  pieces: readonly number[];
  /** Of each piece, by number. */
  days: readonly (string | null)[];
}

export function hiddenIn(graph: Numbered, { hidden, hiddenKinds, user }: Hiding): (node: number) => MapHiddenBy {
  const nodes = new Set(hidden.flatMap((id) => graph.numberOf.get(id) ?? []));
  const kinds = new Set(hiddenKinds);
  return (node) => {
    if (nodes.has(node)) return "node";
    if (node === graph.user) return user ? null : "user";
    const kind = kindOf(graph, node);
    return kind !== null && kinds.has(kind) ? "kind" : null;
  };
}

/** What the places depend on beside the graph: the things that are hidden. Hidden pieces only leave their dots out. */
export function hidingKey(graph: Numbered, { hidden, hiddenKinds }: Hiding): string {
  const kinds = [...new Set(hiddenKinds)].sort();
  const things = hidden.filter((id) => {
    const node = graph.numberOf.get(id);
    return node !== undefined && node !== graph.user && !isPiece(graph, node) && !kinds.includes(kindOf(graph, node) ?? "");
  });
  return JSON.stringify([kinds, [...new Set(things)].sort()]);
}

export const nodeOf = ({ graph, numbered }: Pick<DrawnMap, "graph" | "numbered">, node: number): GraphNode | null => graph.nodes.get(numbered.ids[node] ?? "") ?? null;

/** Where a node is; `null`: it is hidden, or has no place. */
export function placeOf({ numbered, places, hiddenBy }: Pick<DrawnMap, "numbered" | "places" | "hiddenBy">, node: number): { x: number; y: number } | null {
  if (hiddenBy(node) !== null) return null;
  if (node === numbered.user) return places.user;
  const [x, y] = [places.x[node] ?? NaN, places.y[node] ?? NaN];
  return Number.isNaN(x) ? null : { x, y };
}
export const isGiant = (graph: Numbered, node: number): boolean => !isPiece(graph, node) && (graph.count[node] ?? 0) >= MAP_GIANT;

/** The first day whose pieces are new. */
const newFrom = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) - (MAP_NEW_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);

function countAreas(graph: Numbered, places: Places, pieces: readonly number[], days: readonly (string | null)[], isFresh: (piece: number) => boolean): AreaCounts[] {
  const counts = places.areas.map(() => ({ linked: 0, standing: 0, newest: null as string | null, fresh: 0 }));
  const indexOf = new Map(places.areas.map(({ node }, at) => [node, at]));
  for (const piece of pieces) {
    const own = places.area[piece] ?? NONE;
    const its = new Set([own]);
    for (const other of neighborsOf(graph, piece)) {
      const area = indexOf.get(other);
      if (area !== undefined) its.add(area);
    }
    for (const area of its) if (counts[area] !== undefined) counts[area].linked += 1;
    const count = counts[own];
    if (count === undefined) continue;
    count.standing += 1;
    count.fresh += Number(isFresh(piece));
    const day = days[piece] ?? null;
    if (day !== null && (count.newest === null || day > count.newest)) count.newest = day;
  }
  return counts.map((count) => ({ ...count, fresh: count.standing === 0 ? 0 : count.fresh / count.standing }));
}

export interface Drawing {
  graph: Graph;
  numbered: Numbered;
  hiding: Hiding;
  kept: KeptMap | null;
  teller: PieceTeller;
  folder: string;
  /** Today, `YYYY-MM-DD`. */
  day: string;
}

export function* drawMap({ graph, numbered, hiding, kept, teller, folder, day }: Drawing): Steps<DrawnMap> {
  const hiddenBy = hiddenIn(numbered, hiding);
  const places = yield* placeAll(numbered, (node) => node !== numbered.user && hiddenBy(node) !== null, kept);
  yield;
  const days: (string | null)[] = new Array<string | null>(numbered.size).fill(null);
  for (const [at, piece] of numbered.pieces.entries()) {
    if (at % A_STEP === 0) yield;
    const node = graph.nodes.get(numbered.ids[piece] ?? "");
    if (node?.class === "signal") days[piece] = teller.day(node);
  }
  const from = newFrom(day);
  const isFresh = (piece: number): boolean => (days[piece] ?? "") >= from;
  const pieces = [...numbered.pieces].filter((piece) => numbered.orphan[piece] === 0 && hiddenBy(piece) === null);
  const levels = yield* levelsOf(pieces, { ...places, isFresh });
  const counts = countAreas(numbered, places, pieces, days, isFresh);
  yield;
  const hash = createHash("sha1").update([LAYOUT_VERSION, folder, numbered.hash, day, JSON.stringify([[...hiding.hidden].sort(), [...hiding.hiddenKinds].sort(), hiding.user])].join("\n"));
  hash.update(new Uint8Array(places.x.buffer)).update(new Uint8Array(places.y.buffer));
  return { mark: hash.digest("hex").slice(0, 20), graph, numbered, hiddenBy, places, levels, counts, pieces, days };
}
