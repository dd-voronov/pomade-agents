// Dots that stand close together become one, level by level, from the finest, where each dot is a piece. A dot knows the one it goes into, so that a page
// can move between two levels without a jump. Only pieces of one area and one topic are put together: what a dot says stays true.

import { DOT, DOT_WIDTH, MAP_FINEST, mapTileSide } from "../../../../shared/graph-map.ts";
import type { Steps } from "./slices.ts";

/** Closer than so many pixels at a level's scale two dots are one. */
const NEAR = 34;
/** Cells are counted from here on both axes, so that no key is negative. */
const HALF = 1 << 12;
const A_STEP = 3000;

export interface Level {
  x: Float32Array;
  y: Float32Array;
  /** Pieces in it, and how many of them are new. */
  count: Uint32Array;
  fresh: Uint32Array;
  /** The dot of the level above it goes into. */
  into: Int32Array;
  /** Dots of the level below in it. */
  dots: Uint32Array;
  /** One of its pieces. */
  first: Uint32Array;
  reach: Float32Array;
  /** The dots of each tile. */
  tiles: ReadonlyMap<number, readonly number[]>;
}

export interface Dots {
  x: Float32Array;
  y: Float32Array;
  /** Of each node: the index of its area, and its topic or -1. */
  area: Int32Array;
  topic: Int32Array;
  isFresh: (piece: number) => boolean;
}

const tileKey = (x: number, y: number): number => (x + HALF) * HALF * 2 + (y + HALF);
/** The dots of a tile; of one that is beyond the map none. */
export const dotsOf = (level: Level, x: number, y: number): readonly number[] => (Math.max(Math.abs(x), Math.abs(y)) < HALF ? (level.tiles.get(tileKey(x, y)) ?? []) : []);

const add = <K>(map: Map<K, number[]>, key: K, one: number): void => {
  const held = map.get(key);
  if (held === undefined) map.set(key, [one]);
  else held.push(one);
};

function tilesOf({ x, y }: Pick<Level, "x" | "y">, level: number): Map<number, number[]> {
  const side = mapTileSide(level);
  const tiles = new Map<number, number[]>();
  for (let dot = 0; dot < x.length; dot += 1) add(tiles, tileKey(Math.floor((x[dot] ?? 0) / side), Math.floor((y[dot] ?? 0) / side)), dot);
  return tiles;
}

/** The dots of `below` put together where they are closer than `near`; tells each of them which it went into. */
function* above(below: Level, group: readonly number[], groups: number, near: number): Steps<Level> {
  const cells = new Map<number, number[]>();
  const keyOf = (cx: number, cy: number, of: number): number => ((cx + HALF) * HALF * 2 + cy + HALF) * groups + of;
  const cell = (at: number): number => Math.floor(at / near);
  const groupAt = (dot: number): number => group[below.first[dot] ?? 0] ?? 0;
  for (let dot = 0; dot < below.x.length; dot += 1) add(cells, keyOf(cell(below.x[dot] ?? 0), cell(below.y[dot] ?? 0), groupAt(dot)), dot);
  yield;
  const rows: { x: number; y: number; count: number; fresh: number; dots: number; first: number; reach: number }[] = [];
  for (let dot = 0; dot < below.x.length; dot += 1) {
    if (dot % A_STEP === 0) yield;
    if ((below.into[dot] ?? 0) >= 0) continue;
    const [atX, atY] = [below.x[dot] ?? 0, below.y[dot] ?? 0];
    const mine: number[] = [];
    for (let cx = cell(atX) - 1; cx <= cell(atX) + 1; cx += 1) {
      for (let cy = cell(atY) - 1; cy <= cell(atY) + 1; cy += 1) {
        for (const other of cells.get(keyOf(cx, cy, groupAt(dot))) ?? []) {
          if ((below.into[other] ?? 0) >= 0 || ((below.x[other] ?? 0) - atX) ** 2 + ((below.y[other] ?? 0) - atY) ** 2 >= near ** 2) continue;
          below.into[other] = rows.length;
          mine.push(other);
        }
      }
    }
    const sum = (of: (one: number) => number): number => mine.reduce((all, one) => all + of(one), 0);
    const count = sum((one) => below.count[one] ?? 0);
    const x = sum((one) => (below.x[one] ?? 0) * (below.count[one] ?? 0)) / count;
    const y = sum((one) => (below.y[one] ?? 0) * (below.count[one] ?? 0)) / count;
    const reach = mine.reduce((far, one) => Math.max(far, Math.hypot((below.x[one] ?? 0) - x, (below.y[one] ?? 0) - y) + (below.reach[one] ?? 0)), 0);
    rows.push({ x, y, count, fresh: sum((one) => below.fresh[one] ?? 0), dots: mine.length, first: below.first[dot] ?? 0, reach });
  }
  return {
    x: Float32Array.from(rows, ({ x }) => x),
    y: Float32Array.from(rows, ({ y }) => y),
    count: Uint32Array.from(rows, ({ count }) => count),
    fresh: Uint32Array.from(rows, ({ fresh }) => fresh),
    into: new Int32Array(rows.length).fill(-1),
    dots: Uint32Array.from(rows, ({ dots }) => dots),
    first: Uint32Array.from(rows, ({ first }) => first),
    reach: Float32Array.from(rows, ({ reach }) => reach),
    tiles: new Map(),
  };
}

