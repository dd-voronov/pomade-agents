// All that came of one source, a session or a document (docs/contracts/analysis.md "Analysis runs").

import { useMemo } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { isAnalysisResults } from "../../../shared/analysis-answers.ts";
import { ANALYSIS_CHANGED_EVENT, ANALYSIS_RESULTS_METHOD, type AnalysisResults, type SourceRef } from "../../../shared/analysis-runs.ts";
import { useAnswer, type Answer, type Asked } from "../../core/useAnswer.ts";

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
