// The knowledge graph as the user looks through it (docs/contracts/knowledge-graph.md "Looking through the knowledge graph"): added lately, search, one node with
// its neighbours.
//
// - **What a graph lacks is said, not refused.** A signal's date is its own, else that of its session; its project what it names, else its
//   session's, else a project or an app it is about. The answer says which.
// - **A page goes on from a list, not from a graph.** The mark of the next page names the whole list; when that is another one by then, because
//   anybody changed the graph, the first page comes again and says so.
// - **The database only adds to it.** A graph it knows nothing of, or a database that cannot be used, leaves outcomes and notes out.
// - **Few signals are linked to another one,** so those that share a topic and are alike by their words are neighbours too.

import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { setImmediate as breathe } from "node:timers/promises";

import { toldGrounds, type Mark } from "../../../shared/analysis-runs.ts";
import type {
  AlikeSignal,
  EntityWhole,
  FoundGroup,
  FoundRow,
  GraphFound,
  GraphLately,
  GraphLatelyParams,
  GraphNodeAnswer,
  GraphNodeParams,
  GraphPage,
  GraphSearchParams,
  GraphSeen,
  LatelyPiece,
  LatelyProject,
  LatelyRow,
  LatelySession,
  LinkedSignal,
  LinkedTopic,
  NeighbourGroup,
  NeighbourLink,
  Neighbours,
  Outcome,
  ProjectNamed,
  SessionCounted,
  SessionNamed,
  SignalNamed,
  SignalRelation,
  SignalRow,
  SignalWhole,
  TopicCounted,
  TopicNamed,
} from "../../../shared/graph-page.ts";
import type { AnalysisDatabase } from "../database.ts";
import { pastPieces } from "../runs/again.ts";
import { row, rows, text as textIn } from "../runs/rows.ts";
import { lastChanges, outcomeOf, timeOf, type Changed, type FindWritten } from "./changes.ts";
import { openContradictions } from "./judged.ts";
import { sessionsOfSignal, type GraphLook, type KnowledgeGraph } from "./graph.ts";
import { EXTRACTED, SESSION_TYPE, bothHold, edgeKey, groundsOf, isDate, linksFrom, linksTo, type EntityNode, type Graph, type SignalNode } from "./shape.ts";
import { openWordIndex, wordsOf, type Worded, type WordSearch } from "./word-index.ts";

export const LATELY_LIMIT = 50;
export const LATELY_GROUPS_LIMIT = 10;
/** Of one session. */
export const LATELY_SIGNALS = 100;
/** Of one project: each has many, and they can be paged through. */
export const LATELY_PIECES = 20;
export const SEARCH_LIMIT = 50;
export const NEIGHBOURS_LIMIT = 12;
const TOPICS_MAX = 8;
export const SESSIONS_MAX = 20;
/** How much a shared topic adds to a likeness, for each unit of how rare it is. */
const SHARED_WEIGHT = 0.15;
/** What a signal can be for. */
const PROJECT_TYPES: readonly string[] = ["project", "app"];
/** The end of a session's name as this app and other tools write it: `Session 7b5c3451 (quizlab, 2026-12-20)`. */
const SESSION_NAME_RE = /\((.+), (\d{4}-\d{2}-\d{2})\)$/;

/** What the app knows of a session. */
export interface SessionKnown {
  name: string | null;
  agent: string;
  /** ISO 8601. */
  startedAt: string | null;
  project: { id: string; name: string } | null;
  /** It is among those the app lists. */
  listed: boolean;
}

export interface GraphReadsOptions {
  graph: Pick<KnowledgeGraph, "look">;
  /** A folder as it is shown. */
  shown: (path: string) => string;
  /** `null`: there is none. */
  database: Pick<AnalysisDatabase, "use"> | null;
  sessionKnown: (id: string) => SessionKnown | null;
  /** The name Pomade shows a project by, found by its id or its folder's name; `null`: it lists none. */
  projectShown: (id: string) => string | null;
}

export interface GraphReads {
  lately(params: GraphLatelyParams): Promise<GraphLately>;
  search(params: GraphSearchParams): Promise<GraphFound>;
  node(params: GraphNodeParams): Promise<GraphNodeAnswer>;
  stop(): void;
}

/** `after` is no mark of a page. */
export class PageMarkError extends Error {}

/** A signal with what the graph alone says of it. */
interface Placed {
  node: SignalNode;
  /** Its place in the file: a later one was added later. */
  at: number;
  sessions: readonly string[];
  about: readonly string[];
  topics: readonly string[];
}

/** A graph laid out for these reads. */
interface Laid {
  graph: Graph;
  signals: ReadonlyMap<string, Placed>;
  /** Every entity but the sessions, with the names it is searched by. */
  topics: readonly { entity: EntityNode; names: readonly { lower: string; words: readonly string[] }[] }[];
  /** The signals linked to each entity; to a session, those that come from it. */
  linked: ReadonlyMap<string, ReadonlySet<string>>;
  /** Projects and apps by each of their names, in lower case. */
  projects: ReadonlyMap<string, EntityNode>;
  /** The signals of each session in the order they came in, and when the last of them did; `null`: of no session. */
  bySession: ReadonlyMap<string | null, { signals: readonly string[]; last: number }>;
  /** Signals and entities that are linked to nothing (`orphansOf`). */
  orphans: ReadonlySet<string>;
  /** Signals of which a contradiction is open. */
  contradicting: ReadonlySet<string>;
}

const entityIn = (graph: Graph, id: string): EntityNode | null => {
  const node = graph.nodes.get(id);
  return node?.class === "entity" ? node : null;
};
const isSession = (graph: Graph, id: string): boolean => entityIn(graph, id)?.entity_type === SESSION_TYPE;
const signalNamed = ({ id, signal_type, value, status }: SignalNode): SignalNamed => ({ id, type: signal_type, text: value, status });
const topicNamed = ({ id, name, entity_type }: EntityNode): TopicNamed => ({ id, name, type: entity_type });
const namesOf = ({ id, name, aka = [] }: EntityNode): { lower: string; words: string[] }[] => [id, name, ...aka].map((one) => ({ lower: one.toLowerCase(), words: wordsOf(one) }));
const topicsIn = (graph: Graph, ids: readonly string[]): TopicNamed[] => ids.flatMap((id) => {
  const entity = entityIn(graph, id);
  return entity === null ? [] : [topicNamed(entity)];
});

