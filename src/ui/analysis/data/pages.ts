// A list read page by page (`GraphPage`): how its first pages are read again after a change, and how the next one is added.

import type { GraphPage } from "../../../shared/graph-page.ts";

export type AskPage<P extends GraphPage> = (after: string | undefined) => Promise<P>;

/** While the list keeps changing under the reader, this often from its beginning; then what there is. */
const STARTS_MAX = 5;

/** The first `wanted` pages, or as many as there are; at least one. A list that changed meanwhile is read from its beginning again, so that
 *  the pages belong together. */
export async function readPages<P extends GraphPage>(ask: AskPage<P>, wanted: number): Promise<P[]> {
  let pages: P[] = [await ask(undefined)];
  let starts = 1;
  for (let next = pages[0]?.next ?? null; next !== null && pages.length < wanted; next = pages.at(-1)?.next ?? null) {
    const page = await ask(next);
    if (!page.startedOver) pages = [...pages, page];
    else {
      pages = [page];
      if (++starts > STARTS_MAX) break;
    }
  }
  return pages;
}

/** `pages` with the next one; read again as far as that when the list is another one by now. */
export async function withNextPage<P extends GraphPage>(ask: AskPage<P>, pages: readonly P[]): Promise<P[]> {
  const next = pages.at(-1)?.next ?? null;
  if (next === null) return [...pages];
  const page = await ask(next);
  return page.startedOver ? readPages(ask, pages.length + 1) : [...pages, page];
}
