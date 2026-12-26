// Made-up graphs of any size for the map's tests and its speed: things of several kinds, a few spoken of very often and most seldom, topics that are a part
// of them, sessions, and pieces with about three links each. The same options give the same graph, and a longer one begins with the shorter one's pieces.

import { readGraph, type Graph } from "../shape.ts";
import { edge, signal, textOf } from "../test-rig.ts";
import { chance } from "./numbered.ts";

export interface MadeUp {
  pieces: number;
  seed?: number;
  /** Things that are spoken of often, by kind. */
  often?: Readonly<Record<string, number>>;
  topics?: number;
  /** Pieces a session. */
  session?: number;
  /** One thing linked to half of the pieces, `node-js`. */
  everywhere?: boolean;
  /** The user is linked to half of them. */
  user?: boolean;
  orphans?: number;
}

const OFTEN = { project: 23, app: 12, tool: 40, concept: 8, org: 5, skill: 2, place: 2 };
const TYPES = ["fact", "decision", "preference", "insight", "correction"];
const RELS = ["supports", "supersedes", "contradicts"];
const day = (piece: number): string => new Date(Date.UTC(2026, 0, 1) + Math.floor(piece / 40) * 86_400_000).toISOString().slice(0, 10);

export function madeUpLines({ pieces, seed = 1, often = OFTEN, topics = 150, session = 24, everywhere = true, user = true, orphans = 5 }: MadeUp): { nodes: object[]; edges: object[] } {
  let turn = 0;
  const thing = (id: string, entity_type: string, name: string): object => ({ id, class: "entity", entity_type, name });
  const giants = Object.entries(often).flatMap(([kind, many]) => Array.from({ length: many }, (_, at) => ({ id: `${kind}-${at + 1}`, kind, order: chance(seed, turn++) })));
  const weights = giants.sort((a, b) => a.order - b.order).map((_, at) => 1 / (at + 2.2) ** 0.8);
  const all = weights.reduce((sum, weight) => sum + weight, 0);
  const pick = (from: number): number => {
    let left = from * all;
    return Math.max(0, weights.findIndex((weight) => (left -= weight) <= 0));
  };
  const nodes: object[] = [thing("nora", "persona", "Nora"), ...giants.map(({ id, kind }) => thing(id, kind, `The ${id.replace("-", " ")}`))];
  if (everywhere) nodes.push(thing("node-js", "tool", "node.js"));
  const topicOf = Array.from({ length: topics }, (_, at) => ({ id: `topic-${at + 1}`, giant: giants.length === 0 ? -1 : pick(chance(seed, 1e6 + at)) }));
  nodes.push(...topicOf.map(({ id }) => thing(id, "concept", `Topic ${id.slice(6)}`)));
  const topicsOf = giants.map((_, at) => topicOf.filter(({ giant }) => giant === at));
  const edges: object[] = [];
  const signals: object[] = [];
  const idOf = (piece: number): string => `sig-${String(piece + 1).padStart(6, "0")}`;
  let main = 0;
  for (let piece = 0; piece < pieces; piece += 1) {
    const luck = (salt: number): number => chance(seed + piece * 31, 2e6 + salt);
    const id = idOf(piece);
    const its = `session-${Math.floor(piece / session) + 1}`;
    if (piece % session === 0) {
      signals.push({ ...thing(its, "session", `Session ${its} (project-1, ${day(piece)})`), date: day(piece) });
      main = pick(luck(1));
    }
    signals.push(signal(id, `Piece ${piece + 1} says something of its own.`, { signal_type: TYPES[Math.floor(luck(2) * TYPES.length)] }));
    edges.push(edge(id, "extracted_from", its));
    if (piece < orphans) {
      edges.push(edge(id, "about", its));
      continue;
    }
    const about = new Set<string>();
    const giant = luck(3) < 0.72 ? main : pick(luck(4));
    const own = topicsOf[giant] ?? [];
    const topic = luck(5) < 0.56 ? own[Math.floor(luck(6) ** 2 * own.length)] : undefined;
    const kind = luck(7);
    if (kind < 0.05 || giants.length === 0) about.add("nora");
    else if (topic === undefined || luck(8) < 0.3) about.add(giants[giant]?.id ?? "nora");
    if (kind >= 0.05 && topic !== undefined) about.add(topic.id);
    for (const other of about) edges.push(edge(id, "about", other));
    if (kind >= 0.05 && luck(9) < 0.25 && giants.length > 0) edges.push(edge(id, "involves", giants[pick(luck(10))]?.id ?? "nora"));
    if (everywhere && luck(11) < 0.5) edges.push(edge(id, "involves", "node-js"));
    if (user && luck(12) < 0.5) edges.push(edge(id, "involves", "nora"));
    if (piece > orphans + 10 && luck(13) < 0.07) edges.push(edge(id, RELS[Math.floor(luck(14) * 2.99) % 2 === 0 ? 0 : 2] ?? "supports", idOf(piece - 1 - Math.floor(luck(15) * 9))));
  }
  const partOf = topicOf.flatMap(({ id, giant }) => (giant < 0 ? [] : [edge(id, "part_of", giants[giant]?.id ?? "", idOf(0))]));
  return { nodes: [...nodes, ...signals], edges: [...partOf, ...edges] };
}

export function graphOf({ nodes, edges }: { nodes: readonly object[]; edges: readonly object[] }): Graph {
  const read = readGraph(textOf(nodes), textOf(edges));
  if (!read.ok) throw new Error(read.problem);
  return read.value;
}
export const madeUp = (options: MadeUp): Graph => graphOf(madeUpLines(options));
