// Which things are areas, how large they are and where they stand.
//
// - **An area** is a thing with many pieces: 30, or 0.2% of all if that is more. Where that leaves fewer than a couple of dozen, because much is hidden or
//   the graph is small, fewer pieces do, down to 8.
// - **Places:** a spiral with the largest in the middle, then drawn together: areas that share pieces towards each other, all towards the middle, and pushed
//   apart where they would touch. So the middle is filled whatever is hidden.
// - **General** stands beside them all.

import { canBeArea, type Numbered } from "./numbered.ts";
import type { Steps } from "./slices.ts";

export const AREA_FROM = 30;
const AREA_SHARE = 0.002;
/** So many areas there are at least, as long as there are things of `AREA_LEAST` pieces. */
export const AREAS_WANTED = 24;
export const AREA_LEAST = 8;
/** More would only be a crowd of names. */
export const AREAS_MOST = 120;
/** What is linked to so many of the pieces is linked to anything: it draws nothing towards it, and the user is asked whether to hide it. */
export const EVERYWHERE = 1 / 3;

/** The room between two discs, by their radii and beside that. */
const ROOM = 1.27;
const GAP = 4;
/** A disc grows with its pieces until so much of its first radius; the room between two is enough for both to do so. */
export const GROWTH = 1.2;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** The map is wider than high, as a window is. */
const WIDE = 1.45;
const ROUNDS = 900;

export interface Disc {
  x: number;
  y: number;
  r: number;
}

/** The radius for so many pieces. */
export const radiusFor = (pieces: number): number => 4 + 0.92 * Math.sqrt(pieces);
export const isEverywhere = (graph: Numbered, node: number): boolean => (graph.count[node] ?? 0) >= graph.pieces.length * EVERYWHERE;

/** The things that are areas, those with the most pieces first, and from how many pieces a thing is one. */
export function chooseAreas(graph: Numbered, hidden: (node: number) => boolean): { nodes: number[]; from: number } {
  const count = (node: number): number => graph.count[node] ?? 0;
  const things: number[] = [];
  for (let node = 0; node < graph.size; node += 1) if (count(node) >= AREA_LEAST && canBeArea(graph, node) && !hidden(node)) things.push(node);
  things.sort((a, b) => count(b) - count(a) || a - b);
  const usual = Math.max(AREA_FROM, Math.round(graph.pieces.length * AREA_SHARE));
  const last = things[AREAS_WANTED - 1];
  const from = Math.min(usual, last === undefined ? AREA_LEAST : count(last));
  return { nodes: things.filter((node) => count(node) >= from).slice(0, AREAS_MOST), from };
}

const roomBetween = (a: Pick<Disc, "r">, b: Pick<Disc, "r">): number => (a.r + b.r) * ROOM + GAP;

/** Pushes two that stand too close apart, the smaller one farther. */
function part(a: Disc, b: Disc): boolean {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const distance = Math.hypot(dx, dy) + 0.001;
  const lacks = roomBetween(a, b) - distance;
  if (lacks <= 0.01) return false;
  const push = (lacks / distance) * 0.6;
  const mine = b.r / (a.r + b.r);
  a.x -= dx * push * mine;
  a.y -= dy * push * mine;
  b.x += dx * push * (1 - mine);
  b.y += dy * push * (1 - mine);
  return true;
}
function partAll(discs: readonly Disc[]): boolean {
  let moved = false;
  for (const [i, a] of discs.entries()) for (let j = i + 1; j < discs.length; j += 1) moved = part(a, discs[j] as Disc) || moved;
  return moved;
}

/** Two areas and how strongly the pieces they share draw them together. */
export interface Pull {
  a: number;
  b: number;
  weight: number;
}

function draw(a: Disc, b: Disc, weight: number, heat: number): void {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const distance = Math.hypot(dx, dy) + 0.01;
  const by = (Math.min(0.05, weight * 0.06) * heat * Math.max(0, distance - (a.r + b.r) * 1.25)) / distance;
  const mine = b.r / (a.r + b.r);
  a.x += dx * by * mine;
  a.y += dy * by * mine;
  b.x -= dx * by * (1 - mine);
  b.y -= dy * by * (1 - mine);
}