/** The signals and entities without a link to a signal or an entity. A signal's link to a session it comes from is none, also when it says that the
 *  signal is about it: every signal of a graph is about something, so this is how one is about nothing else. Sessions are not told. */
function orphansOf(graph: Graph): Set<string> {
  const orphans = new Set([...graph.nodes.keys()].filter((id) => !isSession(graph, id)));
  for (const { from, to, rel } of graph.edges) {
    if (from === to || rel === EXTRACTED || (isSession(graph, to) && sessionsOfSignal(graph, from).has(to))) continue;
    orphans.delete(from);
    orphans.delete(to);
  }
  return orphans;
}

const toOf = (graph: Graph, id: string, rel: string): string[] => linksFrom(graph, id).flatMap((one) => (one.rel === rel ? [one.to] : []));
function placedIn(graph: Graph, node: SignalNode, at: number): Placed {
  const about = [...new Set(toOf(graph, node.id, "about"))];
  return { node, at, sessions: [...sessionsOfSignal(graph, node.id)], about, topics: [...new Set([...about, ...toOf(graph, node.id, "involves")])] };
}

function projectsAmong(entities: readonly EntityNode[]): Map<string, EntityNode> {
  const projects = new Map<string, EntityNode>();
  const forProjects = entities.filter(({ entity_type }) => PROJECT_TYPES.includes(entity_type));
  // An id stands before a name, and a name before another name.
  for (const names of [(node: EntityNode) => [node.id], (node: EntityNode) => [node.name], (node: EntityNode) => node.aka ?? []]) {
    for (const node of forProjects) for (const name of names(node)) if (!projects.has(name.toLowerCase())) projects.set(name.toLowerCase(), node);
  }
  return projects;
}

const contradictingIn = (graph: Graph): Set<string> => new Set(openContradictions(graph).flatMap((pair) => pair.map(({ id }) => id)));

function layOut(graph: Graph): Laid {
  const signals = new Map<string, Placed>();
  const topics: EntityNode[] = [];
  const linked = new Map<string, Set<string>>();
  const link = (entity: string, signal: string): void => {
    const its = linked.get(entity);
    if (its === undefined) linked.set(entity, new Set([signal]));
    else its.add(signal);
  };
  for (const node of graph.nodes.values()) {
    if (node.class === "signal") {
      const placed = placedIn(graph, node, signals.size);
      signals.set(node.id, placed);
      for (const entity of [...placed.topics, ...toOf(graph, node.id, EXTRACTED)]) link(entity, node.id);
    } else if (node.entity_type !== SESSION_TYPE) topics.push(node);
  }

  const groups = new Map<string | null, { signals: Set<string>; last: number }>();
  const put = (session: string | null, signal: string, last: number): void => {
    const group = groups.get(session) ?? { signals: new Set<string>(), last };
    group.signals.add(signal);
    group.last = Math.max(group.last, last);
    groups.set(session, group);
  };
  for (const [at, { from, to, rel }] of graph.edges.entries()) if (rel === EXTRACTED) put(to, from, at);
  // One put together of others stands with the last of their sessions.
  const lastOf = (session: string): number => groups.get(session)?.last ?? -1;
  for (const [id, { sessions }] of signals) {
    if (linksFrom(graph, id).some(({ rel }) => rel === EXTRACTED)) continue;
    put(sessions.reduce<string | null>((best, one) => (best === null || lastOf(one) > lastOf(best) ? one : best), null), id, -1);
  }
  return {
    graph,
    signals,
    topics: topics.map((entity) => ({ entity, names: namesOf(entity) })),
    linked,
    projects: projectsAmong(topics),
    bySession: new Map([...groups].map(([id, group]) => [id, { signals: [...group.signals], last: group.last }])),
    orphans: orphansOf(graph),
    contradicting: contradictingIn(graph),
  };
}

const laidOut = new WeakMap<Graph, Promise<Laid>>();
/** The graph laid out, once for each. The backend goes on between reading it and this. */
function lay(graph: Graph): Promise<Laid> {
  const held = laidOut.get(graph);
  if (held !== undefined) return held;
  const laid = breathe().then(() => layOut(graph));
  laidOut.set(graph, laid);
  return laid;
}

function* worded({ graph, signals }: Laid): Generator<Worded> {
  for (const { node, topics } of signals.values()) {
    const names = topics.flatMap((id) => {
      const entity = entityIn(graph, id);
      return entity === null ? [] : [id, entity.name, ...(entity.aka ?? [])];
    });
    yield { id: node.id, text: node.value, quote: node.quote ?? "", why: [node.why ?? "", ...(node.refused ?? [])].join("\n"), names: names.join("\n") };
  }
}

interface Describer {
  session(id: string): SessionNamed;
  dateOf(placed: Placed): Pick<SignalRow, "date" | "dateFrom">;
  projectsOf(placed: Placed): Pick<SignalRow, "projects" | "projectsFrom">;
  rowOf(placed: Placed): SignalRow;
}

/** What the app knows of sessions and projects. */
type Known = Pick<GraphReadsOptions, "sessionKnown" | "projectShown">;

