// Where everything stands, worked out anew or going on from a kept map.
//
// - **Anew:** the areas (`areas.ts`), in each its topics, around these the pieces, each at a place that follows from its id and its links, or the nearest
//   free one to that. The same graph with the same hidden things gives the same places.
// - **Going on:** what stands stays to the last digit. New pieces take what is free, a new area takes a free place among the others, and only the pieces that
//   are its own now move there. The discs grow a little with what comes. When the graph has doubled since, or most of what stood is gone, it is laid out anew.

import { AREAS_MOST, AREA_LEAST, GROWTH, center, chooseAreas, isEverywhere, placeBeside, placeDiscs, placeNear, radiusFor, type Disc, type Pull } from "./areas.ts";
import { NONE, belongs, canBeTopic, type Belongs } from "./belongs.ts";
import { chance, canBeArea, isPiece, isSession, neighborsOf, type Numbered } from "./numbered.ts";
import type { Steps } from "./slices.ts";
import { spotFinder, type SpotFinder } from "./spots.ts";

/** Changes when a graph would get other places than before: kept ones of another version are not gone on from. */
export const LAYOUT_VERSION = 1;
/** Laid out anew when there are so many times the pieces, */
const DOUBLED = 2;
/** or less than this share of what stood is left. */
const LEFT = 0.5;
const TURN = 2 * Math.PI;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** Topics of an area that get a place looked for among the others; the many small ones stand where their id says. */
const TOPICS_PLACED = 120;
const A_STEP = 500;

export interface PlacedArea extends Disc {
  /** The thing it is; `NONE`: General. */
  node: number;
  /** Its radius when it was placed. */
  first: number;
  standing: number;
}

export interface Places {
  areas: PlacedArea[];
  /** Of each node: the index of the area it stands in or is, `NONE`: in none. */
  area: Int32Array;
  /** Of each piece: the thing it stands with, `NONE`. */
  topic: Int32Array;
  /** NaN: it has no place. Hidden pieces have one, so that hiding a piece moves nothing. */
  x: Float32Array;
  y: Float32Array;
  /** The user's own node, whether it is shown or not. */
  user: { x: number; y: number };
  /** From how many pieces a thing was an area. */
  from: number;
  /** Pieces when it was laid out. */
  laidOutWith: number;
  /** It is another map than the kept one, to be kept. */
  changed: boolean;
}

/** A map as it is kept, by the nodes' ids. */
export interface KeptMap {
  from: number;
  laidOutWith: number;
  /** `id` `null`: General. */
  areas: { id: string | null; x: number; y: number; r: number }[];
  /** What stands: pieces, topics and orphans. */
  ids: string[];
  /** For each of `ids`: x, y, the index of its area (-1: an orphan), and the index in `ids` of its topic (-1: none). */
  rows: Float32Array;
}
export const KEPT_WIDTH = 4;

/** What stood on the kept map and still can, by the numbers of this graph. */
interface Stood {
  kept: KeptMap;
  areas: PlacedArea[];
  at: ReadonlyMap<number, { x: number; y: number; area: number; topic: number }>;
}

function standing(graph: Numbered, hidden: (node: number) => boolean, kept: KeptMap | null): Stood | null {
  if (kept === null || graph.pieces.length > kept.laidOutWith * DOUBLED) return null;
  const areas = kept.areas.map(({ id, x, y, r }): PlacedArea | null => {
    const node = id === null ? NONE : graph.numberOf.get(id);
    if (node === undefined || (node !== NONE && (hidden(node) || !canBeArea(graph, node) || (graph.count[node] ?? 0) < AREA_LEAST))) return null;
    return { node, x, y, r, first: r, standing: 0 };
  });
  const at = new Map<number, { x: number; y: number; area: number; topic: number }>();
  let pieces = 0;
  for (const [index, id] of kept.ids.entries()) {
    const node = graph.numberOf.get(id);
    if (node === undefined) continue;
    const [x = 0, y = 0, area = NONE, topic = NONE] = kept.rows.subarray(index * KEPT_WIDTH, (index + 1) * KEPT_WIDTH);
    if (isPiece(graph, node)) pieces += 1;
    const its = area < 0 ? undefined : areas[area];
    // An orphan has no area; what stood in one that is gone has no place.
    if (its === null || (its === undefined) !== (graph.orphan[node] === 1)) continue;
    at.set(node, { x, y, area: its?.node ?? NONE, topic: topic < 0 ? NONE : (graph.numberOf.get(kept.ids[topic] ?? "") ?? NONE) });
  }
  return pieces < kept.laidOutWith * LEFT ? null : { kept, areas: areas.filter((area) => area !== null), at };
}

