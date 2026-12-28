// The map of the knowledge graph (docs/contracts/knowledge-graph.md "The map of the graph"): the whole graph as areas, dots and links, asked for in parts.
//
// - **The backend holds the map, the page what is on its screen.** `graph.map` gives the areas; everything else is asked for as it comes into view.
// - **One map has one mark.** `GraphMap.map` stands for the graph, for what is hidden and for the day ("new" depends on it). Every other question names the
//   mark it is about, and is answered from that very map or with `{ stale: true }`: then `graph.map` is asked again. So nothing of two maps is ever mixed.
//   The same mark means the same places, also after a restart: a page that gets the mark it has goes on with what it shows.
// - **When to ask again.** On `graph.changed` and on `graphMap.changed` (the settings of the map) ask `graph.map`. An older map is answered for until somebody
//   has asked for a newer one, so a page can go on with it meanwhile.
// - **Numbers.** Rows call a node by its number, a place in the graph's file. While `GraphMap.numbers` stays the same, a node has the same number on every map:
//   with other things hidden, and when pieces were added at the graph's end. When `numbers` is another one, nothing the page holds by number is good any more.
//   A node's id comes with `graph.mapNames` and with every card; a card can be asked for by either. What is kept or opened elsewhere is always the id.
// - **From the old map to the new one.** The page keeps the dots it has on the screen. Each names a piece that stands for it (`DOT.first`), so with the new mark
//   `graph.mapPlaces` says where those pieces stand now; the dots glide there while the new map's dots appear. The backend keeps no old map for this.
// - **Units.** Places are in the map's own units. At level L of the dots one unit is 2^L pixels; dots of one area stand 0.72 or more apart unless it is crowded.
// - **Rows of numbers** pass the broker as one text: Float32, little-endian, base64. `rowsIn` reads it, `rowsText` makes it.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import type { GraphSeen, SignalNamed, SignalRow } from "./graph-page.ts";
import type { SessionsChanged } from "./sessions.ts";

/** No params; answers `GraphMap`. The first question after a change takes up to a second or two in a large graph. */
export const GRAPH_MAP_METHOD = "graph.map";
/** Params `MapTilesParams`; answers `MapTiles`. */
export const GRAPH_MAP_TILES_METHOD = "graph.mapTiles";
/** Params `MapTopicsParams`; answers `MapTopics`. */
export const GRAPH_MAP_TOPICS_METHOD = "graph.mapTopics";
/** Params `MapLinksParams`; answers `MapLinks`. */
export const GRAPH_MAP_LINKS_METHOD = "graph.mapLinks";
/** Params `MapNodeParams`; answers `MapAround`. */
export const GRAPH_MAP_AROUND_METHOD = "graph.mapAround";
/** Params `MapNamesParams`; answers `MapNames`. */
export const GRAPH_MAP_NAMES_METHOD = "graph.mapNames";
/** Params `MapPlacesParams`; answers `MapPlaces`. */
export const GRAPH_MAP_PLACES_METHOD = "graph.mapPlaces";
/** Params `MapSpotsParams`; answers `MapSpots`: where nodes known by their ids are, such as what `graph.search` found. */
export const GRAPH_MAP_SPOTS_METHOD = "graph.mapSpots";
/** Params `MapCardParams`; answers `MapCard`. */
export const GRAPH_MAP_CARD_METHOD = "graph.mapCard";
/** Params `MapLinkParams`; answers `MapLinkCard`. */
export const GRAPH_MAP_LINK_METHOD = "graph.mapLink";
/** Params `MapTieParams`; answers `MapTieCard`. */
export const GRAPH_MAP_TIE_METHOD = "graph.mapTie";
/** No params; answers `GraphMapSettings`. */
export const SETTINGS_GRAPH_MAP_METHOD = "settings.graphMap";
/** Params `SetGraphMapParams`; answers `GraphMapSettings`. */
export const SETTINGS_SET_GRAPH_MAP_METHOD = "settings.setGraphMap";

