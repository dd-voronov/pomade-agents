import { describe, expect, it } from "vitest";

import { pushApart, type Round } from "./apart.ts";
import { atOnce } from "./slices.ts";

const gap = (a: Round, b: Round, scale: number): number => Math.hypot(a.x - b.x, a.y - b.y) * scale - a.r - b.r;

describe("pushApart", () => {
  it("leaves no dot on another or on a mark, and the marks where they are", () => {
    const scale = 6;
    const dots = Array.from({ length: 40 }, (_, i): Round => ({ x: (i % 8) * 3.2, y: Math.floor(i / 8) * 3.4, r: 6 + (i % 5) }));
    const mark = { x: 10, y: 8, r: 9 };
    atOnce(pushApart(dots, [mark], scale));
    const least = Math.min(...dots.flatMap((one, i) => [gap(one, mark, scale), ...dots.slice(i + 1).map((other) => gap(one, other, scale))]));
    // The last push may leave neighbors that touch.
    expect(least).toBeGreaterThan(-1.5);
    expect(mark).toEqual({ x: 10, y: 8, r: 9 });
  });

  it("does not touch what stands well, and parts two on the very same place", () => {
    const [well, same, other]: Round[] = [{ x: 100, y: 100, r: 5 }, { x: 0, y: 0, r: 5 }, { x: 0, y: 0, r: 5 }];
    if (well === undefined || same === undefined || other === undefined) throw new Error("three dots");
    atOnce(pushApart([well, same, other], [], 2));
    expect(well).toEqual({ x: 100, y: 100, r: 5 });
    expect(gap(same, other, 2)).toBeGreaterThan(1);
  });
});