/** The pieces that two areas share, by the areas' indexes `a < b` as `a * areas + b`. */
export function shared(graph: Numbered, indexOf: ReadonlyMap<number, number>, pieces: Iterable<number> = graph.pieces): Map<number, number> {
  const counts = new Map<number, number>();
  for (const piece of pieces) {
    const mine = [...new Set([...neighborsOf(graph, piece)].flatMap((other) => indexOf.get(other) ?? []))].sort((a, b) => a - b);
    for (const [i, a] of mine.entries()) for (const b of mine.slice(i + 1)) counts.set(a * indexOf.size + b, (counts.get(a * indexOf.size + b) ?? 0) + 1);
  }
  return counts;
}

function pullsAmong(graph: Numbered, areas: readonly PlacedArea[]): Pull[] {
  const counts = shared(graph, new Map(areas.map(({ node }, at) => [node, at])));
  return [...counts].flatMap(([key, many]) => {
    const [a, b] = [Math.floor(key / areas.length), key % areas.length];
    const [first, second] = [areas[a], areas[b]];
    if (first === undefined || second === undefined || isEverywhere(graph, first.node) || isEverywhere(graph, second.node)) return [];
    const weight = many / Math.sqrt(first.standing * second.standing + 100);
    return weight > 0.04 ? [{ a, b, weight }] : [];
  });
}

/** General is as large as its pieces want, and at most as the largest other area. */
function generalRadius(areas: readonly PlacedArea[], pieces: number): number {
  const largest = Math.max(0, ...areas.map(({ node, r }) => (node === NONE ? 0 : r)));
  return largest === 0 ? radiusFor(pieces) : Math.min(radiusFor(pieces), largest);
}

function countStanding(graph: Numbered, { home }: Belongs): Map<number, number> {
  const counts = new Map<number, number>();
  for (const piece of graph.pieces) if (graph.orphan[piece] === 0) counts.set(home[piece] ?? NONE, (counts.get(home[piece] ?? NONE) ?? 0) + 1);
  return counts;
}

function* areasAnew(graph: Numbered, nodes: readonly number[], counts: ReadonlyMap<number, number>): Steps<PlacedArea[]> {
  const areas = nodes.map((node): PlacedArea => {
    const pieces = counts.get(node) ?? 0;
    return { node, x: 0, y: 0, r: radiusFor(pieces), first: radiusFor(pieces), standing: pieces };
  });
  areas.sort((a, b) => b.standing - a.standing || a.node - b.node);
  const pulls = pullsAmong(graph, areas);
  yield;
  const discs = yield* placeDiscs(areas.map(({ r }) => r), pulls);
  for (const [at, area] of areas.entries()) Object.assign(area, discs[at]);
  const inGeneral = counts.get(NONE) ?? 0;
  if (inGeneral > 0) {
    const r = generalRadius(areas, inGeneral);
    areas.push({ ...placeBeside(areas, r), node: NONE, first: r, standing: inGeneral });
  }
  if (areas.length > 0) center(areas);
  return areas;
}

