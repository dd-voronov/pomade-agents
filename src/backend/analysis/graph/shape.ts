// The shape of a knowledge graph (docs/KNOWLEDGE-GRAPH.md): `nodes.jsonl` and `edges.jsonl`, one JSON object a line. Reading
// them, whether they match, and how a line is written.
//
// A graph is read leniently where leniency does no harm (an unknown key, a type of signal the app does not know, an edge that is
// there twice) and refused where the app could not work with it or would make it worse.

/** The version of the shape this app reads and writes. A folder without `graph.json` holds version 1. */
export const SHAPE_VERSION = 1;

/** The types of signal a find may have; a graph may hold others. `question`: open when its session ended. `remark`: what was said about how a session
 *  went. */
export const SIGNAL_TYPES = ["preference", "decision", "correction", "fact", "insight", "pattern", "friction", "idea", "connection", "technical", "question", "remark"] as const;
export type SignalType = (typeof SIGNAL_TYPES)[number];

/** The types a new entity may have. `session` nodes are made by the writer. */
export const ENTITY_TYPES = ["persona", "person", "org", "app", "project", "tool", "concept", "skill", "place"] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

export const SESSION_TYPE = "session";

const STATUSES = ["active", "superseded", "disputed"] as const;
export type SignalStatus = (typeof STATUSES)[number];

export interface SignalNode {
  id: string;
  class: "signal";
  signal_type: string;
  value: string;
  confidence: string;
  recurrence: number;
  sources: string[];
  status: SignalStatus;
  vault_ref?: string | null;
  note?: string | null;
  said?: string;
  quote?: string;
  projects?: string[];
  /** The reason that was told. */
  why?: string | null;
  /** What was turned down or replaced. */
  refused?: string[] | null;
  /** Said for one occasion only: no rule. */
  once?: boolean | null;
}

/** The reason of a signal, what was refused with it and whether it was said for one occasion, each only where the signal has it. */
export function groundsOf({ why, refused, once }: Pick<SignalNode, "why" | "refused" | "once">): { why?: string; refused?: string[]; once?: true } {
  return { ...(typeof why === "string" ? { why } : {}), ...(refused == null || refused.length === 0 ? {} : { refused }), ...(once === true ? { once } : {}) };
}

export interface EntityNode {
  id: string;
  class: "entity";
  entity_type: string;
  name: string;
  aka?: string[];
  note?: string | null;
  agent?: string | null;
  source_pipeline?: string | null;
  date?: string;
}

export type GraphNode = SignalNode | EntityNode;

export interface GraphEdge {
  from: string;
  to: string;
  rel: string;
  evidence?: string | null;
  /** On `contradicts`: the user looked at the two and said that both hold. */
  settled?: string;
}

const BOTH_HOLD = "both_hold";
export const bothHold = ({ settled }: GraphEdge): boolean => settled === BOTH_HOLD;
/** The link as the user leaves it: with both sides holding, or open again. */
export function withBothHold({ settled: _settled, ...edge }: GraphEdge, both: boolean): GraphEdge {
  return both ? { ...edge, settled: BOTH_HOLD } : edge;
}

/** Signal → entity. */
export const ENTITY_RELS: readonly string[] = ["about", "involves"];
/** Signal → session. */
export const EXTRACTED = "extracted_from";
/** Signal → signal. */
export const SIGNAL_RELS: readonly string[] = ["supports", "contradicts", "supersedes"];

/** A graph as its two files hold it. Never changed in place: a write makes the next one. */
export interface Graph {
  /** The lines as they are in the file, those that hold nothing included; a node's line is `nodeLines[lineOf.get(id)]`. */
  nodeLines: readonly string[];
  edgeLines: readonly string[];
  lineOf: ReadonlyMap<string, number>;
  nodes: ReadonlyMap<string, GraphNode>;
  edges: readonly GraphEdge[];
  /** The edges from and to a node, in the file's order. */
  from: ReadonlyMap<string, readonly GraphEdge[]>;
  to: ReadonlyMap<string, readonly GraphEdge[]>;
}

export type Read<T> = { ok: true; value: T } | { ok: false; problem: string };

type Shape = Record<string, unknown>;
export const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every(isText);
const isMissing = (v: unknown): boolean => v === undefined || v === null;

export const SIGNAL_ID_RE = /^sig-\d{6,}$/;
const ENTITY_ID_RE = /^\S+$/;
const WORD_RE = /^[a-z][a-z0-9_-]*$/;
export const REL_RE = /^[a-z][a-z0-9_]*$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/** A day, or a time of ISO 8601. */
export function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !DAY_RE.test(value)) return false;
  const day = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value.slice(0, 10)) && !Number.isNaN(Date.parse(value));
}

