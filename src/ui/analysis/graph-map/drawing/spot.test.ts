import { describe, expect, it } from "vitest";

import { spotOf, viewOf } from "./spot.ts";

const area = (id: string | null, x: number, y: number, r = 10): { id: string | null; x: number; y: number; r: number } => ({ id, x, y, r });

describe("a place on the map", () => {
  it("is found again on a map where its area stands elsewhere", () => {
    const spot = spotOf({ x: 53, y: 1, scale: 20 }, [area("e-atlas", 0, 0), area("e-tuner", 50, 0)]);
    expect(spot).toEqual({ area: "e-tuner", dx: 3, dy: 1, scale: 20 });
    if (spot === null) throw new Error("a place");
    expect(viewOf(spot, [area("e-tuner", -80, 30)])).toEqual({ x: -77, y: 31, scale: 20 });
    expect(viewOf(spot, [area("e-atlas", 0, 0)])).toBeNull();
  });
  it("may be in General, and is nowhere on an empty map", () => {
    expect(spotOf({ x: 0, y: 0, scale: 1 }, [area(null, 1, 0)])?.area).toBeNull();
    expect(spotOf({ x: 0, y: 0, scale: 1 }, [])).toBeNull();
  });
});