/** The kept areas, grown with their pieces, and the new ones among them. */
function areasGoingOn({ areas: before, at }: Stood, graph: Numbered, nodes: readonly number[], counts: ReadonlyMap<number, number>): PlacedArea[] {
  const areas = before.map((area): PlacedArea => ({ ...area, standing: counts.get(area.node) ?? 0 }));
  const grown = (area: PlacedArea, wanted: number): number => Math.min(Math.max(area.first, wanted), area.first * GROWTH);
  for (const area of areas) if (area.node !== NONE) area.r = grown(area, radiusFor(area.standing));
  const general = areas.find(({ node }) => node === NONE);
  for (const node of nodes) {
    if (areas.some((area) => area.node === node)) continue;
    const pieces = counts.get(node) ?? 0;
    const r = radiusFor(pieces);
    let [x, y, many] = [0, 0, 0];
    for (const other of neighborsOf(graph, node)) {
      const place = at.get(other);
      if (place !== undefined) [x, y, many] = [x + place.x, y + place.y, many + 1];
    }
    areas.push({ ...placeNear(areas, { x: x / Math.max(1, many), y: y / Math.max(1, many) }, r, general), node, first: r, standing: pieces });
  }
  const inGeneral = counts.get(NONE) ?? 0;
  if (general !== undefined) general.r = Math.max(general.first, grown(general, generalRadius(areas, inGeneral)));
  else if (inGeneral > 0) {
    const r = generalRadius(areas, inGeneral);
    areas.push({ ...placeBeside(areas, r), node: NONE, first: r, standing: inGeneral });
  }
  return areas.filter(({ node, standing: pieces }) => node !== NONE || pieces > 0);
}

/** How far around a topic its pieces reach. */
const reachOf = (pieces: number): number => 0.75 * Math.sqrt(pieces + 1) + 0.4;

/** A place in an area for each topic that has none yet: apart from the others, the largest first. */
function placeTopics(area: PlacedArea, topics: readonly number[], isPlaced: (topic: number) => boolean, { topicSize }: Belongs, seed: Uint32Array, spots: SpotFinder, out: { x: Float32Array; y: Float32Array }): void {
  const size = (topic: number): number => topicSize[topic] ?? 0;
  // A crowded area has no room for all their reaches: they shrink with it.
  const scale = Math.min(1, area.r / radiusFor(area.standing));
  // The middle is the thing's own; General has none.
  const [inner, taken]: [number, Disc[]] = area.node === NONE ? [0, []] : [0.2, [{ x: area.x, y: area.y, r: area.r * 0.16 }]];
  for (const topic of topics) if (isPlaced(topic) && taken.length < TOPICS_PLACED) taken.push({ x: out.x[topic] ?? 0, y: out.y[topic] ?? 0, r: reachOf(size(topic)) * scale });
  const without = topics.filter((topic) => !isPlaced(topic)).sort((a, b) => size(b) - size(a) || a - b);
  for (const topic of without) {
    const r = reachOf(size(topic)) * scale;
    const turn = chance(seed[topic] ?? 0, 3) * TURN;
    let best = { x: area.x, y: area.y, cost: Infinity };
    const tries = taken.length < TOPICS_PLACED ? 90 : 1;
    for (let step = 0; step < tries; step += 1) {
      const distance = area.r * (inner + (0.92 - inner) * Math.sqrt(tries === 1 ? chance(seed[topic] ?? 0, 4) : (step + 0.5) / tries));
      const [x, y] = [area.x + Math.cos(turn + step * GOLDEN) * distance, area.y + Math.sin(turn + step * GOLDEN) * distance];
      let over = 0;
      for (const other of taken) over += Math.max(0, (r + other.r) * 1.08 - Math.hypot(x - other.x, y - other.y));
      const cost = over * 6 + distance * 0.25 + Math.max(0, distance + r - area.r * 1.05) * 2;
      if (cost < best.cost) best = { x, y, cost };
    }
    if (taken.length < TOPICS_PLACED) taken.push({ x: best.x, y: best.y, r });
    spots.settle(topic, best, area);
  }
}