/** The graph and what the app knows of its sessions together, for one answer: each session is asked for once. */
function describer({ graph, projects, contradicting }: Pick<Laid, "graph" | "projects" | "contradicting">, { sessionKnown, projectShown }: Known): Describer {
  const held = new Map<string, { named: SessionNamed; project: ProjectNamed | null }>();
  const projectNamed = ({ id, name }: EntityNode): ProjectNamed => ({ id, name, inGraph: true });
  const sessionFacts = (id: string): { named: SessionNamed; project: ProjectNamed | null } => {
    const before = held.get(id);
    if (before !== undefined) return before;
    const node = entityIn(graph, id);
    const known = sessionKnown(id);
    const [, projectSaid = "", daySaid] = SESSION_NAME_RE.exec(node?.name ?? "") ?? [];
    const own = known?.project ?? null;
    const project = own === null ? projects.get(projectSaid.toLowerCase()) : (projects.get(own.name.toLowerCase()) ?? projects.get(own.id.toLowerCase()));
    const facts = {
      named: {
        id,
        name: known?.name ?? node?.name ?? id,
        date: [node?.date, known?.startedAt, daySaid].find(isDate)?.slice(0, 10) ?? null,
        agent: known?.agent ?? (typeof node?.agent === "string" ? node.agent : null),
        inApp: known?.listed ?? false,
      },
      project: project !== undefined ? projectNamed(project) : own === null ? null : { id: own.id, name: projectShown(own.id) ?? own.name, inGraph: false },
    };
    held.set(id, facts);
    return facts;
  };

  const dateOf: Describer["dateOf"] = ({ node, sessions }) => {
    if (node.said !== undefined) return { date: node.said, dateFrom: "said" };
    for (const id of sessions) {
      const { date } = sessionFacts(id).named;
      if (date !== null) return { date, dateFrom: "session" };
    }
    return { date: null, dateFrom: null };
  };
  const projectsOf: Describer["projectsOf"] = ({ node, sessions, about }) => {
    if (node.projects !== undefined) {
      const named = [...new Set(node.projects)].map((id): ProjectNamed => {
        const entity = entityIn(graph, id);
        return entity === null ? { id, name: projectShown(id) ?? id, inGraph: false } : projectNamed(entity);
      });
      return { projects: named, projectsFrom: "signal" };
    }
    for (const id of sessions) {
      const { project } = sessionFacts(id);
      if (project !== null) return { projects: [project], projectsFrom: "session" };
    }
    const named = about.flatMap((id) => {
      const entity = entityIn(graph, id);
      return entity !== null && PROJECT_TYPES.includes(entity.entity_type) ? [projectNamed(entity)] : [];
    });
    return named.length === 0 ? { projects: null, projectsFrom: null } : { projects: named, projectsFrom: "about" };
  };
  return {
    session: (id) => sessionFacts(id).named,
    dateOf,
    projectsOf,
    rowOf(placed) {
      const { node, sessions, topics } = placed;
      const [first] = sessions;
      return {
        ...signalNamed(node),
        quote: node.quote ?? null,
        ...toldGrounds(groundsOf(node)),
        ...dateOf(placed),
        ...projectsOf(placed),
        session: first === undefined ? null : sessionFacts(first).named,
        sessionCount: sessions.length,
        topics: topicsIn(graph, topics),
        contradicts: contradicting.has(node.id),
      };
    },
  };
}

/** Single pieces of a graph told as the lists tell them, for who goes through it in another way. */
export interface PieceTeller {
  row(piece: SignalNode): SignalRow;
  /** The day it was said, else that of its session, `YYYY-MM-DD`. */
  day(piece: SignalNode): string | null;
  session(id: string): SessionNamed;
}
/** Each call gives a teller for one answer, with the sessions as the app knows them by then. */
export function pieceTellers(graph: Graph, known: Known): () => PieceTeller {
  const entities = [...graph.nodes.values()].filter((node) => node.class === "entity");
  const laid = { graph, projects: projectsAmong(entities), contradicting: contradictingIn(graph) };
  return () => {
    const describe = describer(laid, known);
    return {
      row: (piece) => describe.rowOf(placedIn(graph, piece, 0)),
      day: (piece) => describe.dateOf(placedIn(graph, piece, 0)).date?.slice(0, 10) ?? null,
      session: (id) => describe.session(id),
    };
  };
}

/** Numbers in order, infinite ones too. */
const compare = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1);

const countBy = <T>(all: Iterable<T>): Map<T, number> => {
  const counts = new Map<T, number>();
  for (const one of all) counts.set(one, (counts.get(one) ?? 0) + 1);
  return counts;
};
const mostFirst = (counts: ReadonlyMap<string, number>): [string, number][] => [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));

const PAGE_MARK_RE = /^(\d{1,9})\.([0-9a-f]{12})$/;
/** The page of a list that `after` asks for. */
function pageOf<T>(all: readonly T[], idOf: (one: T) => string, after: string | undefined, limit: number): GraphPage & { page: readonly T[] } {
  const hash = createHash("sha1");
  for (const one of all) hash.update(`${idOf(one)}\n`);
  const list = hash.digest("hex").slice(0, 12);
  let from = 0;
  let startedOver = false;
  if (after !== undefined) {
    const [, at, of] = PAGE_MARK_RE.exec(after) ?? [];
    if (at === undefined) throw new PageMarkError('"after" must be the "next" of an earlier answer');
    startedOver = of !== list;
    if (!startedOver) from = Number(at);
  }
  const end = from + limit;
  return { page: all.slice(from, end), next: end < all.length ? `${end}.${list}` : null, startedOver };
}

/** The page of a list that has `first` before `rest`. */
function pageOfBoth<A, B>(first: readonly A[], rest: readonly B[], idsOf: { first: (one: A) => string; rest: (one: B) => string }, after: string | undefined, limit: number): GraphPage & { first: A[]; rest: B[] } {
  const all = [...first.map((a) => ({ a })), ...rest.map((b) => ({ b }))];
  const { page, ...place } = pageOf(all, (one) => ("a" in one ? `topic ${idsOf.first(one.a)}` : idsOf.rest(one.b)), after, limit);
  return { ...place, first: page.flatMap((one) => ("a" in one ? [one.a] : [])), rest: page.flatMap((one) => ("b" in one ? [one.b] : [])) };
}

const NONE: ReadonlySet<string> = new Set();
const linkedTo = ({ linked }: Laid, entity: string): ReadonlySet<string> => linked.get(entity) ?? NONE;

