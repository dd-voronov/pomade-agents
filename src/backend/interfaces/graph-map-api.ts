// The methods of the graph's map (docs/contracts/knowledge-graph.md "The map of the graph"): params are checked here, the answers are `analysis/graph/map/map.ts`'s.

import type { JsonValue } from "pomade-kit/protocol";
import { HostError, type ApiHandler } from "pomade-kit/sdk";

import {
  GRAPH_MAP_AROUND_METHOD,
  GRAPH_MAP_CARD_METHOD,
  GRAPH_MAP_LINKS_METHOD,
  GRAPH_MAP_LINK_METHOD,
  GRAPH_MAP_METHOD,
  GRAPH_MAP_NAMES_METHOD,
  GRAPH_MAP_PLACES_METHOD,
  GRAPH_MAP_SPOTS_METHOD,
  GRAPH_MAP_TIE_METHOD,
  GRAPH_MAP_TILES_METHOD,
  GRAPH_MAP_TOPICS_METHOD,
  MAP_FINEST,
  MAP_LOOKS,
  SETTINGS_GRAPH_MAP_METHOD,
  SETTINGS_SET_GRAPH_MAP_METHOD,
  isMapLook,
  type MapCardParams,
  type MapNodeParams,
  type SetGraphMapParams,
} from "../../shared/graph-map.ts";
import type { GraphMaps } from "../analysis/graph/map/map.ts";

type Params = Record<string, unknown>;

const TEXT_MAX = 500;
const TILES_MAX = 64;
const AREAS_MAX = 128;
const NAMES_MAX = 500;
const PLACES_MAX = 20_000;
const SPOTS_MAX = 200;
/** Of a list in one change of the settings. */
const CHANGES_MAX = 1000;

const wrong = (problem: string): HostError => new HostError("invalid-params", problem);

function paramsOf(raw: unknown): Params {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw wrong("params must be an object");
  return raw as Params;
}
function taken<T>(params: Params, key: string, is: (value: unknown) => value is T, what: string): T {
  const value = params[key];
  if (!is(value)) throw wrong(`"${key}" must be ${what}`);
  return value;
}

const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && v.length <= TEXT_MAX;
const isFlag = (v: unknown): v is boolean => typeof v === "boolean";
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isLevel = (v: unknown): v is number => isCount(v) && v <= MAP_FINEST;
const isTile = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(Number.isSafeInteger);
const listOf = <T>(is: (value: unknown) => value is T, most: number) => (v: unknown): v is T[] => Array.isArray(v) && v.length <= most && v.every(is);

const markIn = (params: Params): { map: string } => ({ map: taken(params, "map", isText, "the mark of a map") });
const areaIn = (params: Params, key: string): number => taken(params, key, isCount, "the index of an area");

function nodeParams(raw: unknown): MapNodeParams {
  const params = paramsOf(raw);
  if (params.id === undefined && params.node === undefined) throw wrong('"id" or "node" is missing');
  return params.id === undefined ? { ...markIn(params), node: taken(params, "node", isCount, "a node's number") } : { ...markIn(params), id: taken(params, "id", isText, "a node's id") };
}
function cardParams(raw: unknown): MapCardParams {
  const params = paramsOf(raw);
  return params.area === undefined ? nodeParams(raw) : { ...markIn(params), area: areaIn(params, "area") };
}

function settingsParams(raw: unknown): SetGraphMapParams {
  const params = paramsOf(raw);
  const given = <K extends string, T>(key: K, is: (value: unknown) => value is T, what: string): Partial<Record<K, T>> => (params[key] === undefined ? {} : ({ [key]: taken(params, key, is, what) } as Record<K, T>));
  const texts = listOf(isText, CHANGES_MAX);
  const change: SetGraphMapParams = {
    ...given("look", isMapLook, `one of ${MAP_LOOKS.join(", ")}`),
    ...given("hide", texts, "a list of ids"),
    ...given("show", texts, "a list of ids"),
    ...given("hideKinds", texts, "a list of kinds"),
    ...given("showKinds", texts, "a list of kinds"),
    ...given("user", isFlag, "true or false"),
    ...given("orphans", isFlag, "true or false"),
  };
  if (Object.keys(change).length === 0) throw wrong("nothing is to be changed");
  for (const [out, put] of [[change.show, change.hide], [change.showKinds, change.hideKinds]]) if (out?.some((one) => put?.includes(one)) === true) throw wrong("the same cannot be hidden and shown at once");
  return change;
}

export function graphMapHandlers(maps: Omit<GraphMaps, "stop">): Record<string, ApiHandler> {
  const of = <P extends Params | MapNodeParams | MapCardParams>(read: (raw: unknown) => P, answer: (params: P) => Promise<JsonValue>): ApiHandler => async (raw) => answer(read(raw));
  const marked = <P extends object>(rest: (params: Params) => P) => (raw: unknown): { map: string } & P => {
    const params = paramsOf(raw);
    return { ...markIn(params), ...rest(params) };
  };
  return {
    [GRAPH_MAP_METHOD]: () => maps.map(),
    [GRAPH_MAP_TILES_METHOD]: of(marked((p) => ({ level: taken(p, "level", isLevel, `a level from 0 to ${MAP_FINEST}`), tiles: taken(p, "tiles", listOf(isTile, TILES_MAX), `at most ${TILES_MAX} tiles, each [x, y]`) })), maps.tiles),
    [GRAPH_MAP_TOPICS_METHOD]: of(marked((p) => ({ areas: taken(p, "areas", listOf(isCount, AREAS_MAX), `at most ${AREAS_MAX} indexes of areas`) })), maps.topics),
    [GRAPH_MAP_LINKS_METHOD]: of(marked((p) => {
      const side = (key: string): number => taken(p, key, isNumber, "a number");
      return { x0: side("x0"), y0: side("y0"), x1: side("x1"), y1: side("y1") };
    }), maps.links),
    [GRAPH_MAP_AROUND_METHOD]: of(nodeParams, maps.around),
    [GRAPH_MAP_NAMES_METHOD]: of(marked((p) => ({ nodes: taken(p, "nodes", listOf(isCount, NAMES_MAX), `at most ${NAMES_MAX} nodes' numbers`) })), maps.names),
    [GRAPH_MAP_PLACES_METHOD]: of(marked((p) => ({ nodes: taken(p, "nodes", listOf(isCount, PLACES_MAX), `at most ${PLACES_MAX} nodes' numbers`) })), maps.places),
    [GRAPH_MAP_SPOTS_METHOD]: of(marked((p) => ({ ids: taken(p, "ids", listOf(isText, SPOTS_MAX), `at most ${SPOTS_MAX} ids`) })), maps.spots),
    [GRAPH_MAP_CARD_METHOD]: of(cardParams, maps.card),
    [GRAPH_MAP_LINK_METHOD]: of(marked((p) => ({ link: taken(p, "link", isCount, "a link's number") })), maps.link),
    [GRAPH_MAP_TIE_METHOD]: of(marked((p) => ({ a: p.a === "user" ? ("user" as const) : areaIn(p, "a"), b: areaIn(p, "b") })), maps.tie),
    [SETTINGS_GRAPH_MAP_METHOD]: () => maps.settings(),
    [SETTINGS_SET_GRAPH_MAP_METHOD]: async (raw) => maps.setSettings(settingsParams(raw)),
  };
}