/** Where a piece would stand if it were alone. */
function wish(graph: Numbered, piece: number, area: PlacedArea, second: PlacedArea | undefined, topic: { x: number; y: number; pieces: number; node: number } | null): { x: number; y: number } {
  const seed = graph.seed[piece] ?? 0;
  const [far, turn] = [chance(seed, 11), chance(seed, 12) * TURN];
  const general = area.node === NONE;
  if (topic !== null) {
    const scale = Math.min(1, area.r / radiusFor(area.standing));
    const r = reachOf(topic.pieces) * scale * (0.25 + far ** 0.75) * (1 + 0.3 * Math.sin(turn * 3 + (graph.seed[topic.node] ?? 0)));
    const at = { x: topic.x + Math.cos(turn) * r, y: topic.y + Math.sin(turn) * r };
    return second === undefined ? at : drawn(at, seed, area, second, 0.45);
  }
  if (general) return { x: area.x + Math.cos(turn) * area.r * Math.sqrt(far), y: area.y + Math.sin(turn) * area.r * Math.sqrt(far) };
  const shape = graph.seed[area.node] ?? 0;
  const r = area.r * (1 + 0.2 * Math.sin(turn * 2 + shape) + 0.14 * Math.sin(turn * 5 + shape * 1.7)) * (0.1 + 0.88 * far ** 0.62);
  const at = { x: area.x + Math.cos(turn) * r, y: area.y + Math.sin(turn) * r };
  return second === undefined ? at : drawn(at, seed, area, second, 0.9);
}
/** Moved by `share` towards a stream that leads from its area to the second one. */
function drawn(at: { x: number; y: number }, seed: number, area: Disc, second: Disc, share: number): { x: number; y: number } {
  const [dx, dy] = [second.x - area.x, second.y - area.y];
  const distance = Math.hypot(dx, dy) + 0.01;
  const gap = Math.max(0, distance - area.r - second.r);
  const far = chance(seed, 13);
  const along = area.r * 0.5 + (area.r * 0.5 + Math.min(gap * 0.5 + 2, area.r * 0.9 + 6)) * far ** 1.35;
  const bell = Math.sqrt(-2 * Math.log(1 - chance(seed, 14) * 0.999)) * Math.cos(TURN * chance(seed, 15));
  const aside = bell * area.r * 0.17 * (1.15 - 0.85 * far);
  const [x, y] = [area.x + (dx * along - dy * aside) / distance, area.y + (dy * along + dx * aside) / distance];
  return { x: at.x + (x - at.x) * share, y: at.y + (y - at.y) * share };
}

/** Sessions stand beside the first of their pieces in the area that has most of them. */
function placeSessions(graph: Numbered, area: Int32Array, x: Float32Array, y: Float32Array): void {
  for (let node = 0; node < graph.size; node += 1) {
    if (!isSession(graph, node)) continue;
    const per = new Map<number, { many: number; first: number }>();
    for (const other of neighborsOf(graph, node)) {
      const its = isPiece(graph, other) ? (area[other] ?? NONE) : NONE;
      if (its === NONE) continue;
      const held = per.get(its) ?? { many: 0, first: other };
      per.set(its, { many: held.many + 1, first: Math.min(held.first, other) });
    }
    const [most] = [...per].sort((a, b) => b[1].many - a[1].many || a[1].first - b[1].first);
    if (most === undefined) continue;
    const turn = chance(graph.seed[node] ?? 0, 1) * TURN;
    area[node] = most[0];
    x[node] = (x[most[1].first] ?? 0) + 0.4 * Math.cos(turn);
    y[node] = (y[most[1].first] ?? 0) + 0.4 * Math.sin(turn);
  }
}

/** The rectangle around the areas; of none a small one, for orphans have to stand around something. */
export function boundsOf(areas: readonly Disc[]): { x0: number; y0: number; x1: number; y1: number } {
  if (areas.length === 0) return { x0: -8, y0: -8, x1: 8, y1: 8 };
  const over = (of: (disc: Disc) => number, pick: (...all: number[]) => number): number => pick(...areas.map(of));
  return { x0: over(({ x, r }) => x - r, Math.min), y0: over(({ y, r }) => y - r, Math.min), x1: over(({ x, r }) => x + r, Math.max), y1: over(({ y, r }) => y + r, Math.max) };
}

