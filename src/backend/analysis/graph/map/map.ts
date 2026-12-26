// The map of the graph as it is asked for (docs/contracts/knowledge-graph.md "The map of the graph"; how it is made: docs/modules/analysis/map.md).
//
// - **Nothing is laid out until somebody asks** for a map, and all of it is let go when nobody has asked for `IDLE_MS`.
// - **One map at a time.** It is made in slices, so that the backend answers others meanwhile, and questions about the map before are answered until
//   the new one is whole. Who asks while one is made waits, and then gets what holds by then: of many changes one after another only the last is drawn.

import { createHash } from "node:crypto";
import { join } from "node:path";

import type { GraphMap, GraphMapSettings, MapAround, MapCard, MapCardParams, MapLinkCard, MapLinkParams, MapLinks, MapLinksParams, MapNames, MapNamesParams, MapNodeParams, MapPart, MapPlaces, MapPlacesParams, MapSpots, MapSpotsParams, MapTieCard, MapTieParams, MapTiles, MapTilesParams, MapTopics, MapTopicsParams, SetGraphMapParams } from "../../../../shared/graph-map.ts";
import { rowsText } from "../../../../shared/graph-map.ts";
import type { GraphMapSetting } from "../../../settings/graph-map-keys.ts";
import type { GraphLook, KnowledgeGraph } from "../graph.ts";
import { pieceTellers, seenOf, type GraphReadsOptions, type PieceTeller } from "../page.ts";
import type { Graph } from "../shape.ts";
import { areaCard, linkCard, nodeCard, tieCard } from "./cards.ts";
import { drawMap, hidingKey, type DrawnMap } from "./drawn.ts";
import { KEPT_FILE, openKeptMaps } from "./kept.ts";
import { tileRows } from "./levels.ts";
import { numbered, type Numbered } from "./numbered.ts";
import { aroundOf, linksIn, namesOf, overviewOf, placesOf, spotsOf, topicsOf, type Overview } from "./parts.ts";
import { boundsOf, toKeep } from "./places.ts";
import { inSlices } from "./slices.ts";

const IDLE_MS = 10 * 60_000;

export interface GraphMapsOptions {
  graph: Pick<KnowledgeGraph, "look">;
  setting: Pick<GraphMapSetting, "read" | "set">;
  stateDir: string;
  shown: GraphReadsOptions["shown"];
  sessionKnown: GraphReadsOptions["sessionKnown"];
  projectShown: GraphReadsOptions["projectShown"];
  now: () => Date;
  log: (line: string) => void;
  idleMs?: number;
}

export interface GraphMaps {
  map(): Promise<GraphMap>;
  tiles(params: MapTilesParams): Promise<MapTiles>;
  topics(params: MapTopicsParams): Promise<MapTopics>;
  links(params: MapLinksParams): Promise<MapLinks>;
  around(params: MapNodeParams): Promise<MapAround>;
  names(params: MapNamesParams): Promise<MapNames>;
  places(params: MapPlacesParams): Promise<MapPlaces>;
  spots(params: MapSpotsParams): Promise<MapSpots>;
  card(params: MapCardParams): Promise<MapCard>;
  link(params: MapLinkParams): Promise<MapLinkCard>;
  tie(params: MapTieParams): Promise<MapTieCard>;
  settings(): GraphMapSettings;
  setSettings(change: SetGraphMapParams): Promise<GraphMapSettings>;
  stop(): void;
}

/** A graph made ready for its maps. */
interface Ready {
  graph: Graph;
  numbered: Numbered;
  teller: () => PieceTeller;
}
interface Held {
  asked: string;
  ready: Ready;
  drawn: DrawnMap;
}

const EMPTY: Overview = { kinds: [], rels: [], areas: [], bounds: boundsOf([]), ties: [], user: null, orphans: { count: 0, rows: "" }, tooLarge: null, hidden: [], hiddenKinds: [], pieces: 0 };

/** Names the nodes' numbers: the same while a graph begins with the nodes of the one before. */
function numbersMark(): (graph: Numbered) => string {
  let last = { mark: "", nodes: 0 };
  const markOf = (ids: readonly string[]): string => createHash("sha1").update(ids.join("\n")).digest("hex").slice(0, 16);
  return ({ ids }) => {
    if (last.mark === "" || ids.length < last.nodes || markOf(ids.slice(0, last.nodes)) !== last.mark) last = { mark: markOf(ids), nodes: ids.length };
    return last.mark;
  };
}

