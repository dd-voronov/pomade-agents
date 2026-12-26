// What an agent took for several works, told of each: by their sizes, for nobody can say which of its words were for which.

import type { TokenTotals } from "../../../shared/sessions.ts";
import type { Spent } from "../../../shared/usage-by-day.ts";

/** `total` in whole parts that add up to it, by `sizes`; without sizes all alike. */
export function sharesOf(total: number, sizes: readonly number[]): number[] {
  const all = sizes.reduce((sum, size) => sum + size, 0);
  let before = 0;
  let upTo = 0;
  return sizes.map((size, i) => {
    upTo += size;
    const through = Math.round(total * (all > 0 ? upTo / all : (i + 1) / sizes.length));
    const share = through - before;
    before = through;
    return share;
  });
}

export function shareSpent({ tokens, costUsd }: Spent, sizes: readonly number[]): Spent[] {
  const all = sizes.reduce((sum, size) => sum + size, 0);
  const byKind = (Object.keys(tokens) as (keyof TokenTotals)[]).map((kind) => [kind, sharesOf(tokens[kind], sizes)] as const);
  return sizes.map((size, i) => ({
    tokens: Object.fromEntries(byKind.map(([kind, shares]) => [kind, shares[i] ?? 0])) as TokenTotals,
    costUsd: costUsd === null ? null : costUsd * (all > 0 ? size / all : 1 / sizes.length),
  }));
}