/** Around the map, where no area is. */
function orphanWish(seed: number, areas: readonly Disc[]): { x: number; y: number } {
  const { x0, y0, x1, y1 } = boundsOf(areas);
  const margin = (x1 - x0) * 0.03 + 2;
  let at = { x: 0, y: 0 };
  for (let step = 0; step < 60; step += 1) {
    const turn = chance(seed, 20 + step) * TURN;
    // The later the try, the farther out.
    const far = 0.8 + 0.25 * chance(seed, 90 + step) + step * 0.01;
    at = { x: (x0 + x1) / 2 + Math.cos(turn) * ((x1 - x0) / 2 + margin) * far, y: (y0 + y1) / 2 + Math.sin(turn) * ((y1 - y0) / 2 + margin) * far };
    if (areas.every((area) => Math.hypot(area.x - at.x, area.y - at.y) > area.r * 1.25 + margin)) return at;
  }
  return at;
}

/** The user stands where there is room nearest to the middle. */
const userPlace = (areas: readonly Disc[]): { x: number; y: number } => {
  for (let step = 0; step < 4000; step += 1) {
    const at = { x: Math.cos(step * GOLDEN) * Math.sqrt(step), y: Math.sin(step * GOLDEN) * Math.sqrt(step) };
    if (areas.every((area) => Math.hypot(area.x - at.x, area.y - at.y) > area.r + 1.5)) return at;
  }
  return { x: 0, y: 0 };
};