/** What keeps an object from being a node; `null`: nothing. */
function nodeProblem(node: Shape): string | null {
  if (!isText(node.id)) return "it has no id";
  const { id } = node;
  if (!isMissing(node.note) && typeof node.note !== "string") return `the note of ${id} is not a text`;
  if (node.class === "entity") {
    if (!ENTITY_ID_RE.test(id) || SIGNAL_ID_RE.test(id)) return `${JSON.stringify(id)} cannot be the id of an entity`;
    if (typeof node.entity_type !== "string" || !WORD_RE.test(node.entity_type)) return `the entity_type of ${id} is not a word in lower case`;
    if (!isText(node.name)) return `${id} has no name`;
    if (node.aka !== undefined && !isTexts(node.aka)) return `the aka of ${id} is not a list of names`;
    return null;
  }
  if (node.class !== "signal") return `the class of ${id} is neither signal nor entity`;
  if (!SIGNAL_ID_RE.test(id)) return `${JSON.stringify(id)} cannot be the id of a signal: it is sig- and at least six digits`;
  if (typeof node.signal_type !== "string" || !WORD_RE.test(node.signal_type)) return `the signal_type of ${id} is not a word in lower case`;
  if (!isText(node.value)) return `${id} has no value`;
  if (!isText(node.confidence)) return `${id} has no confidence`;
  if (!Number.isSafeInteger(node.recurrence) || (node.recurrence as number) < 1) return `the recurrence of ${id} is not a whole number from 1`;
  if (!isTexts(node.sources)) return `the sources of ${id} are not a list of texts`;
  if (!(STATUSES as readonly unknown[]).includes(node.status)) return `the status of ${id} is none of ${STATUSES.join(", ")}`;
  if (!isMissing(node.vault_ref) && typeof node.vault_ref !== "string") return `the vault_ref of ${id} is not a text`;
  if (node.said !== undefined && !isDate(node.said)) return `the said of ${id} is not a date`;
  if (node.quote !== undefined && !isText(node.quote)) return `the quote of ${id} is not a text`;
  if (node.projects !== undefined && !isTexts(node.projects)) return `the projects of ${id} are not a list of ids`;
  if (!isMissing(node.why) && !isText(node.why)) return `the why of ${id} is not a text`;
  if (!isMissing(node.refused) && !isTexts(node.refused)) return `the refused of ${id} is not a list of texts`;
  if (!isMissing(node.once) && typeof node.once !== "boolean") return `the once of ${id} is not true`;
  return null;
}

/** What keeps an object from being an edge between these nodes; `null`: nothing. */
function edgeProblem(edge: Shape, nodes: ReadonlyMap<string, GraphNode>): string | null {
  const { from, to, rel, evidence } = edge;
  if (!isText(from) || !isText(to) || !isText(rel)) return "it lacks from, to or rel";
  const a = nodes.get(from);
  const b = nodes.get(to);
  if (a === undefined || b === undefined) return `it names ${a === undefined ? from : to}, which is no node`;
  if (!isMissing(evidence) && !isText(evidence)) return "its evidence is not an id";
  const says = `${from} ${rel} ${to}`;
  if (a.class === "signal") {
    const fits = SIGNAL_RELS.includes(rel) ? b.class === "signal" : ENTITY_RELS.includes(rel) ? b.class === "entity" : rel === EXTRACTED && b.class === "entity" && b.entity_type === SESSION_TYPE;
    return fits ? null : `${says}: no such link leaves a signal`;
  }
  if (b.class !== "entity") return `${says}: no link leads from an entity to a signal`;
  if (!REL_RE.test(rel) || ENTITY_RELS.includes(rel) || SIGNAL_RELS.includes(rel) || rel === EXTRACTED) return `${says}: this is no relation between entities`;
  return isMissing(evidence) ? `${says}: a link between entities names the signal it comes from in evidence` : null;
}

