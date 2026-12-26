// All that came of one source, a session or a document (docs/CONTRACTS.md "Analysis runs"), and the user's mark "wrong" on what was found.

import { useCallback, useMemo } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { isAnalysisResults, isMarked } from "../../../shared/analysis-answers.ts";
import {
  ANALYSIS_CHANGED_EVENT,
  ANALYSIS_MARK_METHOD,
  ANALYSIS_RESULTS_METHOD,
  type AnalysisResults,
  type MarkParams,
  type Marked,
  type SourceRef,
} from "../../../shared/analysis-runs.ts";
import { callOwn, useAnswer, type Answer, type Asked } from "../../core/useAnswer.ts";

/** `null`: nothing is asked. */
export function useResults(host: HostClient, source: SourceRef | null): Answer<AnalysisResults> {
  const kind = source?.kind ?? null;
  const id = source?.id ?? null;
  const asked = useMemo<Asked<AnalysisResults> | null>(
    () => (kind === null || id === null ? null : { method: ANALYSIS_RESULTS_METHOD, params: { kind, id }, isAnswer: isAnalysisResults, events: [ANALYSIS_CHANGED_EVENT] }),
    [kind, id],
  );
  return useAnswer(host, asked);
}

/** A mark writes the graph, which another tool may hold. */
const MARK_TIMEOUT_MS = 30_000;

/** Marks a find or a piece of the graph as wrong, or takes the mark back. Rejects with the backend's reason. */
export function useMark(host: HostClient): (params: MarkParams) => Promise<Marked> {
  return useCallback((params) => callOwn(host, ANALYSIS_MARK_METHOD, params, isMarked, MARK_TIMEOUT_MS), [host]);
}