interface TopicFound {
  entity: EntityNode;
  /** The text is its id or one of its names. */
  whole: boolean;
  signals: number;
}

const countedTopic = (laid: Laid, entity: EntityNode): TopicCounted => ({
  ...topicNamed(entity),
  signals: [...linkedTo(laid, entity.id)].filter((id) => laid.signals.get(id)?.node.status !== "disputed").length,
});
/** The entities that are linked to nothing, the last added first. */
const orphanTopics = ({ topics, orphans }: Laid): EntityNode[] => topics.flatMap(({ entity }) => (orphans.has(entity.id) ? [entity] : [])).reverse();

/** The entities a text may mean: those it names whole first, then those of which a name has all its words, begun or whole. */
function topicsFor(laid: Laid, typed: string): TopicFound[] {
  const wanted = typed.toLowerCase();
  if (wanted === "") return [];
  const words = wordsOf(typed);
  const session = isSession(laid.graph, typed) ? entityIn(laid.graph, typed) : null;
  return (session === null ? laid.topics : [{ entity: session, names: namesOf(session) }])
    .flatMap(({ entity, names }): TopicFound[] => {
      const whole = names.some(({ lower }) => lower === wanted);
      const begun = words.length > 0 && names.some((name) => words.every((word) => name.words.some((other) => other.startsWith(word))));
      return whole || begun ? [{ entity, whole, signals: linkedTo(laid, entity.id).size }] : [];
    })
    .sort((a, b) => Number(b.whole) - Number(a.whole) || b.signals - a.signals);
}

/** A find with whether it is of the reading of its session that holds in this graph. */
type FindKept = FindWritten & { holds: boolean };

interface Within {
  has(placed: Placed): boolean;
  /** Those that were meant, the newest first; none when none was asked for. */
  sessions: SessionCounted[];
}
/** What `session`, `sessionName` and `outcome` leave. The graph says what comes from a session, for a repeat links its signal to it too; the finds say
 *  what became of it, and which of it only an earlier reading found. */
function withinOf({ graph, signals, bySession }: Laid, describe: Describer, { session, sessionName, outcome }: GraphSearchParams, finds: readonly FindKept[]): Within {
  if ([session, sessionName, outcome].every((one) => one === undefined)) return { has: () => true, sessions: [] };
  const part = sessionName?.trim().toLowerCase();
  const isMeant = (id: string): boolean => (session === undefined || id === session) && (part === undefined || describe.session(id).name.toLowerCase().includes(part));
  const meant = session === undefined && part === undefined ? null : new Map([...graph.nodes.keys()].filter((id) => isSession(graph, id) && isMeant(id)).map((id) => [id, new Set<string>()]));

  const keyOf = (id: string, signal: string): string => `${id} ${signal}`;
  const holding = new Set<string>();
  const became = new Set<string>();
  for (const find of finds) {
    if (!find.holds) continue;
    holding.add(keyOf(find.session, find.signal));
    if (find.verdict === outcome && meant?.has(find.session) !== false) became.add(find.signal);
  }
  const past = new Set(finds.map((find) => keyOf(find.session, find.signal)).filter((key) => !holding.has(key)));
  const from = new Set<string>();
  if (meant !== null) {
    for (const [signal, { node, sessions }] of signals) {
      for (const id of sessions) {
        const its = meant.get(id);
        if (its === undefined || past.has(keyOf(id, signal))) continue;
        from.add(signal);
        if (node.status !== "disputed") its.add(signal);
      }
    }
  }
  return {
    has: ({ node: { id } }) => (meant === null || from.has(id)) && (outcome === undefined || became.has(id)),
    sessions: [...(meant ?? [])]
      .map(([id, its]) => ({ ...describe.session(id), signals: its.size }))
      .sort((a, b) => compare(timeOf(b.date), timeOf(a.date)) || (bySession.get(b.id)?.last ?? -1) - (bySession.get(a.id)?.last ?? -1)),
  };
}

/** What the app's database adds to the graph's signals. */
interface Told {
  finds: readonly FindKept[];
  changes: ReadonlyMap<string, Changed>;
  /** When the user marked a signal as wrong. */
  marks: ReadonlyMap<string, string>;
}

/** A signal with its last change. */
function pieceOf(laid: Laid, describe: Describer, placed: Placed, changed: Changed): LatelyPiece {
  const replacer = changed.by === null ? undefined : laid.signals.get(changed.by);
  return {
    ...describe.rowOf(placed),
    outcome: changed.outcome,
    change: { what: changed.what, at: changed.at, atFrom: changed.atFrom, session: changed.session === null ? null : describe.session(changed.session), by: replacer === undefined ? null : signalNamed(replacer.node) },
  };
}
/** The newest change first; of the same time, what stands later in the files. */
const byChange = (a: { placed: Placed; changed: Changed }, b: { placed: Placed; changed: Changed }): number =>
  compare(timeOf(b.changed.at), timeOf(a.changed.at)) || compare(b.changed.place, a.changed.place) || b.placed.at - a.placed.at;

