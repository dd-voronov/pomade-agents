// The pairs of pieces in the graph that contradict each other and wait for the user's word (docs/CONTRACTS.md "Analysis runs").

import { useCallback } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { isContradictions, isSettled } from "../../../shared/analysis-answers.ts";
import { ANALYSIS_CHANGED_EVENT, ANALYSIS_CONTRADICTIONS_METHOD, ANALYSIS_SETTLE_METHOD, type Contradictions, type SettleParams } from "../../../shared/analysis-runs.ts";
import { GRAPH_CHANGED_EVENT } from "../../../shared/graph-page.ts";
import { callOwn, useAnswer, type Answer, type Asked } from "../../core/useAnswer.ts";

const CONTRADICTIONS: Asked<Contradictions> = { method: ANALYSIS_CONTRADICTIONS_METHOD, isAnswer: isContradictions, events: [ANALYSIS_CHANGED_EVENT, GRAPH_CHANGED_EVENT] };

/** Another tool may be writing the graph, which is waited for. */
const SETTLE_TIMEOUT_MS = 30_000;

export interface ContradictionsAnswer extends Pick<Answer<Contradictions>, "value" | "problem"> {
  /** Say which of a pair holds, or that both do, or take the latter back (`undo`). Rejects with the backend's reason. */
  settle: (params: SettleParams) => Promise<void>;
}

export function useContradictions(host: HostClient): ContradictionsAnswer {
  const { value, problem, change } = useAnswer(host, CONTRADICTIONS);
  const settle = useCallback<ContradictionsAnswer["settle"]>(
    (params) =>
      change(async () => {
        await callOwn(host, ANALYSIS_SETTLE_METHOD, params, isSettled, SETTLE_TIMEOUT_MS);
        return null;
      }),
    [host, change],
  );
  return { value, problem, settle };
}
