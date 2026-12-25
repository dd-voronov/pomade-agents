// What the user says of signals that are in the graph: which of two that contradict each other holds, and that one is wrong. Like every
// change it adds and marks, and takes nothing out.

import type { Change } from "./folder.ts";
import type { Checked } from "./hand-in.ts";
import { bothHold, edgeKey, isObject, lineFor, linksFrom, linksTo, withBothHold, type Graph, type GraphEdge, type SignalNode } from "./shape.ts";

const CONTRADICTS = "contradicts";
const SUPERSEDES = "supersedes";

const signalOf = (graph: Graph, id: string): SignalNode | null => {
  const node = graph.nodes.get(id);
  return node?.class === "signal" ? node : null;
};

const pairOf = (a: string, b: string): string => [a, b].sort().join(" ");

/** The pairs that contradict each other while both are active, but for those of which the user said that both hold; each once, in the file's order. */
export function openContradictions(graph: Graph): [SignalNode, SignalNode][] {
  const seen = new Set(graph.edges.flatMap((edge) => (edge.rel === CONTRADICTS && bothHold(edge) ? [pairOf(edge.from, edge.to)] : [])));
  return graph.edges.flatMap(({ from, to, rel }): [SignalNode, SignalNode][] => {
    if (rel !== CONTRADICTS || from === to) return [];
    const key = pairOf(from, to);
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

/** Two that contradict each other both hold, or (`both`: false) the question is open again. Both stay as they are; the links between them say so, and
 *  stay in the graph: nobody adds them anew. */
export function planBothHold(graph: Graph, [a, b]: readonly [string, string], both: boolean): Checked<Change | null> {
  const missing = [a, b].filter((id) => signalOf(graph, id) === null);
  if (missing.length > 0) return { ok: false, problems: missing.map((id) => `the graph has no signal ${id}`) };
  const changedEdges = new Map<number, string>();
  let found = false;
  for (const [at, line] of graph.edgeLines.entries()) {
    if (!line.includes(a) || !line.includes(b)) continue;
    const edge: unknown = JSON.parse(line);
    if (!isObject(edge) || edge.rel !== CONTRADICTS || a === b || pairOf(String(edge.from), String(edge.to)) !== pairOf(a, b)) continue;
    found = true;
    const link = edge as unknown as GraphEdge;
    if (bothHold(link) !== both) changedEdges.set(at, lineFor(withBothHold(link, both)));
  }
  if (!found) return { ok: false, problems: [`${a} and ${b} do not contradict each other`] };
  return { ok: true, value: changedEdges.size === 0 ? null : { before: graph, changed: new Map(), addedNodes: [], changedEdges, addedEdges: [], nodes: [] } };
}

/** Mark a signal as disputed, or take that back. One that was replaced stays so: it is out of use already. */
export function planDispute(graph: Graph, id: string, disputed: boolean): Checked<Change | null> {
  const signal = signalOf(graph, id);
  if (signal === null) return { ok: false, problems: [`the graph has no signal ${id}`] };
  const status = disputed ? "disputed" : "active";
  return { ok: true, value: signal.status === "superseded" || signal.status === status ? null : changeOf(graph, [{ ...signal, status }]) };
}