/** `search`: `null` when there is no text to look for. */
function find(laid: Laid, describe: Describer, params: GraphSearchParams, search: WordSearch | null, { finds, changes, marks }: Told): Omit<GraphFound, keyof GraphSeen | "databaseProblem"> {
  const { signals, graph, orphans } = laid;
  const typed = (params.text ?? "").trim();
  const asked = signals.get(typed.toLowerCase());
  const topics = asked === undefined ? topicsFor(laid, typed) : [];
  const topic = params.topic === undefined ? (topics.find(({ whole }) => whole)?.entity ?? null) : entityIn(graph, params.topic);

  /** How well each signal matches; those of a topic the text names stand before all. */
  const scores = ((): Map<string, number> => {
    if (asked !== undefined) return new Map([[asked.node.id, 0]]);
    const matching = search === null ? null : (search.find(typed) ?? new Map<string, number>());
    const its = topic === null ? NONE : linkedTo(laid, topic.id);
    if (params.topic !== undefined) return new Map([...its].flatMap((id) => (matching === null || matching.has(id) ? [[id, matching?.get(id) ?? 0] as const] : [])));
    const all = matching ?? new Map([...signals.keys()].map((id) => [id, 0]));
    for (const id of its) all.set(id, Infinity);
    return all;
  })();

  const { project, types, from, to, replaced = false, disputed = false, undated = false, by } = params;
  const within = withinOf(laid, describe, params, finds);
  /** Marked as wrong: a signal that was replaced already keeps that status, and only the database knows of the mark. */
  const isWrong = ({ node: { id, status } }: Placed): boolean => status === "disputed" || (status === "superseded" && marks.has(id));
  const leftOut = { replaced: 0, disputed: 0, undated: 0 };
  const hits: { placed: Placed; changed: Changed; score: number; time: number }[] = [];
  for (const [id, score] of scores) {
    const placed = signals.get(id);
    const changed = changes.get(id);
    if (placed === undefined || changed === undefined || !within.has(placed)) continue;
    const { date } = describe.dateOf(placed);
    // Who asks for one signal by its id gets it, whatever the filters below.
    if (asked === undefined) {
      const { status, signal_type } = placed.node;
      const day = date?.slice(0, 10) ?? null;
      const noDay = day === null && (from !== undefined || to !== undefined);
      const wrong = isWrong(placed);
      if (params.orphans === true && !orphans.has(id)) continue;
      if (types !== undefined && !types.includes(signal_type)) continue;
      if (day !== null && (undated || (from !== undefined && day < from) || (to !== undefined && day > to))) continue;
      if (project !== undefined && describe.projectsOf(placed).projects?.some((one) => one.id === project) !== true) continue;
      if (disputed === "only" && !wrong) continue;
      const why = wrong && disputed === false ? "disputed" : status === "superseded" && !wrong && !replaced ? "replaced" : noDay ? "undated" : null;
      if (why !== null) {
        leftOut[why] += 1;
        continue;
      }
    }
    hits.push({ placed, changed, score, time: timeOf(date) });
  }
  hits.sort((a, b) => compare(b.score, a.score) || (params.order === "changed" ? byChange(a, b) : compare(b.time, a.time) || b.placed.at - a.placed.at));

  // An entity has none of what these filters look for.
  const signalsOnly = asked !== undefined || [project, types, from, to, params.topic, params.session, params.sessionName, params.outcome].some((one) => one !== undefined) || undated || disputed === "only";
  const things = params.orphans !== true || signalsOnly ? [] : typed === "" ? orphanTopics(laid) : topics.flatMap(({ entity }) => (orphans.has(entity.id) ? [entity] : []));

  type Row = (typeof hits)[number] & { group: string | null };
  const groups = new Map<string, FoundGroup & { its: Row[] }>();
  if (by !== undefined) {
    const sessionGroup = (placed: Placed): Omit<FoundGroup, "items"> => {
      const [first] = placed.sessions;
      const [only, ...others] = groupsOf(describe, placed);
      return { group: first ?? "no session", session: first === undefined ? null : describe.session(first), project: others.length > 0 ? null : (only?.project ?? null) };
    };
    for (const hit of hits) {
      const its = by === "session" ? [sessionGroup(hit.placed)] : groupsOf(describe, hit.placed).map((one) => ({ ...one, session: null }));
      for (const named of its) {
        const held = groups.get(named.group) ?? { ...named, items: 0, its: [] };
        held.items += 1;
        held.its.push({ ...hit, group: named.group });
        groups.set(named.group, held);
      }
    }
  }
  const listed: Row[] = by === undefined ? hits.map((hit) => ({ ...hit, group: null })) : [...groups.values()].flatMap(({ its }) => its);
  const { first: thingsHere, rest: page, ...place } = pageOfBoth(things, listed, { first: ({ id }) => id, rest: ({ placed, group }) => `${group ?? ""} ${placed.node.id}` }, params.after, params.limit ?? SEARCH_LIMIT);

  const offered = [...signals.values()].filter((placed) => (isWrong(placed) ? disputed !== false : placed.node.status === "active" || replaced));
  const projects = new Map<string, ProjectNamed>();
  const projectIds = offered.flatMap((placed) => (describe.projectsOf(placed).projects ?? []).map((one) => {
    projects.set(one.id, one);
    return one.id;
  }));
  const matches = search?.matches(typed, page.map(({ placed }) => placed.node.id));
  const meant = topics.slice(0, TOPICS_MAX).map(({ entity }) => entity);
  return {
    topic: topic === null || asked !== undefined ? null : topicNamed(topic),
    topics: (params.orphans === true ? thingsHere : meant).map((entity) => countedTopic(laid, entity)),
    topicsTotal: (params.orphans === true ? things : meant).length,
    sessions: within.sessions.slice(0, SESSIONS_MAX),
    sessionsTotal: within.sessions.length,
    items: page.map(({ placed, changed, group }): FoundRow => ({ ...pieceOf(laid, describe, placed, changed), matches: matches?.get(placed.node.id) ?? { text: [], quote: [] }, group })),
    total: hits.length,
    groups: [...new Set(page.map(({ group }) => group))].flatMap((id) => {
      const held = id === null ? undefined : groups.get(id);
      return held === undefined ? [] : [{ group: held.group, session: held.session, project: held.project, items: held.items }];
    }),
    leftOut,
    choices: {
      types: mostFirst(countBy(offered.map(({ node }) => node.signal_type))).map(([type, many]) => ({ type, signals: many })),
      projects: mostFirst(countBy(projectIds)).flatMap(([id, many]) => {
        const one = projects.get(id);
        return one === undefined ? [] : [{ ...one, signals: many }];
      }),
    },
    ...place,
  };
}

const grouped = <T>(all: readonly T[], limit: number): NeighbourGroup<T> => ({ items: all.slice(0, limit), more: Math.max(0, all.length - limit) });