/** What the nodes and edges lack together. */
function* wholeProblems(graph: Graph): Generator<string> {
  for (const node of graph.nodes.values()) {
    if (node.class !== "signal") continue;
    const links = graph.from.get(node.id) ?? [];
    if (!links.some(({ rel }) => rel === "about")) yield `nodes.jsonl: the signal ${node.id} is about nothing (no edge about)`;
    if (!links.some(({ rel }) => rel === EXTRACTED || rel === "supersedes")) yield `nodes.jsonl: the signal ${node.id} comes from nowhere (no edge extracted_from or supersedes)`;
    if (node.status !== "superseded" && (graph.to.get(node.id) ?? []).some(({ rel }) => rel === "supersedes")) yield `nodes.jsonl: the signal ${node.id} is superseded by an edge, and its status is ${node.status}`;
  }
}

const NONE: readonly GraphEdge[] = [];
export const linksFrom = (graph: Graph, id: string): readonly GraphEdge[] => graph.from.get(id) ?? NONE;
export const linksTo = (graph: Graph, id: string): readonly GraphEdge[] => graph.to.get(id) ?? NONE;

function* objects(lines: readonly string[], file: string): Generator<{ at: number; where: string; value: Shape | null }> {
  for (const [at, line] of lines.entries()) {
    if (line.trim() === "") continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      value = null;
    }
    yield { at, where: `${file} line ${at + 1}`, value: isObject(value) ? value : null };
  }
}

/** The lines of a file's text; what follows the last line break is a line only when it holds something. */
function linesOf(text: string): string[] {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

const push = (map: Map<string, GraphEdge[]>, id: string, edge: GraphEdge): void => {
  const list = map.get(id);
  if (list === undefined) map.set(id, [edge]);
  else list.push(edge);
};

/** The graph two texts hold, or the first thing that does not match and how many more there are. */
export function readGraph(nodesText: string, edgesText: string): Read<Graph> {
  const problems: string[] = [];
  const nodeLines = linesOf(nodesText);
  const edgeLines = linesOf(edgesText);
  const nodes = new Map<string, GraphNode>();
  const lineOf = new Map<string, number>();
  for (const { at, where, value } of objects(nodeLines, "nodes.jsonl")) {
    const problem = value === null ? "it is not a JSON object" : nodeProblem(value);
    if (problem !== null) {
      problems.push(`${where}: ${problem}`);
      continue;
    }
    const node = value as unknown as GraphNode;
    if (nodes.has(node.id)) problems.push(`${where}: the id ${node.id} is there already`);
    nodes.set(node.id, node);
    lineOf.set(node.id, at);
  }
  const edges: GraphEdge[] = [];
  const from = new Map<string, GraphEdge[]>();
  const to = new Map<string, GraphEdge[]>();
  // An edge to a node whose own line is at fault would only repeat that fault.
  if (problems.length === 0) {
    for (const { where, value } of objects(edgeLines, "edges.jsonl")) {
      const problem = value === null ? "it is not a JSON object" : edgeProblem(value, nodes);
      if (problem !== null) {
        problems.push(`${where}: ${problem}`);
        continue;
      }
      const edge = value as unknown as GraphEdge;
      edges.push(edge);
      push(from, edge.from, edge);
      push(to, edge.to, edge);
    }
  }
  const graph: Graph = { nodeLines, edgeLines, lineOf, nodes, edges, from, to };
  if (problems.length === 0) problems.push(...wholeProblems(graph));
  const [first] = problems;
  if (first === undefined) return { ok: true, value: graph };
  return { ok: false, problem: problems.length === 1 ? first : `${first} (and ${problems.length - 1} more)` };
}

export const EMPTY_GRAPH: Graph = { nodeLines: [], edgeLines: [], lineOf: new Map(), nodes: new Map(), edges: [], from: new Map(), to: new Map() };

/** `graph.json`: the version of the shape the folder says it has. */
export function versionProblem(text: string): string | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = null;
  }
  const version = isObject(value) ? value.shape : undefined;
  if (!Number.isSafeInteger(version) || (version as number) < 1) return "graph.json: it names no version of the shape";
  return version === SHAPE_VERSION ? null : `graph.json: the graph has version ${String(version)} of the shape, and this app knows version ${SHAPE_VERSION}`;
}
export const VERSION_TEXT = `${JSON.stringify({ shape: SHAPE_VERSION })}\n`;

/** A value as the graph's files have it: JSON with a space after each comma and colon, the text not escaped. */
export function lineFor(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(lineFor).join(", ")}]`;
  if (!isObject(value)) return JSON.stringify(value);
  return `{${Object.entries(value).flatMap(([key, held]) => (held === undefined ? [] : [`${JSON.stringify(key)}: ${lineFor(held)}`])).join(", ")}}`;
}

export const edgeKey = ({ from, to, rel }: GraphEdge): string => `${from}\n${rel}\n${to}`;
