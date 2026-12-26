// The graph in numbers: each node by its place in the file, the links as rows of numbers with an index of each node's own. The map is worked out on this,
// for going through 150,000 links by their ids would take many times as long.

import { createHash } from "node:crypto";

import { sessionsOfSignal } from "../graph.ts";
import { EXTRACTED, SESSION_TYPE, type Graph } from "../shape.ts";
import type { Steps } from "./slices.ts";

/** The kind of a piece in `Numbered.kind`. */
export const PIECE = -1;
/** Nobody is an area, a session neither. */
export const PERSONA_TYPE = "persona";
const NEVER_AREAS: readonly string[] = [PERSONA_TYPE, "person", SESSION_TYPE];
const A_STEP = 2000;

export interface Numbered {
  readonly size: number;
  readonly ids: readonly string[];
  readonly numberOf: ReadonlyMap<string, number>;
  /** A number made from the id alone, for all that is to look like chance and to stay. */
  readonly seed: Uint32Array;
  /** The index in `kinds`, or `PIECE`. */
  readonly kind: Int16Array;
  readonly kinds: readonly string[];
  readonly rels: readonly string[];
  /** Of each link, by its place in the file. */
  readonly from: Uint32Array;
  readonly to: Uint32Array;
  readonly rel: Uint16Array;
  /** The links of node `i` are `other[k]` and `link[k]` for k from `start[i]` to `start[i + 1]`. */
  readonly start: Uint32Array;
  readonly other: Uint32Array;
  readonly link: Uint32Array;
  /** The pieces' numbers, in the file's order. */
  readonly pieces: Uint32Array;
  /** Of each thing: the pieces linked to it, each once. */
  readonly count: Uint32Array;
  /** 1: linked to nothing, a piece's own session aside. Never a session or the user. */
  readonly orphan: Uint8Array;
  /** The user's own node, the persona with the most pieces; -1: there is none. */
  readonly user: number;
  /** Changes with every line of the files. */
  readonly hash: string;
}

export const isPiece = (graph: Numbered, node: number): boolean => graph.kind[node] === PIECE;
export const kindOf = (graph: Numbered, node: number): string | null => graph.kinds[graph.kind[node] ?? PIECE] ?? null;
export const isSession = (graph: Numbered, node: number): boolean => kindOf(graph, node) === SESSION_TYPE;
export const canBeArea = (graph: Numbered, node: number): boolean => {
  const kind = kindOf(graph, node);
  return kind !== null && !NEVER_AREAS.includes(kind);
};
/** The nodes linked to one, as often as they are. */
export const neighborsOf = ({ start, other }: Numbered, node: number): Uint32Array => other.subarray(start[node], start[node + 1]);

function seedOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at += 1) hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193);
  return hash >>> 0;
}
/** Looks like chance, from 0 to below 1, and is the same for the same two numbers. */
export function chance(seed: number, salt: number): number {
  let hash = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt + 0x7f4a7c15, 0xc2b2ae35);
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x2c1b3c6d);
  hash ^= hash >>> 12;
  return (hash >>> 0) / 2 ** 32;
}

/** Numbers for words in the order they come. */
function wordNumbers(): { words: string[]; of(word: string): number } {
  const words: string[] = [];
  const numbers = new Map<string, number>();
  return {
    words,
    of(word) {
      const known = numbers.get(word);
      if (known !== undefined) return known;
      numbers.set(word, words.length);
      return words.push(word) - 1;
    },
  };
}

function* hashOf({ nodeLines, edgeLines }: Graph): Steps<string> {
  const hash = createHash("sha1");
  for (const lines of [nodeLines, edgeLines]) {
    for (let at = 0; at < lines.length; at += A_STEP) {
      hash.update(`${lines.slice(at, at + A_STEP).join("\n")}\n`);
      yield;
    }
    hash.update("\0");
  }
  return hash.digest("hex");
}

function linksByNode(size: number, from: Uint32Array, to: Uint32Array): Pick<Numbered, "start" | "other" | "link"> {
  const start = new Uint32Array(size + 1);
  for (const ends of [from, to]) for (const node of ends) start[node + 1] = (start[node + 1] ?? 0) + 1;
  for (let node = 0; node < size; node += 1) start[node + 1] = (start[node + 1] ?? 0) + (start[node] ?? 0);
  const next = start.slice();
  const other = new Uint32Array(from.length * 2);
  const link = new Uint32Array(from.length * 2);
  const put = (node: number, there: number, at: number): void => {
    const place = next[node] ?? 0;
    next[node] = place + 1;
    other[place] = there;
    link[place] = at;
  };
  for (let at = 0; at < from.length; at += 1) {
    const [a, b] = [from[at] ?? 0, to[at] ?? 0];
    put(a, b, at);
    put(b, a, at);
  }
  return { start, other, link };
}

export function* numbered(graph: Graph): Steps<Numbered> {
  const size = graph.nodes.size;
  const ids: string[] = [];
  const numberOf = new Map<string, number>();
  const seed = new Uint32Array(size);
  const kind = new Int16Array(size);
  const kinds = wordNumbers();
  for (const node of graph.nodes.values()) {
    const at = ids.push(node.id) - 1;
    numberOf.set(node.id, at);
    seed[at] = seedOf(node.id);
    kind[at] = node.class === "signal" ? PIECE : kinds.of(node.entity_type);
    if (at % A_STEP === 0) yield;
  }

  const rels = wordNumbers();
  const [from, to] = [new Uint32Array(graph.edges.length), new Uint32Array(graph.edges.length)];
  const rel = new Uint16Array(graph.edges.length);
  const linked = new Uint8Array(size);
  for (const [at, edge] of graph.edges.entries()) {
    const [a, b] = [numberOf.get(edge.from) ?? 0, numberOf.get(edge.to) ?? 0];
    from[at] = a;
    to[at] = b;
    rel[at] = rels.of(edge.rel);
    if (at % A_STEP === 0) yield;
    if (a === b || edge.rel === EXTRACTED) continue;
    if (kinds.words[kind[b] ?? PIECE] === SESSION_TYPE && sessionsOfSignal(graph, edge.from).has(edge.to)) continue;
    linked[a] = 1;
    linked[b] = 1;
  }

  const links = linksByNode(size, from, to);
  yield;
  const count = new Uint32Array(size);
  const seenBy = new Int32Array(size).fill(-1);
  for (let node = 0; node < size; node += 1) {
    if (kind[node] === PIECE) continue;
    let many = 0;
    for (let k = links.start[node] ?? 0; k < (links.start[node + 1] ?? 0); k += 1) {
      const other = links.other[k] ?? 0;
      if (kind[other] !== PIECE || seenBy[other] === node) continue;
      seenBy[other] = node;
      many += 1;
    }
    count[node] = many;
  }
  yield;
  const [persona, session] = [kinds.words.indexOf(PERSONA_TYPE), kinds.words.indexOf(SESSION_TYPE)];
  let user = -1;
  if (persona >= 0) for (let node = 0; node < size; node += 1) if (kind[node] === persona && (user < 0 || (count[node] ?? 0) > (count[user] ?? 0))) user = node;
  return {
    size,
    ids,
    numberOf,
    seed,
    kind,
    kinds: kinds.words,
    rels: rels.words,
    from,
    to,
    rel,
    ...links,
    pieces: Uint32Array.from(ids.keys()).filter((node) => kind[node] === PIECE),
    count,
    orphan: linked.map((is, node) => (is === 0 && node !== user && (session < 0 || kind[node] !== session) ? 1 : 0)),
    user,
    hash: yield* hashOf(graph),
  };
}
