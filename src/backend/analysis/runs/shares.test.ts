import { describe, expect, it } from "vitest";

import { shareSpent, sharesOf } from "./shares.ts";

describe("what an agent took for several works", () => {
  it.each([
    [100, [70, 30], [70, 30]],
    [10, [1, 1, 1], [3, 4, 3]],
    [7, [0, 0], [4, 3]],
    [5, [9], [5]],
  ])("%d by %j adds up", (total, sizes, shares) => {
    expect(sharesOf(total, sizes)).toEqual(shares);
  });

  it("is shared token by token and dollar by dollar, and a cost that is not known stays so", () => {
    const tokens = { input: 100, output: 11, cacheRead: 1000, cacheWrite: 0 };
    expect(shareSpent({ tokens, costUsd: 2 }, [30, 10])).toEqual([
      { tokens: { input: 75, output: 8, cacheRead: 750, cacheWrite: 0 }, costUsd: 1.5 },
      { tokens: { input: 25, output: 3, cacheRead: 250, cacheWrite: 0 }, costUsd: 0.5 },
    ]);
    expect(shareSpent({ tokens, costUsd: null }, [1, 1]).map(({ costUsd }) => costUsd)).toEqual([null, null]);
  });
});
