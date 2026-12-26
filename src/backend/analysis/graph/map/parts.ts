// The parts of a map a page asks for (docs/contracts/knowledge-graph.md "The map of the graph"): all but the cards.

import {
  LINK,
  LINK_WIDTH,
  MAP_FINEST,
  NEIGHBOR,
  NEIGHBOR_WIDTH,
  mapTileSide,
  rowsText,
  type GraphMap,
  type MapArea,
  type MapHidden,
  type MapKind,
  type MapSpot,
  type MapThing,
  type MapTie,
} from "../../../../shared/graph-map.ts";
import type { PieceTeller } from "../page.ts";
import { SESSION_TYPE } from "../shape.ts";
import { isEverywhere } from "./areas.ts";
import { NONE } from "./belongs.ts";
import { isGiant, nodeOf, placeOf, type DrawnMap } from "./drawn.ts";
import { dotsOf } from "./levels.ts";
import { canBeArea, isPiece, isSession, kindOf, neighborsOf } from "./numbered.ts";
import { boundsOf, shared } from "./places.ts";

const TIES_MOST = 260;
/** With fewer pieces nothing is too large. */
const HINT_FROM = 100;
const LINKS_MOST = 5000;
/** Farther than so many units a link to a thing is only begun. */
const FAR = 9;
const FIRST_MOST = 1600;
const SECOND_MOST = 500;
/** Fewer neighbors than this have their pieces' texts told with them. */
const TEXTS_BELOW = 40;
const NAME_MAX = 240;

/** A piece's name is the beginning of its text; a session's what the app calls it. */
export function nameOf(map: DrawnMap, teller: PieceTeller, node: number): string {
  const its = nodeOf(map, node);
  if (its === null) return "";
  if (its.class === "signal") return its.value.length > NAME_MAX ? `${its.value.slice(0, NAME_MAX).trimEnd()}…` : its.value;
  return its.entity_type === SESSION_TYPE ? teller.session(its.id).name : its.name;
}

function thingAt(map: DrawnMap, teller: PieceTeller, node: number, at: { x: number; y: number }): MapThing {
  return { node, id: map.numbered.ids[node] ?? "", name: nameOf(map, teller, node), kind: kindOf(map.numbered, node) ?? "", ...at, count: map.numbered.count[node] ?? 0 };
}

function areasOf(map: DrawnMap, teller: PieceTeller): MapArea[] {
  return map.places.areas.map(({ node, x, y, r }, at): MapArea => {
    const counts = map.counts[at] ?? { linked: 0, standing: 0, newest: null, fresh: 0 };
    return node === NONE
      ? { node: null, id: null, name: "General", kind: null, x, y, r, ...counts }
      : { node, id: map.numbered.ids[node] ?? "", name: nameOf(map, teller, node), kind: kindOf(map.numbered, node), x, y, r, ...counts };
  });
}

function tiesOf({ numbered, places, pieces }: DrawnMap): MapTie[] {
  const indexOf = new Map(places.areas.flatMap(({ node }, at) => (node === NONE ? [] : [[node, at] as const])));
  return [...shared(numbered, indexOf, pieces)]
    .map(([key, count]) => ({ a: Math.floor(key / indexOf.size), b: key % indexOf.size, count }))
    .sort((one, other) => other.count - one.count || one.a - other.a || one.b - other.b)
    .slice(0, TIES_MOST);
}

function userOf(map: DrawnMap, teller: PieceTeller): GraphMap["user"] {
  const { numbered, places } = map;
  if (numbered.user < 0) return null;
  const linked = new Set(neighborsOf(numbered, numbered.user));
  const counts = places.areas.map(() => 0);
  for (const piece of map.pieces) if (linked.has(piece)) counts[places.area[piece] ?? 0] = (counts[places.area[piece] ?? 0] ?? 0) + 1;
  return { ...thingAt(map, teller, numbered.user, places.user), ties: counts.flatMap((count, area) => (count === 0 ? [] : [{ area, count }])) };
}

function tooLargeOf({ numbered, hiddenBy, graph }: DrawnMap): GraphMap["tooLarge"] {
  if (numbered.pieces.length < HINT_FROM) return null;
  let largest = NONE;
  for (const node of numbered.count.keys()) {
    if (isEverywhere(numbered, node) && canBeArea(numbered, node) && hiddenBy(node) === null && (largest === NONE || (numbered.count[node] ?? 0) > (numbered.count[largest] ?? 0))) largest = node;
  }
  const its = nodeOf({ graph, numbered }, largest);
  return its?.class !== "entity" ? null : { id: its.id, name: its.name, kind: its.entity_type, share: (numbered.count[largest] ?? 0) / numbered.pieces.length };
}

