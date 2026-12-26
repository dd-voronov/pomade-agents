import { describe, expect, it } from "vitest";

import { joined, lengthOf, spanBetween, without } from "./spans.ts";

describe("stretches of time", () => {
  it("are joined where they touch, whatever their order", () => {
    expect(joined([[5, 8], [0, 2], [7, 9], [2, 3], [6, 7]])).toEqual([[0, 3], [5, 9]]);
  });

  it("are taken from one another", () => {
    expect(without([[0, 10], [20, 30], [40, 50]], [[2, 3], [5, 22], [25, 26], [29, 60]])).toEqual([[0, 2], [3, 5], [22, 25], [26, 29]]);
    // One that covers several, and goes on into the next.
    expect(without([[0, 1], [2, 3], [4, 9]], [[0, 5]])).toEqual([[5, 9]]);
    expect(without([[0, 1]], [])).toEqual([[0, 1]]);
  });

  it("are none between times that are not known or the wrong way round", () => {
    const [early, late] = ["2026-11-20T09:00:00Z", "2026-11-20T09:01:00Z"];
    expect(lengthOf(spanBetween(early, late))).toBe(60_000);
    expect([spanBetween(late, early), spanBetween(null, late), spanBetween(early, null)]).toEqual([[], [], []]);
  });
});
