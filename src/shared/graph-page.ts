// The knowledge graph as it is looked through (docs/contracts/knowledge-graph.md "Looking through the knowledge graph"): what was added lately, what is known of
// something, and one node with its neighbours.
//
// What a graph does not hold (a quote, a date, a project) is `null`, never an error, and so is a node that is gone. The shapes are type
// aliases, so they are JSON values to the broker as they are.

import type { Grounds, KnowledgeFind, Mark } from "./analysis-runs.ts";
import type { SessionsChanged } from "./sessions.ts";

/** Params `GraphLatelyParams`; answers `GraphLately`. */
export const GRAPH_LATELY_METHOD = "graph.lately";
/** Params `GraphSearchParams`; answers `GraphFound`. */
export const GRAPH_SEARCH_METHOD = "graph.search";
/** Params `GraphNodeParams`; answers `GraphNodeAnswer`. */
export const GRAPH_NODE_METHOD = "graph.node";

/** Published by the backend, unqualified, when the graph's files changed, by whomever, or the settings name another folder; payload
 *  `GraphChanged`. What the app's database adds (outcomes, notes) changes with `analysis.changed`. */
export const GRAPH_CHANGED_EVENT = "graph.changed";
export type GraphChanged = SessionsChanged;

/** The graph an answer is about. Refused, there is nothing in the answer but this. */
export type GraphSeen = {
  /** Absolute, and as it is shown; `null`: the settings name none that can be used. */
  folder: { path: string; shown: string } | null;
  /** `new`: there is none yet, and the first thing written starts it. */
  state: "ready" | "new" | "refused";
  /** Why it is refused; else `null`. */
  problem: string | null;
  signals: number;
  /** Sessions included. */
  entities: number;
  links: number;
};

/** A page of a list. */
export type GraphPage = {
  /** What to pass as `after` for the next page; `null`: this was the last one. */
  next: string | null;
  /** The list is another one than when `after` was given, so this is its first page again. */
  startedOver: boolean;
};

/** An entity that is no session. */
export type TopicNamed = { id: string; name: string; type: string };
/** `inGraph`: false: no entity of the graph; the id is then Pomade's, or what the signal names, and the name the one Pomade shows, else the id. */
export type ProjectNamed = { id: string; name: string; inGraph: boolean };
export type SessionNamed = {
  id: string;
  /** As the app calls it, else as the graph does. */
  name: string;
  /** The day it began. */
  date: string | null;
  agent: string | null;
  /** The app lists the session: it can be opened. */
  inApp: boolean;
};
/** `signals`: how many are linked to it, those marked as wrong left out. */
export type TopicCounted = TopicNamed & { signals: number };
export type SignalNamed = { id: string; type: string; text: string; status: string };

export type SignalRow = SignalNamed & Grounds & {
  quote: string | null;
  /** When it was said, a day or a time; `dateFrom` `session`: only the day its session began is known. */
  date: string | null;
  dateFrom: "said" | "session" | null;
  /** What it holds for. Empty: everywhere. `null`: not known. */
  projects: ProjectNamed[] | null;
  /** Who says so: the signal, the session it comes from, or that it is about a project or an app. */
  projectsFrom: "signal" | "session" | "about" | null;
  /** The first one it comes from, and how many there are. */
  session: SessionNamed | null;
  sessionCount: number;
  /** What it is about, then what else takes part. */
  topics: TopicNamed[];
  /** It and another signal contradict each other, and the user has not settled it. */
  contradicts: boolean;
};