function hiddenOf(map: DrawnMap, teller: PieceTeller, { hidden, user }: GraphMap["settings"]): MapHidden[] {
  const { numbered } = map;
  const tell = (node: number): MapHidden => ({ id: numbered.ids[node] ?? "", name: nameOf(map, teller, node), kind: kindOf(numbered, node), count: isPiece(numbered, node) ? 1 : (numbered.count[node] ?? 0) });
  const nodes = [...hidden].reverse().flatMap((id) => numbered.numberOf.get(id) ?? []);
  return [...(numbered.user >= 0 && !user ? [numbered.user] : []), ...nodes.filter((node) => user || node !== numbered.user)].map(tell);
}

function kindsOf({ numbered }: DrawnMap, { hiddenKinds }: GraphMap["settings"]): MapKind[] {
  const counts = new Map<string, number>();
  for (const node of numbered.kind.keys()) {
    const kind = kindOf(numbered, node);
    if (kind !== null && kind !== SESSION_TYPE && node !== numbered.user) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [...counts].map(([kind, count]) => ({ kind, count, hidden: hiddenKinds.includes(kind) })).sort((a, b) => b.count - a.count || (a.kind < b.kind ? -1 : 1));
}

function orphansOf({ numbered, hiddenBy, places }: DrawnMap): GraphMap["orphans"] {
  const nodes = [...numbered.orphan.keys()].filter((node) => numbered.orphan[node] === 1 && hiddenBy(node) === null);
  return { count: nodes.length, rows: rowsText(Float32Array.from(nodes.flatMap((node) => [node, places.x[node] ?? 0, places.y[node] ?? 0]))) };
}

export type Overview = Omit<GraphMap, "map" | "numbers" | "settings" | "folder" | "state" | "problem" | "signals" | "entities" | "links">;

export const overviewOf = (map: DrawnMap, teller: PieceTeller, settings: GraphMap["settings"]): Overview => ({
  kinds: [...map.numbered.kinds],
  rels: [...map.numbered.rels],
  areas: areasOf(map, teller),
  bounds: boundsOf(map.places.areas),
  ties: tiesOf(map),
  user: userOf(map, teller),
  orphans: orphansOf(map),
  tooLarge: tooLargeOf(map),
  hidden: hiddenOf(map, teller, settings),
  hiddenKinds: kindsOf(map, settings),
  pieces: map.pieces.length,
});

export function topicsOf(map: DrawnMap, teller: PieceTeller, areas: readonly number[]): MapThing[][] {
  const { numbered, places } = map;
  const per = new Map(areas.map((area) => [area, [] as MapThing[]]));
  for (const node of numbered.kind.keys()) {
    const its = per.get(places.area[node] ?? NONE);
    if (its === undefined || isPiece(numbered, node) || isSession(numbered, node) || places.areas[places.area[node] ?? NONE]?.node === node) continue;
    const place = placeOf(map, node);
    if (place !== null) its.push(thingAt(map, teller, node, place));
  }
  return areas.map((area) => (per.get(area) ?? []).sort((a, b) => b.count - a.count || a.node - b.node));
}

export interface Rectangle {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The pieces in the finest tiles that a rectangle touches. */
function* piecesIn({ levels, places }: DrawnMap, { x0, y0, x1, y1 }: Rectangle): Generator<number> {
  const finest = levels[MAP_FINEST];
  if (finest === undefined) return;
  const side = mapTileSide(MAP_FINEST);
  // Dots lean out of their area by less than the map is wide; beyond that there is nothing to look for.
  const around = boundsOf(places.areas);
  const [wide, high] = [around.x1 - around.x0, around.y1 - around.y0];
  const tile = (at: number): number => Math.floor(at / side);
  for (let x = tile(Math.max(x0, around.x0 - wide)); x <= tile(Math.min(x1, around.x1 + wide)); x += 1) {
    for (let y = tile(Math.max(y0, around.y0 - high)); y <= tile(Math.min(y1, around.y1 + high)); y += 1) for (const dot of dotsOf(finest, x, y)) yield finest.first[dot] ?? 0;
  }
}

export function linksIn(map: DrawnMap, teller: PieceTeller, rectangle: Rectangle): { links: string; more: boolean; sessions: MapThing[] } {
  const { numbered, places } = map;
  const seen = new Set<number>();
  const rows: number[] = [];
  let more = false;
  for (const piece of piecesIn(map, rectangle)) {
    if (seen.size >= LINKS_MOST) {
      more = true;
      break;
    }
    for (let k = numbered.start[piece] ?? 0; k < (numbered.start[piece + 1] ?? 0); k += 1) {
      const [other, link] = [numbered.other[k] ?? 0, numbered.link[k] ?? 0];
      if (seen.has(link) || seen.size >= LINKS_MOST || placeOf(map, other) === null) continue;
      seen.add(link);
      const [from, to] = [placeOf(map, numbered.from[link] ?? 0), placeOf(map, numbered.to[link] ?? 0)];
      if (from === null || to === null) continue;
      const row = new Array<number>(LINK_WIDTH).fill(0);
      row[LINK.fromX] = from.x;
      row[LINK.fromY] = from.y;
      row[LINK.toX] = to.x;
      row[LINK.toY] = to.y;
      row[LINK.rel] = numbered.rel[link] ?? 0;
      row[LINK.link] = link;
      row[LINK.far] = !isPiece(numbered, other) && Math.hypot(from.x - to.x, from.y - to.y) > FAR ? 1 : 0;
      row[LINK.area] = places.area[piece] ?? NONE;
      rows.push(...row);
    }
  }
  const { x0, y0, x1, y1 } = rectangle;
  const sessions: MapThing[] = [];
  for (const node of numbered.kind.keys()) {
    if (!isSession(numbered, node)) continue;
    const place = placeOf(map, node);
    if (place !== null && place.x >= x0 && place.x <= x1 && place.y >= y0 && place.y <= y1) sessions.push(thingAt(map, teller, node, place));
  }
  return { links: rowsText(Float32Array.from(rows)), more, sessions };
}

interface Neighbor {
  node: number;
  link: number;
}
/** What is linked to a node and has a place, each once. */
function neighborsPlaced(map: DrawnMap, node: number, seen: Set<number>): Neighbor[] {
  const { start, other, link } = map.numbered;
  const found: Neighbor[] = [];
  for (let k = start[node] ?? 0; k < (start[node + 1] ?? 0); k += 1) {
    const there = other[k] ?? 0;
    if (seen.has(there) || placeOf(map, there) === null) continue;
    seen.add(there);
    found.push({ node: there, link: link[k] ?? 0 });
  }
  return found;
}
/** Evenly taken, when there are more. */
const some = <T>(all: readonly T[], most: number): readonly T[] => (all.length <= most ? all : Array.from({ length: most }, (_, at) => all[Math.floor((at * all.length) / most)] as T));

function neighborRows(map: DrawnMap, all: readonly (Neighbor & { via: number | null })[]): string {
  const { numbered, places } = map;
  const rows = new Float32Array(all.length * NEIGHBOR_WIDTH);
  for (const [at, { node, link, via }] of all.entries()) {
    const place = placeOf(map, node);
    const between = placeOf(map, via ?? node);
    const set = (column: number, value: number | undefined): void => void (rows[at * NEIGHBOR_WIDTH + column] = value ?? 0);
    set(NEIGHBOR.x, place?.x);
    set(NEIGHBOR.y, place?.y);
    set(NEIGHBOR.node, node);
    set(NEIGHBOR.kind, numbered.kind[node]);
    set(NEIGHBOR.rel, numbered.rel[link]);
    set(NEIGHBOR.link, link);
    set(NEIGHBOR.area, places.area[node]);
    set(NEIGHBOR.count, isPiece(numbered, node) ? 1 : numbered.count[node]);
    set(NEIGHBOR.viaX, between?.x);
    set(NEIGHBOR.viaY, between?.y);
  }
  return rowsText(rows);
}

export function aroundOf(map: DrawnMap, teller: PieceTeller, node: number) {
  const { numbered, places } = map;
  const place = placeOf(map, node);
  if (place === null) return null;
  const seen = new Set([node]);
  const all = neighborsPlaced(map, node, seen);
  const first = some(all, FIRST_MOST);
  const giant = isGiant(numbered, node);
  const second: (Neighbor & { via: number })[] = [];
  if (!giant) {
    for (const { node: via } of first) {
      if (second.length >= SECOND_MOST) break;
      if (!isGiant(numbered, via)) second.push(...neighborsPlaced(map, via, seen).map((one) => ({ ...one, via })));
    }
  }
  const named = first.filter((one) => !isPiece(numbered, one.node) || all.length < TEXTS_BELOW);
  return {
    node,
    id: numbered.ids[node] ?? "",
    ...place,
    area: places.area[node] ?? NONE,
    giant,
    total: all.length,
    first: neighborRows(map, first.map((one) => ({ ...one, via: null }))),
    second: neighborRows(map, second.slice(0, SECOND_MOST)),
    names: Object.fromEntries(named.map((one) => [String(one.node), nameOf(map, teller, one.node)])),
  };
}

export const namesOf = (map: DrawnMap, teller: PieceTeller, nodes: readonly number[]) =>
  nodes.map((node) => {
    const id = map.numbered.ids[node];
    return id === undefined ? null : { id, name: nameOf(map, teller, node), kind: kindOf(map.numbered, node) };
  });

export const placesOf = (map: DrawnMap, nodes: readonly number[]): string =>
  rowsText(Float32Array.from(nodes.flatMap((node) => {
    const place = placeOf(map, node);
    return place === null ? [NaN, NaN] : [place.x, place.y];
  })));

export function spotOf(map: DrawnMap, node: number): MapSpot {
  const { numbered, places, hiddenBy } = map;
  const place = placeOf(map, node);
  const area = places.area[node] ?? NONE;
  return { node, place, area: place === null || area === NONE ? null : area, hiddenBy: hiddenBy(node), orphan: numbered.orphan[node] === 1 };
}
export const spotsOf = (map: DrawnMap, ids: readonly string[]): (MapSpot | null)[] =>
  ids.map((id) => {
    const node = map.numbered.numberOf.get(id);
    return node === undefined ? null : spotOf(map, node);
  });
