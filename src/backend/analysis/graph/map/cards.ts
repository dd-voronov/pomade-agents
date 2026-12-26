// What the map's cards say: of a thing, of General, of a piece, of a link, and of what two areas share (docs/contracts/knowledge-graph.md "The map of the graph").

import type { MapCard, MapDated, MapLinkCard, MapLinked, MapPart, MapPieceCard, MapRef, MapThingCard, MapTieCard } from "../../../../shared/graph-map.ts";
import type { PieceTeller } from "../page.ts";
import { EXTRACTED, SIGNAL_ID_RE, bothHold, type EntityNode, type SignalNode } from "../shape.ts";
import { NONE } from "./belongs.ts";
import { nodeOf, type DrawnMap } from "./drawn.ts";
import { isPiece, kindOf, neighborsOf } from "./numbered.ts";
import { nameOf, spotOf } from "./parts.ts";

const NEWEST = 4;
const SHARED_NEWEST = 5;
const LINKS_MOST = 20;

type Whole<T, K extends string> = T extends MapPart<infer P> ? (P extends Record<K, infer V> ? V : never) : never;

function refOf(map: DrawnMap, teller: PieceTeller, node: number): MapRef {
  const its = nodeOf(map, node);
  return { node, id: map.numbered.ids[node] ?? "", name: nameOf(map, teller, node), kind: kindOf(map.numbered, node), type: its?.class === "signal" ? its.signal_type : null };
}

/** The newest of these pieces, those without a day last; of the same day the one that came later first. */
function newestOf(map: DrawnMap, pieces: Iterable<number>, many: number): MapDated[] {
  const newer = (a: number, b: number): boolean => {
    const [one, other] = [map.days[a] ?? "", map.days[b] ?? ""];
    return one === other ? a > b : one > other;
  };
  const best: number[] = [];
  for (const piece of pieces) {
    const last = best[many - 1];
    if (last !== undefined && !newer(piece, last)) continue;
    const at = best.findIndex((other) => newer(piece, other));
    best.splice(at < 0 ? best.length : at, 0, piece);
    best.length = Math.min(best.length, many);
  }
  return best.flatMap((piece): MapDated[] => {
    const its = nodeOf(map, piece);
    return its?.class === "signal" ? [{ node: piece, id: its.id, type: its.signal_type, text: its.value, status: its.status, date: map.days[piece] ?? null }] : [];
  });
}

/** The links of a node to what `takes` says, each link once. */
function linkedOf(map: DrawnMap, teller: PieceTeller, node: number, takes: (other: number, rel: string) => boolean): MapLinked[] {
  const { numbered } = map;
  const found: MapLinked[] = [];
  for (let k = numbered.start[node] ?? 0; k < (numbered.start[node + 1] ?? 0); k += 1) {
    const [other, link] = [numbered.other[k] ?? 0, numbered.link[k] ?? 0];
    const rel = numbered.rels[numbered.rel[link] ?? 0] ?? "";
    if (other !== node && takes(other, rel)) found.push({ ...refOf(map, teller, other), rel, out: numbered.from[link] === node, link, count: isPiece(numbered, other) ? 1 : (numbered.count[other] ?? 0) });
  }
  return found.sort((a, b) => Number(b.kind === null) - Number(a.kind === null) || a.count - b.count || a.node - b.node);
}

function thingCard(map: DrawnMap, teller: PieceTeller, node: number, its: EntityNode): MapThingCard {
  const { numbered, places, counts } = map;
  const at = places.areas.findIndex((area) => area.node === node);
  const pieces = new Set([...neighborsOf(numbered, node)].filter((other) => isPiece(numbered, other)));
  if (at >= 0) for (const piece of map.pieces) if (places.area[piece] === at) pieces.add(piece);
  const links = linkedOf(map, teller, node, (other) => !isPiece(numbered, other));
  return {
    card: "thing",
    ...refOf(map, teller, node),
    spot: spotOf(map, node),
    note: its.note ?? null,
    isArea: at >= 0,
    linked: counts[at]?.linked ?? numbered.count[node] ?? 0,
    standing: counts[at]?.standing ?? 0,
    share: (numbered.count[node] ?? 0) / Math.max(1, numbered.pieces.length),
    newest: newestOf(map, pieces, NEWEST),
    links: links.slice(0, LINKS_MOST),
    moreLinks: Math.max(0, links.length - LINKS_MOST),
  };
}

const pieceCard = (map: DrawnMap, teller: PieceTeller, node: number, its: SignalNode): MapPieceCard => ({
  card: "piece",
  ...refOf(map, teller, node),
  spot: spotOf(map, node),
  piece: teller.row(its),
  links: linkedOf(map, teller, node, (_, rel) => rel !== EXTRACTED),
});

export function nodeCard(map: DrawnMap, teller: PieceTeller, node: number): Whole<MapCard, "card"> {
  const its = nodeOf(map, node);
  if (its === null) return null;
  return its.class === "signal" ? pieceCard(map, teller, node, its) : thingCard(map, teller, node, its);
}
export function areaCard(map: DrawnMap, teller: PieceTeller, area: number): Whole<MapCard, "card"> {
  const its = map.places.areas[area];
  if (its === undefined) return null;
  if (its.node !== NONE) return nodeCard(map, teller, its.node);
  return { card: "general", area, standing: map.counts[area]?.standing ?? 0, newest: newestOf(map, map.pieces.filter((piece) => map.places.area[piece] === area), NEWEST) };
}

export function linkCard(map: DrawnMap, teller: PieceTeller, link: number): Whole<MapLinkCard, "link"> {
  const { graph, numbered } = map;
  const edge = graph.edges[link];
  if (edge === undefined) return null;
  const evidence = typeof edge.evidence === "string" ? edge.evidence : null;
  const from = graph.nodes.get(edge.from);
  const teller_ = from?.class === "signal" ? from : graph.nodes.get(evidence ?? "");
  const row = teller_?.class === "signal" ? teller.row(teller_) : null;
  const told = from?.class === "signal" || row === null ? null : numbered.numberOf.get(row.id);
  return {
    rel: edge.rel,
    from: refOf(map, teller, numbered.from[link] ?? 0),
    to: refOf(map, teller, numbered.to[link] ?? 0),
    session: row?.session ?? null,
    date: row?.date?.slice(0, 10) ?? null,
    told: told === null || told === undefined ? null : refOf(map, teller, told),
    // Evidence is the id of a piece, or a text that says why.
    why: evidence === null || SIGNAL_ID_RE.test(evidence) ? null : evidence,
    bothHold: bothHold(edge),
  };
}

export function tieCard(map: DrawnMap, teller: PieceTeller, a: number | "user", b: number): Whole<MapTieCard, "tie"> {
  const { numbered, places } = map;
  const nodeAt = (area: number | "user"): number => (area === "user" ? numbered.user : (places.areas[area]?.node ?? NONE));
  const [one, other] = [nodeAt(a), nodeAt(b)];
  if (one === other || one === NONE) return null;
  const linked = new Set(neighborsOf(numbered, one));
  // The user's ties go to where the pieces stand, General too; those of two areas to what the pieces are linked to.
  const both = a === "user" ? map.pieces.filter((piece) => linked.has(piece) && places.area[piece] === b) : map.pieces.filter((piece) => linked.has(piece) && neighborsOf(numbered, piece).includes(other));
  if (both.length === 0) return null;
  const general: MapRef = { node: NONE, id: "", name: "General", kind: null, type: null };
  return { a: refOf(map, teller, one), b: other === NONE ? general : refOf(map, teller, other), count: both.length, newest: newestOf(map, both, SHARED_NEWEST) };
}