const RELATIONS: Readonly<Record<string, { out: SignalRelation; in: SignalRelation }>> = {
  supersedes: { out: "replaced", in: "replaces" },
  contradicts: { out: "contradicts", in: "contradicts" },
  supports: { out: "supported", in: "supports" },
};
/** The order they are told in. */
const RELATION_ORDER: readonly SignalRelation[] = ["replaces", "contradicts", "replaced", "supports", "supported"];

function linkedSignals({ graph, signals }: Laid, id: string): LinkedSignal[] {
  const linked = new Map<string, { relations: Set<SignalRelation>; bothHold: boolean }>();
  for (const [edges, direction] of [[linksFrom(graph, id), "out"], [linksTo(graph, id), "in"]] as const) {
    for (const edge of edges) {
      const other = direction === "out" ? edge.to : edge.from;
      const relation = RELATIONS[edge.rel]?.[direction];
      if (relation === undefined || other === id) continue;
      const held = linked.get(other) ?? { relations: new Set<SignalRelation>(), bothHold: false };
      held.relations.add(relation);
      held.bothHold ||= bothHold(edge);
      linked.set(other, held);
    }
  }
  const order = ({ relations }: LinkedSignal): number => RELATION_ORDER.findIndex((one) => relations.includes(one));
  return [...linked]
    .flatMap(([other, { relations, bothHold: both }]): LinkedSignal[] => {
      const node = signals.get(other)?.node;
      return node === undefined ? [] : [{ ...signalNamed(node), relations: RELATION_ORDER.filter((one) => relations.has(one)), bothHold: both }];
    })
    .sort((a, b) => order(a) - order(b));
}

/** The other topics a node is linked to, those with the most links first. */
function linkedTopics({ graph }: Laid, id: string): LinkedTopic[] {
  const rels = new Map<string, string[]>();
  for (const { from, to, rel } of [...linksFrom(graph, id), ...linksTo(graph, id)]) {
    const other = from === id ? to : from;
    if (other !== id) rels.set(other, [...(rels.get(other) ?? []), rel]);
  }
  return [...rels]
    .flatMap(([other, its]) => (isSession(graph, other) ? [] : topicsIn(graph, [other]).map((topic) => ({ topic, its }))))
    .sort((a, b) => b.its.length - a.its.length)
    .map(({ topic, its }) => ({ ...topic, rels: [...new Set(its)] }));
}

/** The signals that hold and share a topic with this one, the most alike first. */
function alikeSignals(laid: Laid, { node: { id }, topics }: Placed, linked: ReadonlySet<string>, search: WordSearch): AlikeSignal[] {
  const { graph, signals } = laid;
  const shared = new Map<string, string[]>();
  const weights = new Map<string, number>();
  for (const topic of topics) {
    const its = linkedTo(laid, topic);
    weights.set(topic, Math.log(1 + signals.size / (1 + its.size)));
    for (const other of its) if (other !== id && !linked.has(other) && signals.get(other)?.node.status === "active") shared.set(other, [...(shared.get(other) ?? []), topic]);
  }
  const weightOf = (topic: string): number => weights.get(topic) ?? 0;
  const likeness = search.alike(id);
  return [...shared]
    .flatMap(([other, its]) => {
      const node = signals.get(other)?.node;
      const like = likeness.get(other) ?? 0;
      return node === undefined ? [] : [{ node, like, its, order: like * (1 + SHARED_WEIGHT * its.reduce((sum, topic) => sum + weightOf(topic), 0)) }];
    })
    .sort((a, b) => b.order - a.order || (a.node.id < b.node.id ? 1 : -1))
    .map(({ node, like, its }) => ({ ...signalNamed(node), likeness: like, shared: topicsIn(graph, [...its].sort((a, b) => weightOf(b) - weightOf(a))) }));
}

/** Every link among these nodes, each once. */
function linksAmong({ graph, signals }: Laid, ids: ReadonlySet<string>): NeighbourLink[] {
  const links = new Map<string, NeighbourLink>();
  for (const id of ids) {
    for (const edge of linksFrom(graph, id)) {
      if (!ids.has(edge.to) || edge.to === id) continue;
      const evidence = typeof edge.evidence === "string" ? { id: edge.evidence, there: signals.has(edge.evidence) } : null;
      const held = links.get(edgeKey(edge));
      // Of two that say the same, the one whose signal is there.
      if (held === undefined || (held.evidence?.there !== true && evidence?.there === true)) links.set(edgeKey(edge), { from: id, to: edge.to, rel: edge.rel, evidence });
    }
  }
  return [...links.values()];
}

/** `search`: `null` for an entity, whose neighbours need no words. */
function neighboursOf(laid: Laid, describe: Describer, id: string, limit: number, search: WordSearch | null): Neighbours {
  const placed = laid.signals.get(id);
  const linked = placed === undefined ? [] : linkedSignals(laid, id);
  const latest = placed !== undefined ? [] : [...linkedTo(laid, id)]
    .flatMap((other) => {
      const one = laid.signals.get(other);
      return one?.node.status === "active" ? [{ one, dated: describe.dateOf(one) }] : [];
    })
    .sort((a, b) => compare(timeOf(b.dated.date), timeOf(a.dated.date)) || b.one.at - a.one.at);
  const groups = {
    linked: grouped(linked, limit),
    topics: grouped(linkedTopics(laid, id), limit),
    alike: grouped(placed === undefined || search === null ? [] : alikeSignals(laid, placed, new Set(linked.map((one) => one.id)), search), limit),
    latest: grouped(latest.map(({ one, dated }) => ({ ...signalNamed(one.node), ...dated })), limit),
  };
  return { ...groups, links: linksAmong(laid, new Set([id, ...Object.values(groups).flatMap(({ items }) => items.map((one) => one.id))])) };
}

export const seenOf = ({ folder, state }: GraphLook, shown: (path: string) => string): GraphSeen => ({
  folder: folder === null ? null : { path: folder, shown: shown(folder) },
  state: state.state,
  problem: state.state === "refused" ? state.problem : null,
  ...(state.state === "refused" ? { signals: 0, entities: 0, links: 0 } : state.counts),
});

