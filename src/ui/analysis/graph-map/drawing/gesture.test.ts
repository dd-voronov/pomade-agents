import { describe, expect, it } from "vitest";

import { speedOf, wheelFactor } from "./gesture.ts";

describe("the wheel", () => {
  it("zooms in turned up, out turned down by as much, and never in a leap", () => {
    expect(wheelFactor(-40, false, false)).toBeGreaterThan(1);
    expect(wheelFactor(-40, false, false) * wheelFactor(40, false, false)).toBeCloseTo(1);
    expect(wheelFactor(-5000, false, false)).toBe(wheelFactor(-120, false, false));
    expect(wheelFactor(-3, true, false)).toBe(wheelFactor(-48, false, false));
    // A pinch sends small numbers.
    expect(wheelFactor(-5, false, true)).toBeGreaterThan(wheelFactor(-5, false, false));
  });
});

describe("a throw", () => {
  const trail = [{ x: 0, y: 0, time: 1000 }, { x: 10, y: -5, time: 1010 }, { x: 20, y: -10, time: 1020 }];
  it("goes on where the hand went", () => {
    const speed = speedOf(trail, 1025);
    expect(speed?.x).toBeGreaterThan(500);
    expect(speed?.y).toBeCloseTo(-(speed?.x ?? 0) / 2);
  });
  it("is none after a rest or a single move", () => {
    expect(speedOf(trail, 1100)).toBeNull();
    expect(speedOf(trail.slice(0, 1), 1001)).toBeNull();
    expect(speedOf([], 1000)).toBeNull();
  });
});
