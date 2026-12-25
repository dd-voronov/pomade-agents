// The knowledge graph as the rest of the app reads and writes it: the one in the folder the settings name (docs/KNOWLEDGE-GRAPH.md).
//
// - **The files are the truth.** They are read again whenever they changed, by whomever; what is held in memory and in the index
//   only saves reading them.
// - **A write** is checked whole before anything is written, first without the lock: a hand-in that is wrong or brings nothing new
//   makes no folder and touches no file. Under the lock it is checked again when the graph changed meanwhile.

import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { readHandIn, readPieces, type Checked, type HandIn } from "./hand-in.ts";
import { folderStamp, mendFolder, newFolderProblem, readFolder, textsAfter, writeChange, type Change, type FolderRead } from "./folder.ts";
import { lockGraph } from "./lock.ts";
import { nearestEntities, placeFinds, planHandIn, queryOf, whyAnswer, type Planned } from "./plan.ts";
import { ENTITY_RELS, EXTRACTED, SESSION_TYPE, linksFrom, linksTo, readGraph, type EntityNode, type Graph, type GraphNode, type SignalNode } from "./shape.ts";
import { openSimilarIndex, type Similar } from "./similar.ts";

/** There is no graph to work with; the message says why, and nothing in the folder was changed. */
export class GraphUnusableError extends Error {}

export interface GraphCounts {
  signals: number;
  entities: number;
  links: number;
}

export type GraphState = { state: "ready" | "new"; counts: GraphCounts } | { state: "refused"; problem: string };

/** What the graph holds that is like the finds, for the agent that gives the verdicts. */
export interface SimilarAnswer {
  counts: GraphCounts;
  finds: {
    /** Its name: what a verdict calls it. */
    find: string;
    /** The signal that has it already: it needs no verdict. */
    already: string | null;
    /** The signal that says the same, word for word. */
    exact: string | null;
    /** Why it must have a verdict; `null`: without one it is new. */
    mustAnswer: string | null;
    /** At most 12, the most alike first; what they say is in `signals`. */
    similar: Similar[];
    /** Other finds handed in that are much like it. */
    among: { find: string; likeness: number }[];
  }[];
  /** Every signal named above, once. */
  signals: Record<string, Pick<SignalNode, "signal_type" | "value" | "status" | "recurrence" | "said" | "projects"> & { entities: string[] }>;
  /** Ids the finds name that are neither in the graph nor handed in, with the nearest there are. */
  unknownEntities: { id: string; finds: string[]; nearest: Pick<EntityNode, "id" | "name" | "entity_type">[] }[];
}

export interface Written extends Omit<Planned, "change"> {
  /** `false`: nothing was to be done, or it was only asked what would be. */
  wrote: boolean;
  before: GraphCounts;
  after: GraphCounts;
}

export interface NodeAnswer {
  node: GraphNode;
  /** `out`: from the node; `in`: to it. In the file's order. */
  links: { direction: "out" | "in"; rel: string; evidence: string | null; other: GraphNode }[];
}

export interface SessionBehind {
  id: string;
  name: string;
  agent: string | null;
  date: string | null;
  /** The signals about or with the entity that come from it. */
  signals: string[];
}

export interface KnowledgeGraph {
  state(): Promise<GraphState>;
  /** The same of a folder the settings do not name yet. */
  stateOf(folder: string): Promise<GraphState>;
  /** `pieces`: as `HandIn.pieces`, unchecked. */
  similar(pieces: unknown): Promise<Checked<SimilarAnswer>>;
  /** `handIn`: a `HandIn`, unchecked. `dryRun`: say what would be done. */
  write(handIn: unknown, options?: { dryRun?: boolean }): Promise<Checked<Written>>;
  node(id: string): Promise<NodeAnswer | null>;
  /** Every entity that is no session. */
  entities(): Promise<EntityNode[]>;
  /** The sessions what is known of an entity comes from; `null`: there is no such entity. */
  sessionsBehind(entity: string): Promise<SessionBehind[] | null>;
  stop(): void;
}

export interface KnowledgeGraphOptions {
  /** The graph's folder now, absolute, or why there is none. */
  folder: () => { ok: true; path: string } | { ok: false; problem: string };
  workspace: string | null;
  stateDir: string;
  /** How long a write waits for another writer. */
  waitMs?: number;
}