/** Of several finds of a session that one signal holds, the one that says most is told. */
const TELLING: readonly Outcome["verdict"][] = ["replaces", "contradicts", "new", "repeat"];

function latelyBySession(laid: Laid, describe: Describer, finds: readonly FindWritten[], { things, orphans, after, limit }: { things: readonly EntityNode[]; orphans: boolean; after: string | undefined; limit: number }): GraphPage & { topics: EntityNode[]; sessions: LatelySession[]; total: number } {
  /** When the app wrote what it found in each session. */
  const added = new Map<string, string>();
  const outcomes = new Map<string, Outcome>();
  for (const find of finds) {
    const { session, signal, at, verdict } = find;
    if (at > (added.get(session) ?? "")) added.set(session, at);
    const key = `${session} ${signal}`;
    const before = outcomes.get(key);
    if (before === undefined || TELLING.indexOf(verdict) < TELLING.indexOf(before.verdict)) outcomes.set(key, outcomeOf(find));
  }
  const all = [...laid.bySession].flatMap(([id, { signals: every, last }]) => {
    const signals = orphans ? every.filter((one) => laid.orphans.has(one)) : every;
    if (signals.length === 0) return [];
    const session = id === null ? null : describe.session(id);
    const addedAt = id === null ? null : (added.get(id) ?? null);
    return [{ session, addedAt, signals, last, time: timeOf(addedAt ?? session?.date ?? null) }];
  });
  all.sort((a, b) => compare(b.time, a.time) || b.last - a.last);
  const { first: topics, rest: page, ...place } = pageOfBoth(things, all, { first: ({ id }) => id, rest: ({ session }) => session?.id ?? "" }, after, limit);
  return {
    ...place,
    topics,
    total: all.length,
    sessions: page.map(({ session, addedAt, signals }) => ({
      session,
      addedAt,
      signals: signals.slice(0, LATELY_SIGNALS).flatMap((id): LatelyRow[] => {
        const placed = laid.signals.get(id);
        return placed === undefined ? [] : [{ ...describe.rowOf(placed), outcome: (session === null ? null : outcomes.get(`${session.id} ${id}`)) ?? null }];
      }),
      more: Math.max(0, signals.length - LATELY_SIGNALS),
    })),
  };
}

/** The groups by project a signal is in. No id of a project has a space. */
function groupsOf(describe: Describer, placed: Placed): Pick<LatelyProject, "project" | "group">[] {
  const { projects } = describe.projectsOf(placed);
  if (projects === null) return [{ project: null, group: "not known" }];
  return projects.length === 0 ? [{ project: "everywhere", group: "for all" }] : projects.map((project) => ({ project, group: project.id }));
}

