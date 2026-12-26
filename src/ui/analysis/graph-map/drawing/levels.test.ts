import { describe, expect, it } from "vitest";

import { MAP_FINEST, mapTileSide } from "../../../../shared/graph-map.ts";
import type { Camera } from "./camera.ts";
import { calmOf, finenessOf, isApart, levelOf, linksRect, opennessOf, tilesInView } from "./levels.ts";

const BOUNDS = { x0: -200, y0: -120, x1: 200, y1: 120 };
/** 400 units across fit a window of 1,200 px at this scale. */
const HOME = 3;
const seen = (doublings: number): { scale: number; depth: number } => ({ scale: HOME * 2 ** doublings, depth: doublings });
const camera = (doublings: number, x = 0, y = 0): Pick<Camera, "x" | "y" | "scale" | "depth" | "width" | "height"> => ({ x, y, ...seen(doublings), width: 1200, height: 800 });

describe("the level of the dots", () => {
  it("only grows finer on the way in, and ends at single pieces", () => {
    const levels = Array.from({ length: 60 }, (_, i) => finenessOf(seen(i / 10)));
    // Between afar and near the points of light close to fewer dots with numbers; from there on every step in is finer.
    const near = levels.slice(35);
    for (const [i, one] of near.entries()) expect(one).toBeGreaterThanOrEqual(near[i - 1] ?? 0);
    expect(levels.at(-1)).toBe(MAP_FINEST);
    for (const one of levels) expect(levelOf(one)).toBeGreaterThanOrEqual(1);
  });

  it("has its dots each at its own place in the second half of the way to it", () => {
    expect([2.2, 2.7, 3].map((fineness) => isApart(fineness, levelOf(fineness)))).toEqual([false, true, true]);
  });
});

describe("an area", () => {
  it("is a cloud from afar and open close up, a large one sooner than a small one", () => {
    const [large, small] = [{ r: 30, standing: 900 }, { r: 5, standing: 25 }];
    expect(opennessOf(large, seen(0))).toBe(0);
    expect(opennessOf(small, seen(4.5))).toBe(1);
    expect(opennessOf(large, seen(1.5))).toBeGreaterThan(opennessOf(small, seen(1.5)));
    // Sixteen times as many in the same room: three doublings later.
    const packed = { r: 30, standing: 1.3 * 900 * 16 };
    expect(opennessOf(packed, seen(1.5))).toBe(0);
    expect(opennessOf(packed, seen(4.5))).toBeCloseTo(opennessOf({ r: 30, standing: 1.3 * 900 }, seen(1.5)));
  });

  it("gives less light by the dot only where dots are packed", () => {
    expect(calmOf({ r: 10, standing: 80 })).toBe(1);
    expect(calmOf({ r: 10, standing: 1300 })).toBeCloseTo(0.1);
  });
});

describe("the tiles in view", () => {
  it("cover the window, as far as the map reaches", () => {
    for (let doublings = 0; doublings < 6; doublings += 0.25) {
      const window = camera(doublings, 20, 10);
      const level = levelOf(finenessOf(window));
      const tiles = tilesInView(window, level, BOUNDS);
      const side = mapTileSide(level);
      const has = new Set(tiles.map(([x, y]) => `${x} ${y}`));
      const half = Math.min(100, 600 / window.scale);
      for (const x of [20 - half, 20, 20 + half]) expect(has).toContain(`${Math.floor(x / side)} ${Math.floor(10 / side)}`);
    }
    expect(tilesInView(camera(6, 1000, 0), MAP_FINEST, BOUNDS)).toEqual([]);
  });
});

describe("the part whose links are asked for", () => {
  it("holds the window and stays the same for a small move", () => {
    const window = camera(4, 13, -7);
    const { x0, y0, x1, y1 } = linksRect(window);
    const [wide, high] = [600 / window.scale, 400 / window.scale];
    expect(x0).toBeLessThanOrEqual(13 - wide);
    expect(x1).toBeGreaterThanOrEqual(13 + wide);
    expect(y0).toBeLessThanOrEqual(-7 - high);
    expect(y1).toBeGreaterThanOrEqual(-7 + high);
    expect(linksRect({ ...window, x: 13.2 })).toEqual({ x0, y0, x1, y1 });
  });
});
