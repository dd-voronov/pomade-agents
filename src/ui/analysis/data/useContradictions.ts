// The pairs of pieces in the graph that contradict each other and wait for the user's word (docs/contracts/analysis.md "Analysis runs").

import { useCallback, useMemo, useState } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { isContradictions, isSettled } from "../../../shared/analysis-answers.ts";
import { ANALYSIS_CHANGED_EVENT, ANALYSIS_CONTRADICTIONS_METHOD, ANALYSIS_SETTLE_METHOD, type Contradictions, type SettleParams } from "../../../shared/analysis-runs.ts";
import { GRAPH_CHANGED_EVENT } from "../../../shared/graph-page.ts";
import { callOwn, useAnswer, type Answer, type Asked } from "../../core/useAnswer.ts";

const CONTRADICTIONS: Asked<Contradictions> = { method: ANALYSIS_CONTRADICTIONS_METHOD, isAnswer: isContradictions, events: [ANALYSIS_CHANGED_EVENT, GRAPH_CHANGED_EVENT] };

/** Another tool may be writing the graph, which is waited for. */
const SETTLE_TIMEOUT_MS = 30_000;

export interface ContradictionsAnswer extends Pick<Answer<Contradictions>, "value" | "problem"> {
  /** Say which of a pair holds, or that both do, or take the latter back (`undo`). A settled pair is gone at once; it comes back when this rejects,
   *  with the backend's reason. */
  settle: (params: SettleParams) => Promise<void>;
}

const keyOf = (a: string, b: string): string => [a, b].sort().join(" ");
const without = (all: Contradictions, gone: ReadonlySet<string>): Contradictions => (gone.size === 0 ? all : { ...all, pairs: all.pairs.filter(([a, b]) => !gone.has(keyOf(a.id, b.id))) });

export function useContradictions(host: HostClient): ContradictionsAnswer {
  const { value, problem, change } = useAnswer(host, CONTRADICTIONS);
  /** On their way: whatever is answered meanwhile still has them. */
  const [settling, setSettling] = useState<ReadonlySet<string>>(new Set());
  const settle = useCallback<ContradictionsAnswer["settle"]>(
    async (params) => {
      const call = async (): Promise<null> => {
        await callOwn(host, ANALYSIS_SETTLE_METHOD, params, isSettled, SETTLE_TIMEOUT_MS);
        return null;
      };
      if ("both" in params && params.undo === true) return change(call);
      const key = "both" in params ? keyOf(...params.both) : keyOf(params.holds, params.gives);
      setSettling((was) => new Set([...was, key]));
      try {
        await change(call);
        void change(() => Promise.resolve(null), (now) => without(now, new Set([key])));
      } finally {
        setSettling((was) => new Set([...was].filter((one) => one !== key)));
      }
    },
    [host, change],
  );
  return { value: useMemo(() => (value === null ? null : without(value, settling)), [value, settling]), problem, settle };
}
