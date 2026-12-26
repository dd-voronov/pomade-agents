// How much waits for the user's decision: suggestions nobody decided on, and contradictions in the graph. The bar shows it beside Suggestions.

import type { HostClient } from "pomade-kit/sdk";

import { isContradictions, isSuggestions } from "../../../shared/analysis-answers.ts";
import { ANALYSIS_CHANGED_EVENT, ANALYSIS_CONTRADICTIONS_METHOD, type Contradictions } from "../../../shared/analysis-runs.ts";
import { GRAPH_CHANGED_EVENT } from "../../../shared/graph-page.ts";
import { SUGGESTIONS_METHOD, type Suggestions } from "../../../shared/suggestions.ts";
import { useAnswer, type Asked } from "../../core/useAnswer.ts";
import { decisions } from "./decisions.ts";

/** Only the totals are wanted. */
const TOTALS: Asked<Suggestions> = { method: SUGGESTIONS_METHOD, params: { limit: 1 }, isAnswer: isSuggestions, events: [ANALYSIS_CHANGED_EVENT] };
const PAIRS: Asked<Contradictions> = { method: ANALYSIS_CONTRADICTIONS_METHOD, isAnswer: isContradictions, events: [ANALYSIS_CHANGED_EVENT, GRAPH_CHANGED_EVENT] };

/** `null`: neither is known. */
export function useDecisions(host: HostClient): number | null {
  const suggestions = useAnswer(host, TOTALS).value;
  const contradictions = useAnswer(host, PAIRS).value;
  return decisions(suggestions?.totals.new ?? null, contradictions?.pairs.length ?? null);
}
