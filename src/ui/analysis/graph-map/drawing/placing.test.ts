import { describe, expect, it } from "vitest";

import { AROUND, AROUND_WIDELY, Places, UNDER, boxAt, overlap } from "./placing.ts";

describe("a word's box", () => {
  it("stands under, over and beside the thing without covering it", () => {
    const thing = { x: 92, y: 92, width: 16, height: 16 };
    for (const spot of AROUND) expect(overlap(boxAt(100, 100, 10, 60, 14, spot), thing)).toBe(false);
    expect(boxAt(100, 100, 10, 60, 14, UNDER)).toEqual({ x: 70, y: 108, width: 60, height: 14 });
    expect(boxAt(100, 100, 10, 60, 14, { ...UNDER, off: 7 }).y).toBe(115);
  });
});

describe("places", () => {
  it("lets no two words share one, wherever the squares it looks in begin", () => {
    const places = new Places();
    const shown = [];
    for (let i = 0; i < 300; i += 1) {
      // Things on a crowded field, some left of and over the window.
      const [x, y] = [((i * 97) % 700) - 60, ((i * 61) % 400) - 40];
      const box = AROUND_WIDELY.map((spot) => boxAt(x, y, 6, 40 + (i % 5) * 30, 14, spot)).find((one) => places.isFree(one));
      if (box === undefined) continue;
      places.take(box);
      shown.push(box);
    }
    expect(shown.length).toBeGreaterThan(80);
    for (const [i, one] of shown.entries()) for (const other of shown.slice(i + 1)) expect(overlap(one, other)).toBe(false);
  });

  it("gives way to a word that stood there before by a few pixels", () => {
    const places = new Places();
    places.take({ x: 0, y: 0, width: 50, height: 14 });
    const box = { x: 48, y: 0, width: 50, height: 14 };
    expect(places.isFree(box)).toBe(false);
    expect(places.isFree(box, 3)).toBe(true);
    expect(places.isFree({ ...box, x: 40 }, 3)).toBe(false);
  });
});
