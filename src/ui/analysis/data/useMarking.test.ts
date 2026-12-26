import { describe, expect, it } from "vitest";

import type { AnalysisResults, Mark } from "../../../shared/analysis-runs.ts";
import type { GraphNodeAnswer } from "../../../shared/graph-page.ts";
import { markedNode, markedResults } from "./useMarking.ts";

const MARK: Mark = { note: "No", markedAt: "2026-12-14T09:00:00.000Z" };

describe("a mark", () => {
  it("is on every find that says the same piece, and on one language find", () => {
    const find = (id: number, signal: string | null): object => ({ id, signal, mark: null });
    const results = { knowledge: [find(1, "sig-1"), find(2, "sig-1"), find(3, "sig-3"), find(4, null), find(5, null)], language: [find(1, null), find(2, null)] } as unknown as AnalysisResults;
    const marks = (all: readonly { mark: Mark | null }[]): boolean[] => all.map(({ mark }) => mark !== null);
    expect(marks(markedResults(results, { kind: "knowledge", id: 1 }, MARK).knowledge)).toEqual([true, true, false, false, false]);
    expect(marks(markedResults(results, { kind: "knowledge", id: 4 }, MARK).knowledge)).toEqual([false, false, false, true, false]);
    expect(marks(markedResults(results, { kind: "language", id: 2 }, MARK).language)).toEqual([false, true]);
  });

  it("changes what a piece of the graph counts as, but not one that was replaced", () => {
    const seen = (status: string, mark: Mark | null = null): GraphNodeAnswer => ({ node: { kind: "signal", id: "sig-1", status, mark } }) as unknown as GraphNodeAnswer;
    const signal = { kind: "signal", id: "sig-1" } as const;
    expect(markedNode(seen("active"), signal, MARK)).toEqual(seen("disputed", MARK));
    expect(markedNode(seen("disputed", MARK), signal, null)).toEqual(seen("active"));
    expect(markedNode(seen("superseded"), signal, MARK)).toEqual(seen("superseded", MARK));
    expect(markedNode(seen("active"), { ...signal, id: "sig-2" }, MARK)).toEqual(seen("active"));
  });
});
