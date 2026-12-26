// A paged list of the graph, kept current: one page at first, `more` adds the next. After a change as many pages are read again as show.

import { useCallback, useMemo, useRef, useState } from "react";
import type { HostClient, JsonValue } from "pomade-kit/sdk";

import { ANALYSIS_CHANGED_EVENT } from "../../../shared/analysis-runs.ts";
import { GRAPH_CHANGED_EVENT, type GraphPage } from "../../../shared/graph-page.ts";
import { callOwn, useSource, type Source } from "../../core/useAnswer.ts";
import { readPages, withNextPage, type AskPage } from "./pages.ts";

/** The same object on every render as long as it is the same list. */
export interface AskedPages<P extends GraphPage> {
  method: string;
  /** Without `after`. */
  params: { [key: string]: JsonValue };
  isAnswer: (value: unknown) => value is P;
}

export interface Pages<P> {
  /** `null` until the first page. While another list is read, the pages of the one before: `current` is false. */
  pages: readonly P[] | null;
  current: boolean;
  problem: unknown;
  /** Reads the next page; `null`: there is none. */
  more: (() => void) | null;
  /** The next page is on its way. */
  loading: boolean;
}

/** `null`: nothing is asked. */
export function usePages<P extends GraphPage>(host: HostClient, asked: AskedPages<P> | null): Pages<P> {
  /** How many pages to read again, by the list they are of. */
  const shown = useRef<{ of: object | null; count: number }>({ of: null, count: 1 });
  const [loading, setLoading] = useState<object | null>(null);

  const ask = useMemo<AskPage<P> | null>(
    () => (asked === null ? null : (after) => callOwn(host, asked.method, after === undefined ? asked.params : { ...asked.params, after }, asked.isAnswer)),
    [host, asked],
  );
  const source = useMemo<Source<P[]> | null>(
    () => (ask === null ? null : { ask: () => readPages(ask, shown.current.of === ask ? shown.current.count : 1), events: [GRAPH_CHANGED_EVENT, ANALYSIS_CHANGED_EVENT], keep: true }),
    [ask],
  );
  const { value, current, problem, change } = useSource(host, source);

  const add = useCallback(() => {
    if (ask === null || value === null) return;
    setLoading(ask);
    change(async () => {
      const pages = await withNextPage(ask, value);
      shown.current = { of: ask, count: pages.length };
      return pages;
    })
      // The pages that show stay, and the list is asked for again (`useSource`), which tells the problem.
      .catch(() => undefined)
      .finally(() => setLoading((now) => (now === ask ? null : now)));
  }, [ask, value, change]);

  const next = current && value?.at(-1)?.next != null;
  return { pages: value, current, problem, more: next && loading !== ask ? add : null, loading: loading !== null && loading === ask };
}