/** Published by the backend, unqualified, when the settings of the map changed, through the app or by hand in the file; payload `GraphMapChanged`. */
export const GRAPH_MAP_CHANGED_EVENT = "graphMap.changed";
export type GraphMapChanged = SessionsChanged;

// ── Settings ──

export const MAP_LOOKS = ["auto", "night", "ink"] as const;
/** `night`: night sky; `ink`: ink on paper; `auto`, the first: night sky in a dark theme of Pomade, ink on paper in a light one. */
export type MapLook = (typeof MAP_LOOKS)[number];

export type GraphMapSettings = {
  /** Why they cannot be changed now; `null`: they can. */
  off: string | null;
  /** What in the file cannot be used and counts as not there; `null`: nothing. */
  problem: string | null;
  look: MapLook;
  /** Single nodes that are hidden, by id, also ones the graph has not (any more). The user's own node is not among them: `user`. */
  hidden: string[];
  /** Whole kinds: the entity types of the graph. A rule, so what comes later is hidden too. */
  hiddenKinds: string[];
  /** The user's own node is shown. From the start it is not. */
  user: boolean;
  /** What is linked to nothing is shown. From the start it is not. */
  orphans: boolean;
};

/** What is to be changed; the rest stays. The user's own node may be named in `hide` and `show` as any other: that sets `user`. */
export type SetGraphMapParams = {
  look?: MapLook;
  hide?: string[];
  /** Takes single nodes out of the hidden ones. One whose kind is hidden stays hidden with it: `MapHiddenBy` says so, and `showKinds` shows the kind. */
  show?: string[];
  hideKinds?: string[];
  showKinds?: string[];
  user?: boolean;
  orphans?: boolean;
};

/** Why a node is not on the map: it was hidden itself, its kind is, or it is the user's own node and that is not shown. `null`: it is not hidden. */
export type MapHiddenBy = "node" | "kind" | "user" | null;

// ── Rows of numbers ──

/** The levels of the dots, from the farthest, 0, to the finest, where each dot is one piece. */
export const MAP_FINEST = 6;
/** The side of a tile in the map's units: 512 pixels at the level's scale. Tile (x, y) reaches from `x * side` to `(x + 1) * side`. */
export const mapTileSide = (level: number): number => 512 / 2 ** level;

/** Numbers of a dot. At the finest level it is one piece; at the others those that stand close together, of one area and one topic, are one dot. */
export const DOT_WIDTH = 16;
export const DOT = {
  x: 0,
  y: 1,
  /** The dot of the level above that it goes into (its own place at level 0): for moving between two levels without a jump. */
  intoX: 2,
  intoY: 3,
  /** The topic it stands with, or its area's middle when it stands with none. */
  topicX: 4,
  topicY: 5,
  /** Pieces in it. */
  count: 6,
  /** Pieces in the one it goes into. */
  intoCount: 7,
  /** The index in `GraphMap.areas`. */
  area: 8,
  /** The piece's number when it is one piece, else -1. */
  piece: 9,
  /** The share of its pieces that are new, 0 to 1. */
  fresh: 10,
  /** How many dots of this level go into the one above. */
  intoDots: 11,
  /** How far from its place its pieces stand at most; 0 for one piece. */
  reach: 12,
  /** The topic's number, -1 for none. */
  topic: 13,
  /** `fresh` of the one it goes into. */
  intoFresh: 14,
  /** The number of one of its pieces, which stands for the dot: for `graph.mapPlaces` on another map. */
  first: 15,
} as const;

/** Numbers of a link near by. */
export const LINK_WIDTH = 8;
export const LINK = {
  fromX: 0,
  fromY: 1,
  toX: 2,
  toY: 3,
  /** The index in `GraphMap.rels`. */
  rel: 4,
  /** The link's number, for `graph.mapLink`. */
  link: 5,
  /** 1: it leads to a thing far away, and only its beginning is to be drawn. */
  far: 6,
  /** The area its piece stands in, -1 for none. */
  area: 7,
} as const;