/** Places for discs of these radii, given the largest first. */
export function* placeDiscs(radii: readonly number[], pulls: readonly Pull[]): Steps<Disc[]> {
  const reach = Math.sqrt(radii.reduce((sum, r) => sum + r * r, 0)) * 1.5;
  const discs = radii.map((r, at): Disc => {
    const distance = at === 0 ? 0 : Math.sqrt((at + 0.4) / radii.length) * reach;
    return { x: Math.cos(at * GOLDEN) * distance * WIDE, y: Math.sin(at * GOLDEN) * distance, r };
  });
  for (let round = 0; round < ROUNDS; round += 1) {
    const heat = 1 - round / ROUNDS;
    for (const { a, b, weight } of pulls) draw(discs[a] as Disc, discs[b] as Disc, weight, heat);
    const inwards = 0.006 * heat + 0.0015;
    for (const disc of discs) {
      disc.x -= disc.x * inwards * 0.62;
      disc.y -= disc.y * inwards * 1.25;
    }
    partAll(discs);
    if (round % 30 === 0) yield;
  }
  // Pushing one pair apart brings another together; when that does not end, all move away from the middle.
  for (let round = 1; partAll(discs); round += 1) {
    if (round % 200 === 0) for (const disc of discs) [disc.x, disc.y] = [disc.x * 1.03, disc.y * 1.03];
    if (round % 30 === 0) yield;
  }
  return discs;
}

/** A place beside all others, on the side where it widens the map least. */
export function placeBeside(discs: readonly Disc[], r: number): Disc {
  if (discs.length === 0) return { x: 0, y: 0, r };
  const [x, y] = [0, 1].map((axis) => discs.reduce((sum, disc) => sum + (axis === 0 ? disc.x : disc.y), 0) / discs.length) as [number, number];
  let best: { disc: Disc; cost: number } | null = null;
  for (let step = 0; step < 72; step += 1) {
    const [ux, uy] = [Math.cos((step / 72) * 2 * Math.PI), Math.sin((step / 72) * 2 * Math.PI)];
    let distance = 0;
    for (const disc of discs) {
      const along = (disc.x - x) * ux + (disc.y - y) * uy;
      const asideSquared = (disc.x - x) ** 2 + (disc.y - y) ** 2 - along ** 2;
      const room = roomBetween(disc, { r });
      if (room ** 2 > asideSquared) distance = Math.max(distance, along + Math.sqrt(room ** 2 - asideSquared));
    }
    const cost = Math.abs(ux * distance) / 1.75 + Math.abs(uy * distance);
    if (best === null || cost < best.cost) best = { disc: { x: x + ux * distance, y: y + uy * distance, r }, cost };
  }
  return best?.disc ?? { x, y, r };
}

/** The free place nearest to a point; none beyond `side`, a disc that is to stay at the map's side. The map's middle is at 0, 0. */
export function placeNear(discs: readonly Disc[], at: { x: number; y: number }, r: number, side: Disc | undefined): Disc {
  const out = side === undefined ? 0 : Math.hypot(side.x, side.y);
  const isBeyond = ({ x, y }: Disc): boolean => side !== undefined && out > 0 && (x * side.x + y * side.y) / out + r >= out;
  for (let step = 0; step < 20_000; step += 1) {
    const distance = 1.5 * Math.sqrt(step);
    const disc = { x: at.x + Math.cos(step * GOLDEN) * distance, y: at.y + Math.sin(step * GOLDEN) * distance, r };
    if (!isBeyond(disc) && discs.every((other) => Math.hypot(other.x - disc.x, other.y - disc.y) >= roomBetween(other, disc))) return disc;
  }
  return placeBeside(discs, r);
}

/** Moves the discs so that their weight is in the middle of the map. */
export function center(discs: readonly Disc[]): void {
  const weight = discs.reduce((sum, { r }) => sum + r * r, 0);
  const [x, y] = [discs.reduce((sum, disc) => sum + disc.x * disc.r ** 2, 0) / weight, discs.reduce((sum, disc) => sum + disc.y * disc.r ** 2, 0) / weight];
  for (const disc of discs) [disc.x, disc.y] = [disc.x - x, disc.y - y];
}