export const INDEX_FILE = "graph-index.sqlite";
const WAIT_MS = 15_000;
/** How often a write starts over because the files were changed under it by someone who takes no lock. */
const TRIES = 5;

const countsOf = (graph: Graph): GraphCounts => {
  let signals = 0;
  for (const node of graph.nodes.values()) if (node.class === "signal") signals += 1;
  return { signals, entities: graph.nodes.size - signals, links: graph.edges.length };
};

const entitiesOf = (graph: Graph, signal: string): string[] => [...new Set(linksFrom(graph, signal).flatMap(({ rel, to }) => (ENTITY_RELS.includes(rel) ? [to] : [])))];

/** The sessions a signal comes from; for one put together of others, theirs. */
function sessionsOfSignal(graph: Graph, signal: string): Set<string> {
  const sessions = new Set<string>();
  const passed = new Set<string>();
  const next = [signal];
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    if (passed.has(id)) continue;
    passed.add(id);
    const links = linksFrom(graph, id);
    const own = links.filter(({ rel }) => rel === EXTRACTED);
    for (const { to } of own) sessions.add(to);
    if (own.length === 0) next.push(...links.filter(({ rel }) => rel === "supersedes").map(({ to }) => to));
  }
  return sessions;
}

/** The graph a change makes, held to the shape before it is written. */
function graphAfter(change: Change): Graph {
  const texts = textsAfter(change);
  const read = readGraph(texts.nodes, texts.edges);
  if (!read.ok) throw new Error(`The graph was not written: it would no longer match its shape (${read.problem}).`);
  return read.value;
}