export type GraphLatelyParams = {
  /** In groups; absent: one list of pieces. */
  by?: LatelyGroups;
  /** Without `by`: only the pieces of this group (`LatelyProject.group`). */
  group?: string;
  /** Only what is linked to nothing, neither to a signal nor to an entity; the sessions a signal comes from do not count. */
  orphans?: boolean;
  after?: string;
  /** Pieces a page, 1 to 200, absent 50; with `by` groups a page, 1 to 50, absent 10. */
  limit?: number;
};
export type LatelyGroups = "session" | "project";
export const LATELY_GROUPS: readonly LatelyGroups[] = ["session", "project"];
/** What became of a session's find: `replaces` and `contradicts` with the signal it is about, when that is known. */
export type Outcome = { verdict: NonNullable<KnowledgeFind["verdict"]>; target: string | null };
export const VERDICTS = ["new", "repeat", "replaces", "contradicts"] as const satisfies readonly Outcome["verdict"][];
export type LatelyRow = SignalRow & { /** `null`: the app's database does not know it. */ outcome: Outcome | null };
/** `repeated`: another find said the same and added its proof. `replaced`: another signal took its place. `marked`: the user marked it as wrong. */
export type ChangeKind = "added" | "repeated" | "replaced" | "marked";
/** The last thing that happened to a signal, as far as it is known when. */
export type Change = {
  what: ChangeKind;
  /** With `app` the time the app wrote it, ISO 8601; with `session` only the day of the session is known, and it was that day or later; `null`: not even
   *  that. */
  at: string | null;
  atFrom: "app" | "session" | null;
  /** The session whose find did it, which need not be `SignalRow.session`, the first one; `null` with `marked`, or when there is none. */
  session: SessionNamed | null;
  /** With `replaced`: by which. */
  by: SignalNamed | null;
};
/** A signal with its last change; `outcome` is that of the find that did it. */
export type LatelyPiece = LatelyRow & { change: Change };
/** The pieces that hold for a project. One that holds for several is in each. */
export type LatelyProject = {
  /** `everywhere`: what holds for all; `null`: of which it is not known. */
  project: ProjectNamed | "everywhere" | null;
  /** What `GraphLatelyParams.group` takes, to page through all of it. */
  group: string;
  /** The first 20, newest first. */
  pieces: LatelyPiece[];
  more: number;
};
export type LatelySession = {
  /** `null`: signals that come from no session. */
  session: SessionNamed | null;
  /** When the app wrote what it found in it, ISO 8601; `null`: something else did, or that is not known. */
  addedAt: string | null;
  signals: LatelyRow[];
  /** Signals of the session that are not in `signals`; a search with the session as `topic` has them all. */
  more: number;
};
/** Newest first: by when the app wrote it, else by the session's day; those without either last. */
export type GraphLately = GraphSeen &
  GraphPage & {
    /** Pieces or groups in all. */
    total: number;
    /** With `orphans` the entities that are linked to nothing; else empty. */
    topics: TopicCounted[];
    /** Of these in all: they come before the pieces or groups, over as many pages as it takes. */
    topicsTotal: number;
    /** Why outcomes and the times of the app are missing although it may know them: its database cannot be used. */
    databaseProblem: string | null;
  } & ({ by: null; pieces: LatelyPiece[] } | { by: "session"; sessions: LatelySession[] } | { by: "project"; projects: LatelyProject[] });

export type GraphSearchParams = {
  /** Words, all of which must match, the last one also as the beginning of a word; the id of a signal; or a topic's id, name or other name. */
  text?: string;
  /** Only what is linked to this entity; a session's id: what comes from it. */
  topic?: string;
  /** Only what comes from the session of this id, what it only repeated too. */
  session?: string;
  /** Only what comes from a session with this in its name, as `SessionNamed.name` has it, case ignored. With `session`, both hold. */
  sessionName?: string;
  /** Only signals of which a find had this verdict: with `session` or `sessionName` a find of those sessions, else of any. A signal has several when
   *  several finds are of it. */
  outcome?: Outcome["verdict"];
  /** A project's id, as rows and `choices` have it. */
  project?: string;
  types?: string[];
  /** Days, both included. */
  from?: string;
  to?: string;
  /** Signals that were replaced too. */
  replaced?: boolean;
  /** Signals the user marked as wrong too; `only`: these and no others. */
  disputed?: boolean | "only";
  /** Only signals without a date. */
  undated?: boolean;
  /** As `GraphLatelyParams.orphans`. An entity has no project, type or date: with one of these filters only signals are found. */
  orphans?: boolean;
  /** What is newer, where the words match as well: absent, by `SignalRow.date`; `changed`, by the last change. */
  order?: "changed";
  /** In groups, the one with the first result first. A signal that holds for several projects is in each. */
  by?: LatelyGroups;
  after?: string;
  /** Rows a page, 1 to 200; absent: 50. */
  limit?: number;
};
/** `signals`: how many come from it, those marked as wrong left out, whatever else the search asks for. */
export type SessionCounted = SessionNamed & { signals: number };
/** Where the words matched: from (included) and to (not included), in UTF-16 units, in order, none within another. */
export type Matches = { text: [number, number][]; quote: [number, number][] };
/** `group`: with `by`, the one of `GraphFound.groups` it stands in; else `null`. */
export type FoundRow = LatelyPiece & { matches: Matches; group: string | null };
export type FoundGroup = {
  group: string;
  /** By session; `null`: signals that come from none. */
  session: SessionNamed | null;
  /** By project, as `LatelyProject.project`; by session what its first result holds for, `null` when that is several. */
  project: LatelyProject["project"];
  /** Results in it, on all pages. */
  items: number;
};
export type GraphFound = GraphSeen &
  GraphPage & {
    /** The entity all of whose signals are in the result: `topic` of the params, or the one that `text` names. A session, too. */
    topic: TopicNamed | null;
    /** Entities the text may mean, at most 8; with `orphans` those that are linked to nothing, page by page, before the signals. */
    topics: TopicCounted[];
    /** Entities in all, over all pages. */
    topicsTotal: number;
    /** The sessions of the graph that `session` and `sessionName` mean, the newest first, at most 20; without the two, empty. */
    sessions: SessionCounted[];
    /** Of these in all. */
    sessionsTotal: number;
    /** With a topic its signals first; then the best match first, else the newest. */
    items: FoundRow[];
    /** Signals in all, each once. */
    total: number;
    /** With `by`: the groups of `items`, in their order. */
    groups: FoundGroup[];
    /** What matches and is left out: replaced and disputed ones not asked for, and, with a period, those without a date. */
    leftOut: { replaced: number; disputed: number; undated: number };
    /** What the filters can be set to, with how many signals of the graph each has, the most first. */
    choices: { types: { type: string; signals: number }[]; projects: (ProjectNamed & { signals: number })[] };
    /** As in `GraphLately`. */
    databaseProblem: string | null;
  };