/** Numbers of a neighbor in `MapAround`. */
export const NEIGHBOR_WIDTH = 10;
export const NEIGHBOR = {
  x: 0,
  y: 1,
  node: 2,
  /** The index in `GraphMap.kinds`; -1: a piece. */
  kind: 3,
  /** Of the link, as in `LINK`. */
  rel: 4,
  link: 5,
  /** Where it stands; -1: in no area. Of a thing that is an area itself, that one. */
  area: 6,
  /** Pieces linked to it; 1 for a piece. */
  count: 7,
  /** In `second`: the place of the one between. In `first`: the node's own. */
  viaX: 8,
  viaY: 9,
} as const;

/** Rows as one text for the broker. */
export function rowsText(rows: Float32Array): string {
  const bytes = new Uint8Array(rows.buffer, rows.byteOffset, rows.byteLength);
  const parts: string[] = [];
  for (let at = 0; at < bytes.length; at += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(at, at + 0x8000)));
  return btoa(parts.join(""));
}
/** The rows of such a text; one that is cut off or none at all gives those that are whole. */
export function rowsIn(text: string): Float32Array {
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    return new Float32Array(0);
  }
  const bytes = new Uint8Array(binary.length - (binary.length % 4));
  for (let at = 0; at < bytes.length; at += 1) bytes[at] = binary.charCodeAt(at);
  return new Float32Array(bytes.buffer);
}

// ── The map ──

export type MapArea = {
  /** The thing the area is; `null`: General, for pieces that belong to no area. There is at most one, and it is the last. */
  node: number | null;
  id: string | null;
  /** Of General "General". */
  name: string;
  /** Its entity type; of General `null`. */
  kind: string | null;
  /** The middle and the radius of its disc. No two discs overlap. Some of its dots lean out towards the area they also belong to; those of General never do. */
  x: number;
  y: number;
  r: number;
  /** Pieces that belong to it, those that stand in a smaller area too. */
  linked: number;
  /** Pieces that stand in it. */
  standing: number;
  /** The day of its newest piece, `YYYY-MM-DD`; `null`: of none it is known. */
  newest: string | null;
  /** The share of those standing in it that are new: of the last `MAP_NEW_DAYS` days. */
  fresh: number;
};
/** A piece is new for so many days. */
export const MAP_NEW_DAYS = 14;

/** A thing with its place: a topic, a session, the user. */
export type MapThing = { node: number; id: string; name: string; kind: string; x: number; y: number; /** Pieces linked to it. */ count: number };
/** Pieces that are linked to both areas `a` and `b`, indexes in `areas`. */
export type MapTie = { a: number; b: number; count: number };
/** A kind for the quick picks. `count`: its things, the user's own node left out. */
export type MapKind = { kind: string; count: number; hidden: boolean };
export type MapHidden = { id: string; name: string; /** `null`: a piece. */ kind: string | null; /** Pieces linked to it; 1 for a piece. */ count: number };

export type GraphMap = GraphSeen & {
  /** The mark, for every other question; `null`: there is no map, for the graph is refused or holds nothing (`state`, `problem`, `signals`). */
  map: string | null;
  /** While it stays the same, so do the nodes' numbers. */
  numbers: string;
  /** What the rows' numbers for kinds and links stand for: entity types, and `rel`s of the graph's links. */
  kinds: string[];
  rels: string[];
  /** The largest first, General last. None when no piece is on the map. */
  areas: MapArea[];
  /** The rectangle around all areas; orphans stand around it. */
  bounds: { x0: number; y0: number; x1: number; y1: number };
  /** The strongest first, at most 260. General has none. */
  ties: MapTie[];
  /** The user's own node, whether it is shown (`settings.user`) or not; `null`: the graph has none. `ties`: how many pieces of each area are linked to it. */
  user: (MapThing & { ties: { area: number; count: number }[] }) | null;
  /** What is linked to nothing, whether it is shown (`settings.orphans`) or not: how many, and rows of `number, x, y`. */
  orphans: { count: number; rows: string };
  /** The largest thing that is linked to a third of the pieces or more and not hidden: the hint to hide it. Never a person. Whether the user said to keep it
   *  is the page's to remember. */
  tooLarge: { id: string; name: string; kind: string; /** 0 to 1. */ share: number } | null;
  /** Single nodes that are hidden and that the graph has, the last hidden first. The user's own node, not shown, is the first. */
  hidden: MapHidden[];
  /** Every kind the graph has but sessions, the most things first. */
  hiddenKinds: MapKind[];
  /** Pieces on the map: neither hidden nor orphans. */
  pieces: number;
  settings: GraphMapSettings;
};

