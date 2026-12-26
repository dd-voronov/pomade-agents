// The user's mark "wrong" on a find or a piece of the graph. It shows at once, over every answer until the backend has it (`useAnswer`): marking writes
// the graph first, which is told of as a change, so an answer that comes meanwhile does not know the mark yet.

import { useCallback } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { isMarked } from "../../../shared/analysis-answers.ts";
import { ANALYSIS_MARK_METHOD, type AnalysisResults, type Mark, type MarkParams } from "../../../shared/analysis-runs.ts";
import type { GraphNodeAnswer } from "../../../shared/graph-page.ts";
import { callOwn, type Answer } from "../../core/useAnswer.ts";
import type { ShowToast } from "../../core/useToast.ts";
import { refusalOf } from "../parts/problem.ts";

/** Another tool may hold the graph. */
const MARK_TIMEOUT_MS = 30_000;

export type Marked = Pick<MarkParams, "kind" | "id">;
/** `mark`: `null` takes it back; `before`: what stood there, for Undo. A toast tells what became of it. */
export type MarkIt = (what: Marked, mark: Mark | null, before: Mark | null) => void;

/** `lay` puts a mark into the answer the page shows. */
export function useMarking<T>(host: HostClient, change: Answer<T>["change"], lay: (now: T, what: Marked, mark: Mark | null) => T, show: ShowToast): MarkIt {
  return useCallback(
    (what, mark, before) => {
      const set = (to: Mark | null, from: Mark | null): void => {
        const params: MarkParams = { ...what, wrong: to !== null, ...(to === null || to.note === null ? {} : { note: to.note }) };
        const done = to === null ? "The mark is taken back" : what.kind === "language" ? "Marked as wrong" : "Marked as wrong. Search leaves it out now, for agents too";
        change(
          () => callOwn(host, ANALYSIS_MARK_METHOD, params, isMarked, MARK_TIMEOUT_MS).then(() => null),
          (now) => lay(now, what, to),
        ).then(
          () => show(done, () => set(from, to)),
          (err: unknown) => {
            const { text, title } = refusalOf(err, to === null ? "The mark was not taken back." : "It was not marked.");
            show(text, null, title);
          },
        );
      };
      set(mark, before);
    },
    [host, change, lay, show],
  );
}

/** A piece of the graph is marked, whichever find says it. */
export function markedResults(results: AnalysisResults, { kind, id }: Marked, mark: Mark | null): AnalysisResults {
  if (kind === "language") return { ...results, language: results.language.map((find) => (find.id === id ? { ...find, mark } : find)) };
  const signal = results.knowledge.find((find) => find.id === id)?.signal ?? null;
  return { ...results, knowledge: results.knowledge.map((find) => (find.id === id || (signal !== null && find.signal === signal) ? { ...find, mark } : find)) };
}

/** A piece that was replaced keeps that status; only its mark tells. */
export function markedNode(answer: GraphNodeAnswer, { id }: Marked, mark: Mark | null): GraphNodeAnswer {
  const { node } = answer;
  if (node?.kind !== "signal" || node.id !== id) return answer;
  return { ...answer, node: { ...node, mark, status: node.status === "superseded" ? node.status : mark === null ? "active" : "disputed" } };
}
