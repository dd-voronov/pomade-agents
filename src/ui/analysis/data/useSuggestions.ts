// The suggestions for the user's documents and what the user makes of them (docs/contracts/analysis.md "Suggestions"). A change resolves the
// suggestion after it and rejects with the backend's reason; the list follows by itself.

import { useMemo } from "react";
import type { HostClient, JsonValue } from "pomade-kit/sdk";

import { isForAgent, isSuggestion, isSuggestions } from "../../../shared/analysis-answers.ts";
import { ANALYSIS_CHANGED_EVENT } from "../../../shared/analysis-runs.ts";
import {
  SUGGESTIONS_FOR_AGENT_METHOD,
  SUGGESTIONS_METHOD,
  SUGGESTION_ACCEPT_METHOD,
  SUGGESTION_APPLY_METHOD,
  SUGGESTION_METHOD,
  SUGGESTION_REFUSE_METHOD,
  SUGGESTION_TAKE_BACK_METHOD,
  type ForAgent,
  type RefuseParams,
  type Suggestion,
  type Suggestions,
} from "../../../shared/suggestions.ts";
import { callOwn, useAnswer, type Answer, type Asked } from "../../core/useAnswer.ts";

/** As many as the backend gives at once: the page counts and filters them itself. */
const ALL = 5000;

const SUGGESTIONS: Asked<Suggestions> = { method: SUGGESTIONS_METHOD, params: { limit: ALL }, isAnswer: isSuggestions, events: [ANALYSIS_CHANGED_EVENT] };

/** All of them, of every state and project, the newest first. */
export const useSuggestions = (host: HostClient): Answer<Suggestions> => useAnswer(host, SUGGESTIONS);

/** One with its reasons, proof and steps; `null`: nothing is asked. */
export function useSuggestion(host: HostClient, id: number | null): Answer<Suggestion> {
  const asked = useMemo<Asked<Suggestion> | null>(() => (id === null ? null : { method: SUGGESTION_METHOD, params: { id }, isAnswer: isSuggestion, events: [ANALYSIS_CHANGED_EVENT] }), [id]);
  return useAnswer(host, asked);
}

export interface SuggestionSteps {
  /** `text`: the user's own wording. */
  accept: (id: number, text?: string) => Promise<Suggestion>;
  /** With a reason, or because the documents say it already. */
  refuse: (params: RefuseParams) => Promise<Suggestion>;
  /** A document has it now. */
  apply: (id: number) => Promise<Suggestion>;
  /** Undoes the last step: what Undo does after each of the others. */
  takeBack: (id: number) => Promise<Suggestion>;
  /** The accepted ones that are not applied yet, as one text for an agent; `null`: those for everywhere. */
  forAgent: (project: string | null) => Promise<ForAgent>;
}

export function useSuggestionSteps(host: HostClient): SuggestionSteps {
  return useMemo(() => {
    const step = (method: string, params: JsonValue): Promise<Suggestion> => callOwn(host, method, params, isSuggestion);
    return {
      accept: (id, text) => step(SUGGESTION_ACCEPT_METHOD, text === undefined ? { id } : { id, text }),
      refuse: (params) => step(SUGGESTION_REFUSE_METHOD, params),
      apply: (id) => step(SUGGESTION_APPLY_METHOD, { id }),
      takeBack: (id) => step(SUGGESTION_TAKE_BACK_METHOD, { id }),
      forAgent: (project) => callOwn(host, SUGGESTIONS_FOR_AGENT_METHOD, { project }, isForAgent),
    };
  }, [host]);
}