/** The backend has another map by now, or none of this mark: ask `graph.map`, and forget what was asked for. */
export type MapStale = { stale: true };
export type MapPart<T> = MapStale | ({ stale: false } & T);

export type MapTilesParams = { map: string; /** 0 to `MAP_FINEST`. */ level: number; /** `[x, y]`, at most 64. */ tiles: [number, number][] };
/** For each tile asked for, in that order, its dots: rows of `DOT_WIDTH`. */
export type MapTiles = MapPart<{ tiles: string[] }>;

export type MapTopicsParams = { map: string; /** Indexes in `areas`, at most 128. */ areas: number[] };
/** For each area asked for, in that order: the things that stand in it, each amid its pieces, the largest first. No sessions. */
export type MapTopics = MapPart<{ topics: MapThing[][] }>;

export type MapLinksParams = { map: string; x0: number; y0: number; x1: number; y1: number };
/** For the nearest level: the links of the pieces in a rectangle, and the sessions that stand in it. */
export type MapLinks = MapPart<{ /** Rows of `LINK_WIDTH`, at most 5,000. */ links: string; /** There are more than that. */ more: boolean; sessions: MapThing[] }>;

export type MapNodeParams = { map: string } & ({ id: string } | { node: number });
/** What is linked to a node, and what to that. The way does not go on through a giant (`giant`), so a giant has no `second`. */
export type MapAround = MapPart<{
  /** `null`: the graph has no such node, or it is hidden or has no place on the map. */
  around: {
    node: number;
    id: string;
    x: number;
    y: number;
    area: number;
    giant: boolean;
    /** Neighbors in all; `first` has at most 1,600 of them, taken evenly. */
    total: number;
    /** Rows of `NEIGHBOR_WIDTH`. */
    first: string;
    /** The same, at most 500. */
    second: string;
    /** Names of the things among `first`, and of the pieces when there are fewer than 40 neighbors; by number. */
    names: Record<string, string>;
  } | null;
}>;
/** A thing with so many pieces is a giant. */
export const MAP_GIANT = 50;

export type MapNamesParams = { map: string; /** Numbers, at most 500. */ nodes: number[] };
/** In the order asked for; `null`: there is no such node. `kind` `null`: a piece, and `name` the beginning of its text. */
export type MapNames = MapPart<{ names: ({ id: string; name: string; kind: string | null } | null)[] }>;

export type MapPlacesParams = { map: string; /** Numbers, at most 20,000. */ nodes: number[] };
/** Rows of `x, y` in the order asked for; NaN for what has no place on this map. */
export type MapPlaces = MapPart<{ places: string }>;

export type MapSpotsParams = { map: string; /** At most 200. */ ids: string[] };
export type MapSpot = {
  node: number;
  /** `null`: it is hidden, or a thing without pieces. */
  place: { x: number; y: number } | null;
  /** The index of the area it stands in or is; `null`: none, for it is an orphan, the user, or has no place. */
  area: number | null;
  hiddenBy: MapHiddenBy;
  /** It is linked to nothing: on the map only while `settings.orphans`. */
  orphan: boolean;
};
/** In the order asked for; `null`: the graph has no such node. */
export type MapSpots = MapPart<{ spots: (MapSpot | null)[] }>;

// ── Cards ──

