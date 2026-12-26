// The tokens a page shows, "1.2M (884M)": none broken over two lines, and none out of its cell, where a neighbour or the edge would cut it.

import type { Locator } from "@playwright/test";

export const brokenTokens = (page: Locator): Promise<string[]> =>
  page.evaluate((el) =>
    [...el.querySelectorAll('[data-testid="tokens"]')].flatMap((pair) => {
      const cell = pair.parentElement?.getBoundingClientRect();
      // A rectangle for each of its two parts, in one line.
      const parts = [...pair.getClientRects()];
      if (parts.length === 0 || cell === undefined) return [];
      if (new Set(parts.map(({ top }) => Math.round(top))).size > 1) return [`broken: ${pair.textContent}`];
      return parts.some(({ left, right }) => left < cell.left - 1 || right > cell.right + 1) ? [`cut: ${pair.textContent}`] : [];
    }),
  );
