// The dots that are drawn: rows of `DOT` as the backend gives them, made ready for the graphics card, and where and how large each stands in the
// window. The shader (`shaders/common.ts`) does the same sums.

import { DOT, DOT_WIDTH } from "../../../../shared/graph-map.ts";
import type { Camera } from "./camera.ts";
import { mix, rise } from "./curve.ts";
import type { Color } from "../../parts/map-looks.ts";

/** Numbers of a dot on the graphics card, by attribute. */
export const DOT_ATTRIBUTES = [4, 4, 4, 4] as const;
const CARD_WIDTH = 16;
/** In place of a color: the same as here, and not there at all. */
const SAME = -1;
const GONE = -2;

/** The dots of one level on some tiles. */
export interface Dots {
  level: number;
  rows: Float32Array;
  count: number;
  /** Pieces in one of them, on average. */
  mean: number;
}
export const NO_DOTS: Dots = { level: -1, rows: new Float32Array(0), count: 0, mean: 1 };

export function dotsOf(level: number, tiles: readonly Float32Array[]): Dots {
  const rows = new Float32Array(tiles.reduce((sum, tile) => sum + tile.length, 0));
  let at = 0;
  for (const tile of tiles) {
    rows.set(tile, at);
    at += tile.length;
  }
  const count = rows.length / DOT_WIDTH;
  let pieces = 0;
  for (let i = DOT.count; i < rows.length; i += DOT_WIDTH) pieces += rows[i] ?? 0;
  return { level, rows, count, mean: Math.max(1, pieces / Math.max(1, count)) };
}

/** Where dots stand on the next map: the places of the pieces that stand for them, in their order, NaN for one that is not there; and the color of a place. */
export interface Goals {
  places: Float32Array;
  colorAt: (x: number, y: number) => Color | null;
}
const packed = ([r, g, b]: Color): number => Math.round(r * 255) * 65536 + Math.round(g * 255) * 256 + Math.round(b * 255);

/** For the graphics card. Without `goals` they stay where they are. */
export function dotsForCard({ rows, count }: Dots, goals: Goals | null = null): Float32Array {
  const out = new Float32Array(count * CARD_WIDTH);
  for (let i = 0; i < count; i++) {
    const from = i * DOT_WIDTH;
    const to = i * CARD_WIDTH;
    const of = (key: number): number => rows[from + key] ?? 0;
    // The first eight are the same: x y, the one it goes into, the topic, and the two counts.
    out.set(rows.subarray(from, from + 8), to);
    out[to + 8] = of(DOT.area);
    out[to + 9] = of(DOT.topic) >= 0 ? 1 : 0;
    out[to + 10] = of(DOT.fresh);
    out[to + 11] = Math.max(1, of(DOT.intoDots));
    const [x, y] = [goals?.places[i * 2] ?? NaN, goals?.places[i * 2 + 1] ?? NaN];
    const there = goals !== null && !Number.isNaN(x);
    const color = there ? goals.colorAt(x, y) : null;
    out[to + 12] = there ? x : of(DOT.x);
    out[to + 13] = there ? y : of(DOT.y);
    out[to + 14] = goals === null ? SAME : there ? (color === null ? SAME : packed(color)) : GONE;
    out[to + 15] = of(DOT.intoFresh);
  }
  return out;
}

/** An open one's radius in pixels: a merged one has room for its number. */
export const radiusOf = (pieces: number): number => (pieces > 1 ? Math.min(18, 6.5 + 1.2 * Math.sqrt(pieces)) : 4);

/** Out of the way of its topic's star and name, an oval around both. Close up every dot stands at its own place. */
export function asideOf(at: readonly [number, number], topic: readonly [number, number], hasTopic: boolean, radius: number, open: number, scale: number): [number, number] {
  const [x, y] = [topic[0], topic[1] + (hasTopic ? 9 : 20)];
  const [wide, high] = [(hasTopic ? 54 : 62) + radius, (hasTopic ? 25 : 44) + radius];
  const [dx, dy] = [(at[0] - x) / wide, (at[1] - y) / high];
  const far = Math.hypot(dx, dy);
  if (far >= 1 || far < 0.01) return [at[0], at[1]];
  const much = open * (1 - rise(20, 34, scale));
  return [mix(at[0], x + (dx / far) * wide, much), mix(at[1], y + (dy / far) * high, much)];
}

/** Where a dot stands in the window; `apart`: 1 at its own place, 0 in the one it goes into. */
export function dotInWindow({ rows }: Dots, i: number, apart: number, open: number, camera: Pick<Camera, "toWindow" | "scale">): [number, number] {
  const of = (key: number): number => rows[i * DOT_WIDTH + key] ?? 0;
  const at = camera.toWindow(mix(of(DOT.intoX), of(DOT.x), apart), mix(of(DOT.intoY), of(DOT.y), apart));
  const radius = mix(radiusOf(of(DOT.intoCount)), radiusOf(of(DOT.count)), apart);
  return asideOf(at, camera.toWindow(of(DOT.topicX), of(DOT.topicY)), of(DOT.topic) >= 0, radius, open, camera.scale);
}