export function openKnowledgeGraph({ folder, workspace, stateDir, waitMs = WAIT_MS }: KnowledgeGraphOptions): KnowledgeGraph {
  const index = openSimilarIndex(join(stateDir, INDEX_FILE));
  let held: { path: string; stamp: string; read: FolderRead } | null = null;

  const readNow = async (path: string): Promise<FolderRead> => {
    const stamp = folderStamp(path);
    // A folder without files has no stamp of its own: what else is in it may have changed.
    if (held !== null && held.path === path && held.stamp === stamp && (!held.read.ok || !held.read.isNew)) return held.read;
    const read = await readFolder(path);
    held = { path, stamp: read.ok ? read.stamp : stamp, read };
    return read;
  };

  const at = async (path: string): Promise<{ graph: Graph; isNew: boolean; stamp: string }> => {
    await mendFolder(path, waitMs);
    const read = await readNow(path);
    if (!read.ok) throw new GraphUnusableError(read.problem);
    const problem = read.isNew ? newFolderProblem(path, workspace) : null;
    if (problem !== null) throw new GraphUnusableError(problem);
    return read;
  };
  const pathNow = (): string => {
    const named = folder();
    if (!named.ok) throw new GraphUnusableError(named.problem);
    return named.path;
  };
  const current = async (): Promise<Graph> => (await at(pathNow())).graph;

  const stateOf = async (path: string): Promise<GraphState> => {
    try {
      const { graph, isNew } = await at(path);
      return { state: isNew ? "new" : "ready", counts: countsOf(graph) };
    } catch (err) {
      return { state: "refused", problem: err instanceof Error ? err.message : String(err) };
    }
  };

  const plan = (graph: Graph, handIn: HandIn): Checked<Planned> => planHandIn(graph, handIn, (queries) => index.search(graph, queries));
  const told = ({ change: _change, ...planned }: Planned, before: Graph, after: Graph, wrote: boolean): Checked<Written> => ({ ok: true, value: { ...planned, wrote, before: countsOf(before), after: countsOf(after) } });

  return {
    stateOf,
    async state() {
      const named = folder();
      return named.ok ? stateOf(named.path) : { state: "refused", problem: named.problem };
    },

    async similar(raw) {
      const pieces = readPieces(raw);
      if (!pieces.ok) return pieces;
      const graph = await current();
      const finds = placeFinds(graph, pieces.value);
      const pending = finds.filter(({ already }) => already === null);
      const likeness = index.search(graph, pending.map(queryOf));
      const signals: SimilarAnswer["signals"] = {};
      const show = (id: string): void => {
        const node = graph.nodes.get(id);
        if (node?.class !== "signal") return;
        const { signal_type, value, status, recurrence, said, projects } = node;
        signals[id] = { signal_type, value, status, recurrence, ...(said === undefined ? {} : { said }), ...(projects === undefined ? {} : { projects }), entities: entitiesOf(graph, id) };
      };
      const offered = new Set(pieces.value.flatMap(({ entities, session }) => [session.id, ...entities.map(({ id }) => id)]));
      const unknown = new Map<string, string[]>();
      for (const { name, find } of pending) {
        for (const id of new Set([...find.about, ...find.involves, ...(find.projects ?? [])])) {
          if (graph.nodes.get(id)?.class !== "entity" && !offered.has(id)) unknown.set(id, [...(unknown.get(id) ?? []), name]);
        }
      }
      return {
        ok: true,
        value: {
          counts: countsOf(graph),
          finds: finds.map((placed) => {
            const i = pending.indexOf(placed);
            const like = likeness[i];
            if (like === undefined) return { find: placed.name, already: placed.already?.id ?? null, exact: null, mustAnswer: null, similar: [], among: [] };
            for (const { id } of like.similar) show(id);
            if (placed.find.resembles !== undefined) show(placed.find.resembles);
            return {
              find: placed.name,
              already: null,
              exact: like.exact,
              mustAnswer: whyAnswer(graph, pending, i, like),
              similar: like.similar,
              among: like.among.flatMap(({ at: other, likeness: much }) => (pending[other] === undefined ? [] : [{ find: pending[other].name, likeness: much }])),
            };
          }),
          signals,
          unknownEntities: [...unknown].map(([id, names]) => ({ id, finds: names, nearest: nearestEntities(graph, id).map(({ id: near, name, entity_type }) => ({ id: near, name, entity_type })) })),
        },
      };
    },

    async write(raw, { dryRun = false } = {}) {
      const handIn = readHandIn(raw);
      if (!handIn.ok) return handIn;
      const path = pathNow();
      const { graph } = await at(path);
      const first = plan(graph, handIn.value);
      if (!first.ok) return first;
      if (first.value.change === null) return told(first.value, graph, graph, false);
      if (dryRun) return told(first.value, graph, graphAfter(first.value.change), false);

      await mkdir(path, { recursive: true });
      const lock = await lockGraph(path, waitMs);
      try {
        for (let tries = 0; tries < TRIES; tries += 1) {
          await mendFolder(path, waitMs, lock);
          const now = await at(path);
          const planned = now.graph === graph ? first : plan(now.graph, handIn.value);
          if (!planned.ok) return planned;
          const { change } = planned.value;
          if (change === null) return told(planned.value, now.graph, now.graph, false);
          const after = graphAfter(change);
          if (!(await writeChange(path, now.stamp, change, lock))) continue;
          return told(planned.value, now.graph, after, true);
        }
      } finally {
        lock.release();
      }
      throw new Error("The graph keeps being changed by someone else; nothing was written.");
    },

    async node(id) {
      const graph = await current();
      const node = graph.nodes.get(id);
      if (node === undefined) return null;
      const links = (direction: "out" | "in"): NodeAnswer["links"] =>
        (direction === "out" ? linksFrom : linksTo)(graph, id).flatMap(({ from, to, rel, evidence }) => {
          const other = graph.nodes.get(direction === "out" ? to : from);
          return other === undefined ? [] : [{ direction, rel, evidence: evidence ?? null, other }];
        });
      return { node, links: [...links("out"), ...links("in")] };
    },

    async entities() {
      return [...(await current()).nodes.values()].filter((node): node is EntityNode => node.class === "entity" && node.entity_type !== SESSION_TYPE);
    },

    async sessionsBehind(entity) {
      const graph = await current();
      const node = graph.nodes.get(entity);
      if (node?.class !== "entity") return null;
      const behind = new Map<string, Set<string>>();
      for (const { from, rel } of linksTo(graph, entity)) {
        if (!ENTITY_RELS.includes(rel)) continue;
        for (const session of sessionsOfSignal(graph, from)) behind.set(session, (behind.get(session) ?? new Set()).add(from));
      }
      return [...behind].flatMap(([id, signals]) => {
        const session = graph.nodes.get(id);
        return session?.class === "entity" ? [{ id, name: session.name, agent: session.agent ?? null, date: session.date ?? null, signals: [...signals] }] : [];
      });
    },

    stop() {
      index.close();
    },
  };
}