/** A node a card names. `kind` `null`: a piece, and `type` is its signal type. */
export type MapRef = { node: number; id: string; name: string; kind: string | null; type: string | null };
/** A piece with its day; `null`: not known. */
export type MapDated = SignalNamed & { node: number; date: string | null };
/** A link as seen from the card's node: `out`: it leads from it. */
export type MapLinked = MapRef & { rel: string; out: boolean; link: number; /** Pieces linked to it; 1 for a piece. */ count: number };

/** `area`: the index of General, which is no node; any area can be asked for so. */
export type MapCardParams = MapNodeParams | { map: string; area: number };
export type MapThingCard = MapRef & {
  card: "thing";
  spot: MapSpot;
  /** What the graph notes of it. */
  note: string | null;
  /** It is an area. */
  isArea: boolean;
  /** As in `MapArea`; `standing` is 0 when it is none. */
  linked: number;
  standing: number;
  /** Of all pieces of the graph, 0 to 1. */
  share: number;
  /** The newest 4 pieces that belong to it, newest first; of what is no area, those linked to it. */
  newest: MapDated[];
  /** Other things linked to it, those with the fewest pieces first, at most 20, and how many more there are. */
  links: MapLinked[];
  moreLinks: number;
};
export type MapGeneralCard = { card: "general"; area: number; standing: number; newest: MapDated[] };
export type MapPieceCard = MapRef & {
  card: "piece";
  spot: MapSpot;
  /** All that a row of the list has: text, quote, day, projects, sessions, topics. */
  piece: SignalRow;
  /** Its links to other pieces and to things, pieces first; its sessions are in `piece`. */
  links: MapLinked[];
};
export type MapCard = MapPart<{ /** `null`: there is no such node or area. */ card: MapThingCard | MapGeneralCard | MapPieceCard | null }>;

export type MapLinkParams = { map: string; /** The link's number. */ link: number };
export type MapLinkCard = MapPart<{
  link: {
    rel: string;
    from: MapRef;
    to: MapRef;
    /** The session it comes from, with its day; `null`: not known. */
    session: SignalRow["session"];
    date: string | null;
    /** Between two things: the piece that tells of it. */
    told: MapRef | null;
    /** Why, where the graph holds that. */
    why: string | null;
    /** On `contradicts`: the user said that both hold. */
    bothHold: boolean;
  } | null;
}>;

export type MapTieParams = { map: string; /** Indexes in `areas`; `"user"`: the user's own node. */ a: number | "user"; b: number };
export type MapTieCard = MapPart<{ tie: { a: MapRef; b: MapRef; count: number; /** At most 5. */ newest: MapDated[] } | null }>;

// ── Whether an answer is well formed ──

type Shape = Record<string, unknown>;
type Check = (v: unknown) => boolean;
const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const isText: Check = (v) => typeof v === "string";
const isNumber: Check = (v) => typeof v === "number";
const isFlag: Check = (v) => typeof v === "boolean";
const or = (is: Check): Check => (v) => v === null || is(v);
const all = (is: Check): Check => (v) => Array.isArray(v) && v.every(is);
const has = (keys: Record<string, Check>): Check => (v) => isObject(v) && Object.entries(keys).every(([key, is]) => is(v[key]));
const part = (keys: Record<string, Check>): Check => (v) => isObject(v) && (v.stale === true || (v.stale === false && has(keys)(v)));

export const isMapLook = (v: unknown): v is MapLook => (MAP_LOOKS as readonly unknown[]).includes(v);
export const isGraphMapSettings = (v: unknown): v is GraphMapSettings =>
  has({ off: or(isText), problem: or(isText), look: isMapLook, hidden: all(isText), hiddenKinds: all(isText), user: isFlag, orphans: isFlag })(v);

