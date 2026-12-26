import { describe, expect, it } from "vitest";

import { DOT, DOT_WIDTH } from "../../../../shared/graph-map.ts";
import { DOT_ATTRIBUTES, dotsForCard, dotsOf, radiusOf } from "./dots.ts";

const tile = (...dots: [x: number, y: number, count: number][]): Float32Array => {
  const rows = new Float32Array(dots.length * DOT_WIDTH);
  dots.forEach(([x, y, count], i) => [[DOT.x, x], [DOT.y, y], [DOT.count, count], [DOT.topic, -1]].forEach(([key = 0, value = 0]) => (rows[i * DOT_WIDTH + key] = value)));
  return rows;
};
const WIDTH = DOT_ATTRIBUTES.reduce<number>((sum, one) => sum + one, 0);
const GOAL = 12;

describe("the dots of some tiles", () => {
  it("are one row after the other", () => {
    const dots = dotsOf(3, [tile([1, 2, 1]), tile(), tile([3, 4, 5], [5, 6, 3])]);
    expect(dots).toMatchObject({ level: 3, count: 3, mean: 3 });
    expect(dotsOf(3, [])).toMatchObject({ count: 0, mean: 1 });
  });

  it("go to the graphics card with the place each glides to, and one that is gone stays and fades", () => {
    const dots = dotsOf(3, [tile([1, 2, 1], [3, 4, 5])]);
    const still = dotsForCard(dots);
    expect(still).toHaveLength(2 * WIDTH);
    expect([...still.slice(GOAL, GOAL + 2)]).toEqual([1, 2]);

    const gliding = dotsForCard(dots, { places: Float32Array.from([-7, 9, NaN, NaN]), colorAt: () => [1, 0, 0] });
    expect([...gliding.slice(GOAL, GOAL + 3)]).toEqual([-7, 9, 255 * 65536]);
    expect([...gliding.slice(WIDTH + GOAL, WIDTH + GOAL + 2)]).toEqual([3, 4]);
    expect(gliding[WIDTH + GOAL + 2]).toBeLessThan(-1);
  });
});

it("a merged dot has room for its number and does not grow without end", () => {
  expect(radiusOf(1)).toBe(4);
  expect(radiusOf(2)).toBeGreaterThan(8);
  expect(radiusOf(1e6)).toBe(18);
});