/** Every level, by its number. */
export function* levelsOf(pieces: readonly number[], { x, y, area, topic, isFresh }: Dots): Steps<Level[]> {
  const groupNumbers = new Map<number, number>();
  const group: number[] = [];
  for (const piece of pieces) {
    const key = ((area[piece] ?? 0) + 1) * 2 ** 32 + (topic[piece] ?? 0) + 1;
    const known = groupNumbers.get(key) ?? groupNumbers.size;
    groupNumbers.set(key, known);
    group[piece] = known;
  }
  let level: Level = {
    x: Float32Array.from(pieces, (piece) => x[piece] ?? 0),
    y: Float32Array.from(pieces, (piece) => y[piece] ?? 0),
    count: new Uint32Array(pieces.length).fill(1),
    fresh: Uint32Array.from(pieces, (piece) => Number(isFresh(piece))),
    into: new Int32Array(pieces.length).fill(-1),
    dots: new Uint32Array(pieces.length).fill(1),
    first: Uint32Array.from(pieces),
    reach: new Float32Array(pieces.length),
    tiles: new Map(),
  };
  const levels: Level[] = [];
  for (let at = MAP_FINEST; ; at -= 1) {
    levels.unshift({ ...level, tiles: tilesOf(level, at) });
    yield;
    if (at === 0) return levels;
    level = yield* above(level, group, groupNumbers.size, NEAR / 2 ** (at - 1));
  }
}

/** The dots of a tile as the page draws them. */
export function tileRows(levels: readonly Level[], at: number, tile: readonly [number, number], areas: readonly { x: number; y: number }[], { x, y, area, topic }: Pick<Dots, "x" | "y" | "area" | "topic">): Float32Array {
  const level = levels[at];
  if (level === undefined) return new Float32Array(0);
  const up = at === 0 ? undefined : levels[at - 1];
  const dots = dotsOf(level, ...tile);
  const rows = new Float32Array(dots.length * DOT_WIDTH);
  for (const [row, dot] of dots.entries()) {
    const first = level.first[dot] ?? 0;
    const [into, from] = up === undefined ? [dot, level] : [level.into[dot] ?? 0, up];
    const [its, stands] = [area[first] ?? 0, topic[first] ?? -1];
    const count = level.count[dot] ?? 1;
    const intoCount = from.count[into] ?? 1;
    const set = (column: number, value: number | undefined): void => void (rows[row * DOT_WIDTH + column] = value ?? 0);
    set(DOT.x, level.x[dot]);
    set(DOT.y, level.y[dot]);
    set(DOT.intoX, from.x[into]);
    set(DOT.intoY, from.y[into]);
    set(DOT.topicX, stands >= 0 ? x[stands] : areas[its]?.x);
    set(DOT.topicY, stands >= 0 ? y[stands] : areas[its]?.y);
    set(DOT.count, count);
    set(DOT.intoCount, intoCount);
    set(DOT.area, its);
    set(DOT.piece, count === 1 ? first : -1);
    set(DOT.fresh, (level.fresh[dot] ?? 0) / count);
    set(DOT.intoDots, up === undefined ? 1 : from.dots[into]);
    set(DOT.reach, level.reach[dot]);
    set(DOT.topic, stands);
    set(DOT.intoFresh, (from.fresh[into] ?? 0) / intoCount);
    set(DOT.first, first);
  }
  return rows;
}