const isArea = has({ node: or(isNumber), id: or(isText), name: isText, kind: or(isText), x: isNumber, y: isNumber, r: isNumber, linked: isNumber, standing: isNumber, newest: or(isText), fresh: isNumber });
const isThing = has({ node: isNumber, id: isText, name: isText, kind: isText, x: isNumber, y: isNumber, count: isNumber });
const isTie = has({ count: isNumber });
export const isGraphMap = (v: unknown): v is GraphMap =>
  has({
    folder: or(has({ path: isText, shown: isText })),
    state: isText,
    problem: or(isText),
    signals: isNumber,
    map: or(isText),
    numbers: isText,
    kinds: all(isText),
    rels: all(isText),
    areas: all(isArea),
    bounds: has({ x0: isNumber, y0: isNumber, x1: isNumber, y1: isNumber }),
    ties: all((tie) => isTie(tie) && has({ a: isNumber, b: isNumber })(tie)),
    user: or((user) => isThing(user) && has({ ties: all((tie) => isTie(tie) && has({ area: isNumber })(tie)) })(user)),
    orphans: has({ count: isNumber, rows: isText }),
    tooLarge: or(has({ id: isText, name: isText, kind: isText, share: isNumber })),
    hidden: all(has({ id: isText, name: isText, kind: or(isText), count: isNumber })),
    hiddenKinds: all(has({ kind: isText, count: isNumber, hidden: isFlag })),
    pieces: isNumber,
    settings: isGraphMapSettings,
  })(v);

const isRef = has({ node: isNumber, id: isText, name: isText, kind: or(isText), type: or(isText) });
const isSpot = has({ node: isNumber, place: or(has({ x: isNumber, y: isNumber })), area: or(isNumber), hiddenBy: or(isText), orphan: isFlag });
const isDated = has({ node: isNumber, id: isText, type: isText, text: isText, date: or(isText) });
const areLinked = all((one) => isRef(one) && has({ rel: isText, out: isFlag, link: isNumber, count: isNumber })(one));
const isThingCard: Check = (v) => isRef(v) && has({ spot: isSpot, isArea: isFlag, linked: isNumber, standing: isNumber, share: isNumber, newest: all(isDated), links: areLinked, moreLinks: isNumber })(v);
const isPieceCard: Check = (v) => isRef(v) && has({ spot: isSpot, piece: has({ id: isText, type: isText, text: isText, status: isText, topics: all(isObject), session: or(isObject) }), links: areLinked })(v);
const isGeneralCard = has({ area: isNumber, standing: isNumber, newest: all(isDated) });
const isCard: Check = (v) => isObject(v) && (v.card === "thing" ? isThingCard(v) : v.card === "piece" ? isPieceCard(v) : v.card === "general" && isGeneralCard(v));

export const isMapTiles = (v: unknown): v is MapTiles => part({ tiles: all(isText) })(v);
export const isMapTopics = (v: unknown): v is MapTopics => part({ topics: all(all(isThing)) })(v);
export const isMapLinks = (v: unknown): v is MapLinks => part({ links: isText, more: isFlag, sessions: all(isThing) })(v);
export const isMapAround = (v: unknown): v is MapAround =>
  part({ around: or(has({ node: isNumber, id: isText, x: isNumber, y: isNumber, area: isNumber, giant: isFlag, total: isNumber, first: isText, second: isText, names: isObject })) })(v);
export const isMapNames = (v: unknown): v is MapNames => part({ names: all(or(has({ id: isText, name: isText, kind: or(isText) }))) })(v);
export const isMapPlaces = (v: unknown): v is MapPlaces => part({ places: isText })(v);
export const isMapSpots = (v: unknown): v is MapSpots => part({ spots: all(or(isSpot)) })(v);
export const isMapCard = (v: unknown): v is MapCard => part({ card: or(isCard) })(v);
export const isMapLinkCard = (v: unknown): v is MapLinkCard =>
  part({ link: or(has({ rel: isText, from: isRef, to: isRef, session: or(isObject), date: or(isText), told: or(isRef), why: or(isText), bothHold: isFlag })) })(v);
export const isMapTieCard = (v: unknown): v is MapTieCard => part({ tie: or(has({ a: isRef, b: isRef, count: isNumber, newest: all(isDated) })) })(v);