export function createGraphReads({ graph: knowledge, shown, database, sessionKnown, projectShown }: GraphReadsOptions): GraphReads {
  const words = openWordIndex();

  const looked = async (): Promise<{ seen: GraphSeen; laid: Laid; folder: string } | { seen: GraphSeen; laid: null }> => {
    const look = await knowledge.look();
    const seen = seenOf(look, shown);
    return look.graph === null || look.folder === null ? { seen, laid: null } : { seen, laid: await lay(look.graph), folder: look.folder };
  };

  /** What the database says; when it cannot be used `none`, and why. */
  const ask = <T>(none: T, work: (db: DatabaseSync) => T): { value: T; databaseProblem: string | null } => {
    if (database === null) return { value: none, databaseProblem: "No workspace is open in Pomade." };
    try {
      return { value: database.use(work), databaseProblem: null };
    } catch (err) {
      return { value: none, databaseProblem: err instanceof Error ? err.message : String(err) };
    }
  };

  /** What the app wrote into this graph, and what the user marked there as wrong. */
  const writtenIn = (folder: string): { value: { finds: FindKept[]; marks: Map<string, string> }; databaseProblem: string | null } =>
    ask({ finds: [], marks: new Map<string, string>() }, (db) => {
      const past = pastPieces(db, folder, "knowledge");
      const sql = `SELECT f.piece, f.signal, p.source_id AS session, coalesce(p.done_at, f.found_at) AS at, f.verdict, f.verdict_target AS target FROM finds f JOIN pieces p ON p.id = f.piece
        WHERE f.graph = ? AND f.signal IS NOT NULL AND f.verdict IS NOT NULL AND p.source_kind = 'session'`;
      return {
        finds: rows(db, sql, folder).map((r): FindKept => ({ holds: !past.has(Number(r.piece)), signal: String(r.signal), session: String(r.session), at: String(r.at), verdict: r.verdict as FindWritten["verdict"], target: textIn(r.target) })),
        marks: new Map(rows(db, "SELECT id, marked_at FROM marks WHERE kind = 'signal' AND graph = ?", folder).map((r) => [String(r.id), String(r.marked_at)])),
      };
    });

  const markOf = (folder: string, signal: string): { value: Mark | null; databaseProblem: string | null } =>
    ask<Mark | null>(null, (db) => {
      const held = row(db, "SELECT note, marked_at FROM marks WHERE kind = 'signal' AND id = ? AND graph = ?", signal, folder);
      return held === undefined ? null : { note: textIn(held.note), markedAt: String(held.marked_at) };
    });

  const signalWhole = (laid: Laid, describe: Describer, placed: Placed): Omit<SignalWhole, "mark"> => {
    const { node, sessions } = placed;
    const named = (ids: readonly string[]): SignalNamed[] => [...new Set(ids)].flatMap((id) => {
      const other = laid.signals.get(id);
      return other === undefined ? [] : [signalNamed(other.node)];
    });
    return {
      kind: "signal",
      ...describe.rowOf(placed),
      confidence: node.confidence,
      recurrence: node.recurrence,
      sources: node.sources,
      note: node.note ?? null,
      document: node.vault_ref ?? null,
      sessions: sessions.map((id) => describe.session(id)),
      replaces: named(linksFrom(laid.graph, node.id).flatMap(({ rel, to }) => (rel === "supersedes" ? [to] : []))),
      replacedBy: named(linksTo(laid.graph, node.id).flatMap(({ rel, from }) => (rel === "supersedes" ? [from] : []))),
    };
  };
  const entityWhole = (laid: Laid, describe: Describer, node: EntityNode): EntityWhole => {
    const its = [...linkedTo(laid, node.id)].flatMap((id) => laid.signals.get(id)?.node ?? []);
    const statuses = countBy(its.map(({ status }) => status));
    return {
      kind: "entity",
      ...topicNamed(node),
      aka: node.aka ?? [],
      note: node.note ?? null,
      signals: { active: statuses.get("active") ?? 0, replaced: statuses.get("superseded") ?? 0, disputed: statuses.get("disputed") ?? 0 },
      types: mostFirst(countBy(its.flatMap(({ status, signal_type }) => (status === "disputed" ? [] : [signal_type])))).map(([type, signals]) => ({ type, signals })),
      session: node.entity_type === SESSION_TYPE ? describe.session(node.id) : null,
    };
  };

  return {
    async lately({ by, group, orphans = false, after, limit }) {
      const now = await looked();
      const listOf = (pieces: LatelyPiece[], sessions: LatelySession[], projects: LatelyProject[]) => (by === "session" ? { by, sessions } : by === "project" ? { by, projects } : { by: null, pieces });
      if (now.laid === null) return { ...now.seen, total: 0, topics: [], topicsTotal: 0, next: null, startedOver: false, databaseProblem: null, ...listOf([], [], []) };
      const { laid, folder, seen } = now;
      const describe = describer(laid, { sessionKnown, projectShown });
      const { value: written, databaseProblem } = writtenIn(folder);
      const things = orphans && group === undefined ? orphanTopics(laid) : [];
      const toldOf = (topics: readonly EntityNode[], total: number) => ({ ...seen, total, topics: topics.map((entity) => countedTopic(laid, entity)), topicsTotal: things.length, databaseProblem });
      const thing = ({ id }: EntityNode): string => id;
      if (by === "session") {
        const { sessions, topics, total, ...place } = latelyBySession(laid, describe, written.finds, { things, orphans, after, limit: limit ?? LATELY_GROUPS_LIMIT });
        return { ...toldOf(topics, total), ...place, ...listOf([], sessions, []) };
      }

      const changes = lastChanges(laid.graph, written.finds, written.marks, (id) => describe.session(id).date);
      const all = [...laid.signals.values()]
        .flatMap((placed) => {
          const changed = orphans && !laid.orphans.has(placed.node.id) ? undefined : changes.get(placed.node.id);
          return changed === undefined ? [] : [{ placed, changed }];
        })
        .sort(byChange);
      if (by === undefined) {
        const some = group === undefined ? all : all.filter(({ placed }) => groupsOf(describe, placed).some((one) => one.group === group));
        const { first, rest, ...place } = pageOfBoth(things, some, { first: thing, rest: ({ placed }) => placed.node.id }, after, limit ?? LATELY_LIMIT);
        return { ...toldOf(first, some.length), ...place, ...listOf(rest.map(({ placed, changed }) => pieceOf(laid, describe, placed, changed)), [], []) };
      }
      // In the order of their newest pieces, for `all` is.
      const groups = new Map<string, Pick<LatelyProject, "project" | "group"> & { its: typeof all }>();
      for (const one of all) {
        for (const named of groupsOf(describe, one.placed)) {
          const held = groups.get(named.group);
          if (held === undefined) groups.set(named.group, { ...named, its: [one] });
          else held.its.push(one);
        }
      }
      const { first, rest, ...place } = pageOfBoth(things, [...groups.values()], { first: thing, rest: (one) => one.group }, after, limit ?? LATELY_GROUPS_LIMIT);
      const projects = rest.map(({ its, ...named }): LatelyProject => ({ ...named, pieces: its.slice(0, LATELY_PIECES).map(({ placed, changed }) => pieceOf(laid, describe, placed, changed)), more: Math.max(0, its.length - LATELY_PIECES) }));
      return { ...toldOf(first, groups.size), ...place, ...listOf([], [], projects) };
    },

    async search(params) {
      const now = await looked();
      if (now.laid === null) return { ...now.seen, topic: null, topics: [], topicsTotal: 0, sessions: [], sessionsTotal: 0, items: [], total: 0, groups: [], leftOut: { replaced: 0, disputed: 0, undated: 0 }, choices: { types: [], projects: [] }, databaseProblem: null, next: null, startedOver: false };
      const { seen, laid, folder } = now;
      const describe = describer(laid, { sessionKnown, projectShown });
      const { value: written, databaseProblem } = writtenIn(folder);
      const told: Told = { finds: written.finds, changes: lastChanges(laid.graph, written.finds, written.marks, (id) => describe.session(id).date), marks: written.marks };
      const found = (params.text ?? "").trim() === "" ? find(laid, describe, params, null, told) : await words.use(laid, () => worded(laid), (search) => find(laid, describe, params, search, told));
      return { ...seen, ...found, databaseProblem };
    },

    async node({ id, limit = NEIGHBOURS_LIMIT }) {
      const now = await looked();
      const none = { node: null, neighbours: null, databaseProblem: null };
      if (now.laid === null) return { ...now.seen, ...none };
      const { laid, folder, seen } = now;
      const describe = describer(laid, { sessionKnown, projectShown });
      const placed = laid.signals.get(id);
      if (placed !== undefined) {
        const neighbours = await words.use(laid, () => worded(laid), (search) => neighboursOf(laid, describe, id, limit, search));
        const { value: mark, databaseProblem } = markOf(folder, id);
        return { ...seen, node: { ...signalWhole(laid, describe, placed), mark }, neighbours, databaseProblem };
      }
      const entity = entityIn(laid.graph, id);
      return entity === null ? { ...seen, ...none } : { ...seen, node: entityWhole(laid, describe, entity), neighbours: neighboursOf(laid, describe, id, limit, null), databaseProblem: null };
    },

    stop() {
      words.close();
    },
  };
}
