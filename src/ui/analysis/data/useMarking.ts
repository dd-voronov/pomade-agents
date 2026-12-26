// The results of a session with the user's marks on them. A mark shows at once and holds until the backend has it: marking writes the graph
// first, which is told of as a change, so an answer that comes meanwhile does not know the mark yet.

import { useCallback, useMemo, useRef, useState } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { isAnalysisResults } from "../../../shared/analysis-answers.ts";
import { ANALYSIS_RESULTS_METHOD, type AnalysisResults, type Mark, type SourceRef } from "../../../shared/analysis-runs.ts";
import { callOwn } from "../../core/useAnswer.ts";
import { useMark, useResults } from "../data/useResults.ts";
import { withMark, type Marking } from "./results-model.ts";

export interface MarkedResults {
  value: AnalysisResults | null;
  problem: unknown;
  /** `mark`: `null` takes it back. Rejects with the backend's reason, and the find is as it was. */
  mark: (marking: Marking) => Promise<void>;
}

/** `null`: nothing is asked. */
export function useMarkedResults(host: HostClient, source: SourceRef | null): MarkedResults {
  const { value, problem, change } = useResults(host, source);
  const send = useMark(host);
  const [held, setHeld] = useState<readonly Marking[]>([]);
  const going = useRef(0);

  const mark = useCallback(
    async (marking: Marking) => {
      const { kind, id, mark: now } = marking;
      going.current += 1;
      setHeld((all) => [...all, marking]);
      let failed = true;
      try {
        await change(async () => {
          await send({ kind, id, wrong: now !== null, ...(now === null || now.note === null ? {} : { note: now.note }) });
          failed = false;
          return source === null ? null : callOwn(host, ANALYSIS_RESULTS_METHOD, { kind: source.kind, id: source.id }, isAnalysisResults).catch(() => null);
        });
      } finally {
        going.current -= 1;
        const last = going.current === 0;
        // The answer after the last one has them all.
        setHeld((all) => (last ? [] : failed ? all.filter((one) => one !== marking) : all));
      }
    },
    [change, host, send, source],
  );
  const shown = useMemo(() => (value === null ? null : held.reduce(withMark, value)), [value, held]);
  return { value: shown, problem, mark };
}

export const markNow = (note: string): Mark => ({ note: note === "" ? null : note, markedAt: new Date().toISOString() });