export type GraphNodeParams = {
  id: string;
  /** Neighbours of each group, 1 to 50; absent: 12. */
  limit?: number;
};
export type SignalWhole = SignalRow & {
  kind: "signal";
  confidence: string;
  recurrence: number;
  /** The finds it comes from, by name. */
  sources: string[];
  /** The graph's own note. */
  note: string | null;
  /** A document that says it already. */
  document: string | null;
  /** All it comes from; for one put together of others, theirs. */
  sessions: SessionNamed[];
  replaces: SignalNamed[];
  replacedBy: SignalNamed[];
  /** When and why the user marked it as wrong; `null`: not here, though another tool may have set it to `disputed`. */
  mark: Mark | null;
};
export type EntityWhole = TopicNamed & {
  kind: "entity";
  aka: string[];
  note: string | null;
  /** Signals linked to it, by status. */
  signals: { active: number; replaced: number; disputed: number };
  /** The same by type, without the disputed ones; the most first. */
  types: { type: string; signals: number }[];
  /** Of a session. */
  session: SessionNamed | null;
};

/** Neighbours of one kind, the nearest first, and how many there was no room for. */
export type NeighbourGroup<T> = { items: T[]; more: number };
/** How a neighbour stands to the signal that was asked for: it replaces, contradicts or supports it, or was `replaced` or is `supported` by it. */
export type SignalRelation = "replaces" | "contradicts" | "replaced" | "supports" | "supported";
export type LinkedSignal = SignalNamed & {
  relations: SignalRelation[];
  /** They contradict each other and the user said that both hold. */
  bothHold: boolean;
};
export type LinkedTopic = TopicNamed & { /** The links' own words: `about`, `involves`, `uses`, … */ rels: string[] };
export type AlikeSignal = SignalNamed & {
  /** 0 to 1: how much of the words is shared, the rare ones above all. */
  likeness: number;
  /** The topics both have, the rarest first. */
  shared: TopicNamed[];
};
export type NeighbourLink = {
  from: string;
  to: string;
  rel: string;
  /** The signal that tells of a link between entities; `there`: false: the graph has it no more. */
  evidence: { id: string; there: boolean } | null;
};
/** A signal has `linked`, `topics` and `alike`; an entity `topics` and `latest`. The other groups are empty. */
export type Neighbours = {
  linked: NeighbourGroup<LinkedSignal>;
  topics: NeighbourGroup<LinkedTopic>;
  /** Signals that share a topic, by their words; no replaced, disputed or linked ones. `more`: all others that share one. */
  alike: NeighbourGroup<AlikeSignal>;
  /** The newest signals that hold. */
  latest: NeighbourGroup<SignalNamed & Pick<SignalRow, "date" | "dateFrom">>;
  /** Every link of the graph among all of these and with the node, each once. */
  links: NeighbourLink[];
};
export type GraphNodeAnswer = GraphSeen & {
  /** `null`: the graph has no such node. */
  node: SignalWhole | EntityWhole | null;
  neighbours: Neighbours | null;
  /** Why `mark` may be missing: the app's database cannot be used. */
  databaseProblem: string | null;
};
