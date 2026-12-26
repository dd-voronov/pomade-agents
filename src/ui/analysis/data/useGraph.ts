// Looking through the knowledge graph (docs/contracts/knowledge-graph.md "Looking through the knowledge graph"): what was added lately and a search, page by
// page, and one node with its neighbours. All follow `graph.changed` and `analysis.changed`.

import { useMemo } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { isGraphFound, isGraphLately, isGraphNodeAnswer } from "../../../shared/analysis-answers.ts";
import { ANALYSIS_CHANGED_EVENT } from "../../../shared/analysis-runs.ts";
import {
  GRAPH_CHANGED_EVENT,
  GRAPH_LATELY_METHOD,
  GRAPH_NODE_METHOD,
  GRAPH_SEARCH_METHOD,
  type GraphFound,
  type GraphLately,
  type GraphLatelyParams,
  type GraphNodeAnswer,
  type GraphNodeParams,
  type GraphSearchParams,
} from "../../../shared/graph-page.ts";
import { useAnswer, type Answer, type Asked } from "../../core/useAnswer.ts";
import { usePages, type AskedPages, type Pages } from "./usePages.ts";
import { useSame } from "./useSame.ts";

/** The pieces, or the groups with `by`, that were added or changed last. `null`: nothing is asked. */
export function useGraphLately(host: HostClient, params: Omit<GraphLatelyParams, "after"> | null): Pages<GraphLately> {
  const same = useSame(params);
  const asked = useMemo<AskedPages<GraphLately> | null>(() => (same === null ? null : { method: GRAPH_LATELY_METHOD, params: same, isAnswer: isGraphLately }), [same]);
  return usePages(host, asked);
}

/** What matches words and filters. `null`: nothing is asked. */
export function useGraphSearch(host: HostClient, params: Omit<GraphSearchParams, "after"> | null): Pages<GraphFound> {
  const same = useSame(params);
  const asked = useMemo<AskedPages<GraphFound> | null>(() => (same === null ? null : { method: GRAPH_SEARCH_METHOD, params: same, isAnswer: isGraphFound }), [same]);
  return usePages(host, asked);
}

/** A piece, a topic or a session of the graph with its neighbours. `null`: nothing is asked. */
export function useGraphNode(host: HostClient, params: GraphNodeParams | null): Answer<GraphNodeAnswer> {
  const same = useSame(params);
  const asked = useMemo<Asked<GraphNodeAnswer> | null>(
    () => (same === null ? null : { method: GRAPH_NODE_METHOD, params: same, isAnswer: isGraphNodeAnswer, events: [GRAPH_CHANGED_EVENT, ANALYSIS_CHANGED_EVENT] }),
    [same],
  );
  return useAnswer(host, asked);
}
