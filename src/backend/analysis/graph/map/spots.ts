// Free places for dots: each one stands as near as it can to where it wants to, a dot's width from all that are there already. So what comes later
// never moves what stands.

import { GROWTH, type Disc } from "./areas.ts";
import { chance } from "./numbered.ts";

/** Between two dots, so that each can be clicked. */
export const DOT_ROOM = 0.72;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const TRIES = 70;
const BUCKETS = 1 << 17;

export interface SpotFinder {
  /** It stands there. */
  put(node: number, x: number, y: number): void;
  /** It gets a free place near `at`. */
  settle(node: number, at: { x: number; y: number }, area: Settled): void;
}
export interface Settled extends Disc {
  /** -1: General, which keeps its dots within its disc. */
  node: number;
  standing: number;
}

/** Dots of a crowded area stand closer. */
export const roomIn = ({ r, standing }: Pick<Settled, "r" | "standing">): number => Math.min(DOT_ROOM, r * Math.sqrt(1.1 / Math.max(1, standing)));

export function spotFinder(seed: Uint32Array, areas: readonly Settled[], x: Float32Array, y: Float32Array): SpotFinder {
  const first = new Int32Array(BUCKETS).fill(-1);
  const next = new Int32Array(x.length).fill(-1);
  const bucket = (cx: number, cy: number): number => (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663)) & (BUCKETS - 1);
  const cell = (at: number): number => Math.floor(at / DOT_ROOM);

  /** How far it is to the nearest dot, up to `room`. */
  const free = (atX: number, atY: number, room: number): number => {
    let nearest = room;
    for (let cx = cell(atX - room); cx <= cell(atX + room); cx += 1) {
      for (let cy = cell(atY - room); cy <= cell(atY + room); cy += 1) {
        for (let node = first[bucket(cx, cy)] ?? -1; node >= 0; node = next[node] ?? -1) nearest = Math.min(nearest, Math.hypot((x[node] ?? 0) - atX, (y[node] ?? 0) - atY));
      }
    }
    return nearest;
  };
  const isIn = (disc: Disc, atX: number, atY: number, grown: number): boolean => (disc.x - atX) ** 2 + (disc.y - atY) ** 2 < (disc.r * grown) ** 2;
  /** General keeps to its disc, the others keep out of each other's, also when those grow. */
  const allowed = (own: Settled, atX: number, atY: number): boolean => {
    if (own.node < 0) return isIn(own, atX, atY, 0.99);
    return isIn(own, atX, atY, 1) || !areas.some((area) => area.node !== own.node && isIn(area, atX, atY, GROWTH));
  };

  const put = (node: number, atX: number, atY: number): void => {
    x[node] = atX;
    y[node] = atY;
    const its = bucket(cell(x[node] ?? 0), cell(y[node] ?? 0));
    next[node] = first[its] ?? -1;
    first[its] = node;
  };
  return {
    put,
    settle(node, wanted, area) {
      let at = wanted;
      for (let step = 0; step < 40 && !allowed(area, at.x, at.y); step += 1) at = { x: area.x + (at.x - area.x) * 0.88, y: area.y + (at.y - area.y) * 0.88 };
      const room = roomIn(area);
      const turn = chance(seed[node] ?? 0, 16) * 2 * Math.PI;
      let best = { ...at, room: -1 };
      for (let step = 0; step < TRIES && best.room < room; step += 1) {
        const far = room * 0.62 * Math.sqrt(step);
        const [tryX, tryY] = [at.x + Math.cos(turn + step * GOLDEN) * far, at.y + Math.sin(turn + step * GOLDEN) * far];
        if (!allowed(area, tryX, tryY)) continue;
        const has = free(tryX, tryY, room);
        if (has > best.room) best = { x: tryX, y: tryY, room: has };
      }
      put(node, best.x, best.y);
    },
  };
}
