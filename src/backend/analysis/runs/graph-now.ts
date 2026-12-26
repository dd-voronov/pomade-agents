// What the graph has now of the finds that went into it: how often each was said, and what it replaced or contradicts, in its words.

import type { FindInGraph, KnowledgeFind } from "../../../shared/analysis-runs.ts";
import type { KnowledgeGraph } from "../graph/graph.ts";

export type GraphNow = (find: Pick<KnowledgeFind, "signal" | "target">) => Promise<FindInGraph | null>;

/** `null`: the graph cannot be read, and what is known without it is told all the same. */
export async function graphNow(graph: Pick<KnowledgeGraph, "node" | "contradictions">): Promise<GraphNow | null> {
  let open: Set<string>;
  try {
    open = new Set((await graph.contradictions()).flatMap(([a, b]) => [`${a.id} ${b.id}`, `${b.id} ${a.id}`]));
  } catch {
    return null;
  }
  const signalOf = async (id: string | null) => {
    const node = id === null ? undefined : (await graph.node(id))?.node;
    return node?.class === "signal" ? node : null;
  };
  return async ({ signal, target }) => {
    const [its, other] = [await signalOf(signal), await signalOf(target)];
    if (its === null) return null;
    return {
      recurrence: its.recurrence,
      status: its.status,
      other: other === null || other.id === its.id ? null : { id: other.id, text: other.value },
      open: other !== null && open.has(`${its.id} ${other.id}`),
    };
  };
}