export function createGraphMaps({ graph: knowledge, setting, stateDir, shown, sessionKnown, projectShown, now, log, idleMs = IDLE_MS }: GraphMapsOptions): GraphMaps {
  const kept = openKeptMaps({ path: join(stateDir, KEPT_FILE), now, log });
  const markNumbers = numbersMark();
  let ready: (Ready & { numbers: string }) | null = null;
  let held: Held | null = null;
  let turn: Promise<unknown> = Promise.resolve();
  let working = 0;
  let stopped = false;
  let idle: NodeJS.Timeout | null = null;

  const letGo = (): void => {
    if (working > 0) return;
    ready = null;
    held = null;
    kept.close();
  };
  const waitIdle = (): void => {
    if (idle !== null) clearTimeout(idle);
    idle = stopped ? null : setTimeout(letGo, idleMs).unref();
  };
  const asked = (): void => {
    if (stopped) throw new Error("The app is stopping.");
    waitIdle();
  };

  const makeReady = async (graph: Graph): Promise<Ready & { numbers: string }> => {
    if (ready?.graph === graph) return ready;
    const numbers = await inSlices(numbered(graph), () => stopped);
    ready = { graph, numbered: numbers, teller: pieceTellers(graph, { sessionKnown, projectShown }), numbers: markNumbers(numbers) };
    return ready;
  };

  const draw = async (): Promise<{ look: GraphLook; held: Held | null; numbers: string }> => {
    const look = await knowledge.look();
    const { graph, folder, state } = look;
    if (graph === null || folder === null || state.state === "refused" || state.counts.signals === 0) {
      ready = null;
      held = null;
      return { look, held, numbers: "" };
    }
    const its = await makeReady(graph);
    const { hidden, hiddenKinds, user } = setting.read();
    const day = now().toISOString().slice(0, 10);
    const wanted = JSON.stringify([folder, day, [...hidden].sort(), [...hiddenKinds].sort(), user]);
    if (held === null || held.ready.graph !== graph || held.asked !== wanted) {
      const key = createHash("sha1").update(`${folder}\n${hidingKey(its.numbered, { hidden, hiddenKinds, user })}`).digest("hex");
      const drawn = await inSlices(drawMap({ graph, numbered: its.numbered, hiding: { hidden, hiddenKinds, user }, kept: kept.read(key), teller: its.teller(), folder, day }), () => stopped);
      if (drawn.places.changed) kept.write(key, toKeep(its.numbered, drawn.places));
      held = { asked: wanted, ready: its, drawn };
    }
    return { look, held, numbers: its.numbers };
  };
  /** The map as things are now, drawn if need be. */
  const current = (): ReturnType<typeof draw> => {
    working += 1;
    const mine = turn.then(draw).finally(() => {
      working -= 1;
      waitIdle();
    });
    turn = mine.catch(() => undefined);
    return mine;
  };

  /** An answer about the map of this mark. When none is held, it may have been let go and is the same again. */
  const about = async <T extends object>(mark: string, work: (map: DrawnMap, teller: PieceTeller) => T): Promise<MapPart<T>> => {
    asked();
    const it = held ?? (await current()).held;
    return it === null || it.drawn.mark !== mark ? { stale: true } : { stale: false, ...work(it.drawn, it.ready.teller()) };
  };
  const numberIn = ({ numbered: graph }: DrawnMap, params: { id: string } | { node: number }): number | null => ("id" in params ? (graph.numberOf.get(params.id) ?? null) : params.node < graph.size ? params.node : null);

  return {
    async map() {
      asked();
      const { look, held: it, numbers } = await current();
      const settings = setting.read();
      const seen = seenOf(look, shown);
      if (it === null) return { ...seen, map: null, numbers, ...EMPTY, settings };
      return { ...seen, map: it.drawn.mark, numbers, ...overviewOf(it.drawn, it.ready.teller(), settings), settings };
    },
    tiles: ({ map, level, tiles }) => about(map, ({ levels, places }) => ({ tiles: tiles.map((tile) => rowsText(tileRows(levels, level, tile, places.areas, places))) })),
    topics: ({ map, areas }) => about(map, (drawn, teller) => ({ topics: topicsOf(drawn, teller, areas) })),
    links: ({ map, ...rectangle }) => about(map, (drawn, teller) => linksIn(drawn, teller, rectangle)),
    around: ({ map, ...which }) => about(map, (drawn, teller) => {
      const node = numberIn(drawn, which);
      return { around: node === null ? null : aroundOf(drawn, teller, node) };
    }),
    names: ({ map, nodes }) => about(map, (drawn, teller) => ({ names: namesOf(drawn, teller, nodes) })),
    places: ({ map, nodes }) => about(map, (drawn) => ({ places: placesOf(drawn, nodes) })),
    spots: ({ map, ids }) => about(map, (drawn) => ({ spots: spotsOf(drawn, ids) })),
    card: ({ map, ...which }) => about(map, (drawn, teller) => {
      if ("area" in which) return { card: areaCard(drawn, teller, which.area) };
      const node = numberIn(drawn, which);
      return { card: node === null ? null : nodeCard(drawn, teller, node) };
    }),
    link: ({ map, link }) => about(map, (drawn, teller) => ({ link: linkCard(drawn, teller, link) })),
    tie: ({ map, a, b }) => about(map, (drawn, teller) => ({ tie: tieCard(drawn, teller, a, b) })),

    settings: () => setting.read(),
    async setSettings(change) {
      const { graph } = change.hide === undefined && change.show === undefined ? { graph: null } : await knowledge.look();
      if (graph === null) return setting.set(change);
      const { numbered: numbers } = await makeReady(graph);
      const user = numbers.ids[numbers.user];
      const [hides, shows] = [user !== undefined && change.hide?.includes(user) === true, user !== undefined && change.show?.includes(user) === true];
      return setting.set({ ...change, ...(change.hide === undefined ? {} : { hide: change.hide.filter((id) => id !== user) }), ...(hides || shows ? { user: shows } : {}) });
    },
    stop() {
      stopped = true;
      if (idle !== null) clearTimeout(idle);
      kept.close();
    },
  };
}
