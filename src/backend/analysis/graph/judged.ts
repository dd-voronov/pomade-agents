// What the user says of signals that are in the graph: which of two that contradict each other holds, and that one is wrong. Like every
// change it adds and marks, and takes nothing out.

import type { Change } from "./folder.ts";
import type { Checked } from "./hand-in.ts";
import { edgeKey, lineFor, linksFrom, linksTo, type Graph, type GraphEdge, type SignalNode } from "./shape.ts";

const CONTRADICTS = "contradicts";
const SUPERSEDES = "supersedes";

const signalOf = (graph: Graph, id: string): SignalNode | null => {
  const node = graph.nodes.get(id);
  return node?.class === "signal" ? node : null;
};

/** The pairs that contradict each other while both hold, neither replaced nor disputed, each once; in the file's order. */
export function openContradictions(graph: Graph): [SignalNode, SignalNode][] {
  const seen = new Set<string>();
  return graph.edges.flatMap(({ from, to, rel }): [SignalNode, SignalNode][] => {
    if (rel !== CONTRADICTS || from === to) return [];
    const key = [from, to].sort().join(" ");
    const [a, b] = [signalOf(graph, from), signalOf(graph, to)];
    if (seen.has(key) || a === null || b === null || a.status !== "active" || b.status !== "active") return [];
    seen.add(key);
    return [[a, b]];
  });
}

function changeOf(graph: Graph, nodes: readonly SignalNode[], edges: readonly GraphEdge[] = []): Change | null {
  const changed = new Map(nodes.flatMap((node) => {
    const line = graph.lineOf.get(node.id);
    return line === undefined ? [] : [[line, lineFor(node)] as const];
  }));
  return nodes.length + edges.length === 0 ? null : { before: graph, changed, addedNodes: [], addedEdges: edges.map(lineFor), nodes };
}

/** `holds` replaces `gives` way: of a pair that contradicts each other. Done already, it changes nothing (`null`). */
export function planSettling(graph: Graph, holds: string, gives: string): Checked<Change | null> {
  const [winner, loser] = [signalOf(graph, holds), signalOf(graph, gives)];
  const missing = [winner === null ? holds : null, loser === null ? gives : null].filter((id) => id !== null);
  if (winner === null || loser === null) return { ok: false, problems: missing.map((id) => `the graph has no signal ${id}`) };
  const says = (from: string, rel: string, to: string): boolean => linksFrom(graph, from).some((link) => link.rel === rel && link.to === to);
  if (says(holds, SUPERSEDES, gives)) return { ok: true, value: null };
  if (holds === gives || !(says(holds, CONTRADICTS, gives) || says(gives, CONTRADICTS, holds))) return { ok: false, problems: [`${holds} and ${gives} do not contradict each other`] };
  const gone = [winner, loser].find(({ status }) => status === "superseded");
  if (gone !== undefined) {
    const by = linksTo(graph, gone.id).find(({ rel }) => rel === SUPERSEDES);
    return { ok: false, problems: [`${gone.id} was replaced already${by === undefined ? "" : ` by ${by.from}`}`] };
  }
  const edge: GraphEdge = { from: holds, to: gives, rel: SUPERSEDES, evidence: null };
  const edges = linksFrom(graph, holds).some((link) => edgeKey(link) === edgeKey(edge)) ? [] : [edge];
  // Who says that it holds takes back that it is wrong.
  return { ok: true, value: changeOf(graph, [...(winner.status === "disputed" ? [{ ...winner, status: "active" as const }] : []), { ...loser, status: "superseded" }], edges) };
}

/** Mark a signal as disputed, or take that back. One that was replaced stays so: it is out of use already. */
export function planDispute(graph: Graph, id: string, disputed: boolean): Checked<Change | null> {
  const signal = signalOf(graph, id);
  if (signal === null) return { ok: false, problems: [`the graph has no signal ${id}`] };
  const status = disputed ? "disputed" : "active";
  return { ok: true, value: signal.status === "superseded" || signal.status === status ? null : changeOf(graph, [{ ...signal, status }]) };
}