/** `hidden` tells of things; hidden pieces are none of the layout's business. */
export function* placeAll(graph: Numbered, hidden: (node: number) => boolean, kept: KeptMap | null): Steps<Places> {
  const stood = standing(graph, hidden, kept);
  yield;
  const chosen = chooseAreas(graph, hidden);
  const before = new Set(stood?.areas.map(({ node }) => node));
  const from = stood === null ? chosen.from : Math.max(chosen.from, stood.kept.from);
  const added = stood === null ? chosen.nodes : chosen.nodes.filter((node) => !before.has(node) && (graph.count[node] ?? 0) >= from).slice(0, Math.max(0, AREAS_MOST - before.size));
  const nodes = [...(stood?.areas ?? []).flatMap(({ node }) => (node === NONE ? [] : [node])), ...added];
  const areaNodes = new Set(nodes);
  const isArea = (node: number): boolean => areaNodes.has(node);
  const its = yield* belongs({ graph, hidden, isArea, stood: (node) => stood?.at.get(node)?.area, isNew: (area) => area !== NONE && !before.has(area) });
  const counts = countStanding(graph, its);
  yield;
  const areas = stood === null ? yield* areasAnew(graph, nodes, counts) : areasGoingOn(stood, graph, nodes, counts);

  areas.sort((a, b) => Number(a.node === NONE) - Number(b.node === NONE) || b.standing - a.standing || a.node - b.node);
  const indexOf = new Map(areas.map(({ node }, at) => [node, at]));
  const x = new Float32Array(graph.size).fill(NaN);
  const y = new Float32Array(graph.size).fill(NaN);
  const area = new Int32Array(graph.size).fill(NONE);
  const spots = spotFinder(graph.seed, areas, x, y);
  let changed = stood === null || areas.length !== stood.kept.areas.length;
  for (const [at, { node, x: middleX, y: middleY }] of areas.entries()) if (node !== NONE) {
    area[node] = at;
    spots.put(node, middleX, middleY);
  }

  /** What stands on the kept map and still belongs there. */
  const stays = (node: number, home: number): boolean => {
    const place = stood?.at.get(node);
    if (place === undefined || place.area !== home) return false;
    spots.put(node, place.x, place.y);
    return true;
  };
  const topicsOf = new Map<number, number[]>();
  const placed = new Set<number>();
  for (let node = 0; node < graph.size; node += 1) {
    if (graph.orphan[node] === 1) {
      const place = stood?.at.get(node);
      const free = place !== undefined && areas.every((disc) => Math.hypot(disc.x - place.x, disc.y - place.y) > disc.r + 1);
      if (free) spots.put(node, place.x, place.y);
      else {
        const { x: outX, y: outY } = orphanWish(graph.seed[node] ?? 0, areas);
        spots.put(node, outX, outY);
        changed = true;
      }
    } else if ((graph.count[node] ?? 0) > 0 && canBeTopic({ graph, hidden, isArea }, node)) {
      const home = its.topicHome[node] ?? NONE;
      // Its pieces were all that stood there: an area that nothing stands in may be gone.
      const at = indexOf.get(home);
      if (at === undefined) continue;
      area[node] = at;
      topicsOf.set(at, [...(topicsOf.get(at) ?? []), node]);
      if (stays(node, home)) placed.add(node);
    }
  }
  yield;
  const waiting: number[] = [];
  for (const piece of graph.pieces) {
    if (graph.orphan[piece] === 1) continue;
    const home = its.home[piece] ?? NONE;
    area[piece] = indexOf.get(home) ?? NONE;
    if (!stays(piece, home)) waiting.push(piece);
    else its.topic[piece] = keptTopic(stood?.at.get(piece)?.topic ?? NONE, home, its) ?? its.topic[piece] ?? NONE;
  }
  yield;
  for (const [at, topics] of topicsOf) {
    if (topics.every((topic) => placed.has(topic))) continue;
    placeTopics(areas[at] as PlacedArea, topics, (topic) => placed.has(topic), its, graph.seed, spots, { x, y });
    changed = true;
    yield;
  }
  for (const [done, piece] of waiting.entries()) {
    if (done % A_STEP === 0) yield;
    const own = areas[area[piece] ?? 0] as PlacedArea;
    const second = its.second[piece] ?? NONE;
    const towards = own.node === NONE || second === NONE || isEverywhere(graph, second) ? undefined : areas[indexOf.get(second) ?? NONE];
    const node = its.topic[piece] ?? NONE;
    const topic = node === NONE ? null : { node, x: x[node] ?? 0, y: y[node] ?? 0, pieces: its.topicSize[node] ?? 0 };
    spots.settle(piece, wish(graph, piece, own, towards, topic), own);
  }
  placeSessions(graph, area, x, y);
  return { areas, area, topic: its.topic, x, y, user: userPlace(areas), from, laidOutWith: stood?.kept.laidOutWith ?? graph.pieces.length, changed: changed || waiting.length > 0 };
}
/** The topic a piece stood with, while it stands in the same area. */
const keptTopic = (topic: number, home: number, { topicHome }: Belongs): number | null => (topic !== NONE && topicHome[topic] === home ? topic : null);

/** The map as it is kept. */
export function toKeep(graph: Numbered, { areas, area, topic, x, y, from, laidOutWith }: Places): KeptMap {
  const nodes: number[] = [];
  const isAreaNode = new Set(areas.map(({ node }) => node));
  for (let node = 0; node < graph.size; node += 1) if (!Number.isNaN(x[node]) && !isSession(graph, node) && !isAreaNode.has(node)) nodes.push(node);
  const indexOf = new Map(nodes.map((node, at) => [node, at]));
  const rows = new Float32Array(nodes.length * KEPT_WIDTH);
  for (const [at, node] of nodes.entries()) {
    rows.set([x[node] ?? 0, y[node] ?? 0, area[node] ?? NONE, isPiece(graph, node) ? (indexOf.get(topic[node] ?? NONE) ?? NONE) : NONE], at * KEPT_WIDTH);
  }
  return { from, laidOutWith, areas: areas.map(({ node, x: atX, y: atY, first }) => ({ id: node === NONE ? null : (graph.ids[node] ?? ""), x: atX, y: atY, r: first })), ids: nodes.map((node) => graph.ids[node] ?? ""), rows };
}
