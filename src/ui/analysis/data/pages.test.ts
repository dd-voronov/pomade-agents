import { describe, expect, it } from "vitest";

import type { GraphPage } from "../../../shared/graph-page.ts";
import { readPages, withNextPage, type AskPage } from "./pages.ts";

type Page = GraphPage & { items: number[] };

/** A list of `length` in pages of two; `moves`: at which questions, counted from 1, the list has just become another one. */
function list(length: number, moves: number[] = []): { ask: AskPage<Page>; asked: () => number } {
  let asked = 0;
  let version = 0;
  return {
    asked: () => asked,
    ask: (after) => {
      asked += 1;
      if (moves.includes(asked)) version += 1;
      const [of, from] = after === undefined ? [version, 0] : after.split(":").map(Number);
      const startedOver = of !== version;
      const start = startedOver ? 0 : (from ?? 0);
      const items = Array.from({ length: Math.min(2, length - start) }, (_, i) => version * 100 + start + i);
      return Promise.resolve({ items, startedOver, next: start + 2 < length ? `${version}:${start + 2}` : null });
    },
  };
}
const items = (pages: readonly Page[]): number[] => pages.flatMap((page) => page.items);

describe("readPages", () => {
  it("reads as many pages as wanted, or as there are, and always one", async () => {
    expect(items(await readPages(list(5).ask, 2))).toEqual([0, 1, 2, 3]);
    expect(items(await readPages(list(5).ask, 9))).toEqual([0, 1, 2, 3, 4]);
    expect(items(await readPages(list(5).ask, 0))).toEqual([0, 1]);
    expect(items(await readPages(list(0).ask, 1))).toEqual([]);
  });

  it("begins again when the list changes under it, so that no page is of another list", async () => {
    expect(items(await readPages(list(6, [3]).ask, 3))).toEqual([100, 101, 102, 103, 104, 105]);
  });

  it("ends with a list that never stops changing", async () => {
    const restless = list(6, Array.from({ length: 50 }, (_, i) => i + 1));
    expect(await readPages(restless.ask, 3)).toHaveLength(1);
    expect(restless.asked()).toBeLessThan(10);
  });
});

describe("withNextPage", () => {
  it("adds one page with one question, and nothing after the last", async () => {
    const { ask, asked } = list(4);
    const one = await readPages(ask, 1);
    const two = await withNextPage(ask, one);
    expect([items(two), asked()]).toEqual([[0, 1, 2, 3], 2]);
    expect([items(await withNextPage(ask, two)), asked()]).toEqual([[0, 1, 2, 3], 2]);
  });

  it("reads all of them again when the list is another one", async () => {
    const { ask } = list(6, [2]);
    expect(items(await withNextPage(ask, await readPages(ask, 1)))).toEqual([100, 101, 102, 103]);
  });
});
