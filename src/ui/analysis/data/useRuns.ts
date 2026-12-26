// The runs of the analysis and what is read by them (docs/contracts/analysis.md "Analysis runs", "Starting an analysis", "Language"): the list, the
// documents the user dropped, and what the user starts. What is started rejects with the backend's reason; the lists follow by themselves.

import { useMemo } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { isAddDocumentResult, isAnalysisList, isAsked, isDocumentTold, isDocumentsTold, isRunNowAnswer } from "../../../shared/analysis-answers.ts";
import {
  ANALYSIS_ASK_METHOD,
  ANALYSIS_CHANGED_EVENT,
  ANALYSIS_LIST_METHOD,
  ANALYSIS_RETRY_METHOD,
  type AnalysisList,
  type AnalysisListParams,
  type AskParams,
  type Asked as Outcome,
} from "../../../shared/analysis-runs.ts";
import { ANALYSIS_AGAIN_METHOD, ANALYSIS_RUN_METHOD, type RunNowAnswer, type RunNowParams } from "../../../shared/analysis-starting.ts";
import {
  ANALYSIS_ADD_DOCUMENT_METHOD,
  ANALYSIS_DOCUMENTS_METHOD,
  ANALYSIS_SET_DOCUMENT_METHOD,
  type AddDocumentParams,
  type AddDocumentResult,
  type DocumentTold,
  type DocumentsTold,
  type SetDocumentParams,
} from "../../../shared/language.ts";
import { callOwn, useAnswer, type Answer, type Asked } from "../../core/useAnswer.ts";
import { useSame } from "./useSame.ts";

/** `params`: the states wanted and how many. The totals count all. While another list is read, the one before stays (`current`). */
export function useRuns(host: HostClient, params: AnalysisListParams): Answer<AnalysisList> {
  const same = useSame(params);
  const asked = useMemo<Asked<AnalysisList>>(() => ({ method: ANALYSIS_LIST_METHOD, params: same, isAnswer: isAnalysisList, events: [ANALYSIS_CHANGED_EVENT], keep: true }), [same]);
  return useAnswer(host, asked);
}

const DOCUMENTS: Asked<DocumentsTold> = { method: ANALYSIS_DOCUMENTS_METHOD, isAnswer: isDocumentsTold, events: [ANALYSIS_CHANGED_EVENT] };
export const useDocuments = (host: HostClient): Answer<DocumentsTold> => useAnswer(host, DOCUMENTS);

/** The background part that runs the agent may have to be started first. */
const RUN_TIMEOUT_MS = 30_000;
/** A document may be large. */
const ADD_TIMEOUT_MS = 30_000;

export interface RunSteps {
  /** Starts an agent that leads a run, with no tab. */
  runNow: (params: RunNowParams) => Promise<RunNowAnswer>;
  /** Read these in the next run, whether they are due or not. */
  ask: (params: AskParams) => Promise<Outcome>;
  /** Try once more what failed. */
  retry: (params: AskParams) => Promise<Outcome>;
  /** Read these from their beginning in the next run. */
  again: (params: AskParams) => Promise<Outcome>;
  addDocument: (params: AddDocumentParams) => Promise<AddDocumentResult>;
  /** For whom a document was, and in what situation. */
  setDocument: (params: SetDocumentParams) => Promise<DocumentTold>;
}

export function useRunSteps(host: HostClient): RunSteps {
  return useMemo(
    () => ({
      runNow: (params) => callOwn(host, ANALYSIS_RUN_METHOD, params, isRunNowAnswer, RUN_TIMEOUT_MS),
      ask: (params) => callOwn(host, ANALYSIS_ASK_METHOD, params, isAsked),
      retry: (params) => callOwn(host, ANALYSIS_RETRY_METHOD, params, isAsked),
      again: (params) => callOwn(host, ANALYSIS_AGAIN_METHOD, params, isAsked),
      addDocument: (params) => callOwn(host, ANALYSIS_ADD_DOCUMENT_METHOD, params, isAddDocumentResult, ADD_TIMEOUT_MS),
      setDocument: (params) => callOwn(host, ANALYSIS_SET_DOCUMENT_METHOD, params, isDocumentTold),
    }),
    [host],
  );
}
