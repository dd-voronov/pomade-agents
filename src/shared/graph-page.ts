// The knowledge graph as it is looked through (docs/CONTRACTS.md "Looking through the knowledge graph"): what was added lately, what is known of
// something, and one node with its neighbours.
//
// What a graph does not hold (a quote, a date, a project) is `null`, never an error, and so is a node that is gone. The shapes are type
// aliases, so they are JSON values to the broker as they are.

import type { KnowledgeFind, Mark } from "./analysis-runs.ts";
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
/** `inGraph`: false: no entity of the graph; the id is then Pomade's, or what the signal names. */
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
export type SignalNamed = { id: string; type: string; text: string; status: string };

export type SignalRow = SignalNamed & {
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
};

export type GraphLatelyParams = {
  after?: string;
  /** Sessions a page, 1 to 50; absent: 10. */
  limit?: number;
};
/** What became of a session's find: `replaces` and `contradicts` with the signal it is about, when that is known. */
export type Outcome = { verdict: NonNullable<KnowledgeFind["verdict"]>; target: string | null };
export type LatelyRow = SignalRow & { /** `null`: the app's database does not know it. */ outcome: Outcome | null };
export type LatelySession = {
  /** `null`: signals that come from no session. */
  session: SessionNamed | null;
  /** When the app wrote what it found in it, ISO 8601; `null`: something else did, or that is not known. */
  addedAt: string | null;
  signals: LatelyRow[];
  /** Signals of the session that are not in `signals`; a search with the session as `topic` has them all. */
  more: number;
};
export type GraphLately = GraphSeen &
  GraphPage & {
    /** Newest first: by when it was added, else by the session's day; those without either last. */
    sessions: LatelySession[];
    /** Sessions in all. */
    total: number;
    /** Why outcomes and `addedAt` are missing although the app may know them: its database cannot be used. */
    databaseProblem: string | null;
  };

export type GraphSearchParams = {
  /** Words, all of which must match, the last one also as the beginning of a word; the id of a signal; or a topic's id, name or other name. */
  text?: string;
  /** Only what is linked to this entity; a session's id: what comes from it. */
  topic?: string;
  /** A project's id, as rows and `choices` have it. */
  project?: string;
  types?: string[];
  /** Days, both included. */
  from?: string;
  to?: string;
  /** Signals that were replaced, or marked as wrong, too. */
  replaced?: boolean;
  disputed?: boolean;
  after?: string;
  /** Rows a page, 1 to 200; absent: 50. */
  limit?: number;
};
/** Where the words matched: from (included) and to (not included), in UTF-16 units, in order, none within another. */
export type Matches = { text: [number, number][]; quote: [number, number][] };
export type FoundRow = SignalRow & { matches: Matches };
export type GraphFound = GraphSeen &
  GraphPage & {
    /** The entity all of whose signals are in the result: `topic` of the params, or the one that `text` names. A session, too. */
    topic: TopicNamed | null;
    /** Entities the text may mean, at most 8, with how many signals are linked to each. */
    topics: (TopicNamed & { signals: number })[];
    /** With a topic its signals first; then the best match first, else the newest. */
    items: FoundRow[];
    total: number;
    /** What matches and is left out: replaced and disputed ones not asked for, and, with a period, those without a date. */
    leftOut: { replaced: number; disputed: number; undated: number };
    /** What the filters can be set to, with how many signals of the graph each has, the most first. */
    choices: { types: { type: string; signals: number }[]; projects: (ProjectNamed & { signals: number })[] };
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
