// The map of the graph (docs/contracts/knowledge-graph.md "The map of the graph"): the map itself, its settings, and what is asked of one map by its mark.

import { useCallback, useMemo } from "react";
import type { HostClient, JsonValue } from "pomade-kit/sdk";

import {
  GRAPH_MAP_AROUND_METHOD,
  GRAPH_MAP_CARD_METHOD,
  GRAPH_MAP_CHANGED_EVENT,
  GRAPH_MAP_LINKS_METHOD,
  GRAPH_MAP_LINK_METHOD,
  GRAPH_MAP_METHOD,
  GRAPH_MAP_NAMES_METHOD,
  GRAPH_MAP_PLACES_METHOD,
  GRAPH_MAP_SPOTS_METHOD,
  GRAPH_MAP_TIE_METHOD,
  GRAPH_MAP_TILES_METHOD,
  GRAPH_MAP_TOPICS_METHOD,
  SETTINGS_GRAPH_MAP_METHOD,
  SETTINGS_SET_GRAPH_MAP_METHOD,
  isGraphMap,
  isGraphMapSettings,
  isMapAround,
  isMapCard,
  isMapLinkCard,
  isMapLinks,
  isMapNames,
  isMapPlaces,
  isMapSpots,
  isMapTieCard,
  isMapTiles,
  isMapTopics,
  rowsIn,
  type GraphMap,
  type GraphMapSettings,
  type MapAround,
  type MapCard,
  type MapLinkCard,
  type MapLinks,
  type MapNames,
  type MapPart,
  type MapSpot,
  type MapThing,
  type MapTieCard,
  type SetGraphMapParams,
} from "../../../shared/graph-map.ts";
import { GRAPH_CHANGED_EVENT } from "../../../shared/graph-page.ts";
import { callOwn, useAnswer, type Answer, type Asked } from "../../core/useAnswer.ts";
import { settingsAfter } from "./map-settings.ts";

/** A large graph is laid out before the first answer. */
const MAP_TIMEOUT_MS = 60_000;
/** Beside its events a map changes with the day alone. */
const MAP_RENEW_MS = 10 * 60_000;
const PART_TIMEOUT_MS = 20_000;

const MAP: Asked<GraphMap> = { method: GRAPH_MAP_METHOD, isAnswer: isGraphMap, events: [GRAPH_CHANGED_EVENT, GRAPH_MAP_CHANGED_EVENT], timeoutMs: MAP_TIMEOUT_MS, renewMs: MAP_RENEW_MS };
const SETTINGS: Asked<GraphMapSettings> = { method: SETTINGS_GRAPH_MAP_METHOD, isAnswer: isGraphMapSettings, events: [GRAPH_MAP_CHANGED_EVENT] };

export const useGraphMap = (host: HostClient): Answer<GraphMap> => useAnswer(host, MAP);

export interface MapSettingsAnswer extends Pick<Answer<GraphMapSettings>, "value" | "problem"> {
  /** Shows at once. Rejects with the backend's reason, and what there was comes back. */
  set: (params: SetGraphMapParams) => Promise<void>;
}
/** `userId`: the user's own node, which `hide` and `show` may name. */
export function useMapSettings(host: HostClient, userId: string | null = null): MapSettingsAnswer {
  const { value, problem, change } = useAnswer(host, SETTINGS);
  const set = useCallback<MapSettingsAnswer["set"]>((params) => change(() => callOwn(host, SETTINGS_SET_GRAPH_MAP_METHOD, params, isGraphMapSettings), (now) => settingsAfter(now, params, userId)), [host, change, userId]);
  return { value, problem, set };
}

/** The backend has another map by now: `graph.map` is to be asked again. */
export class StaleMap extends Error {
  constructor() {
    super("The graph has another map by now.");
  }
}

type Params = { [key: string]: JsonValue };
type Known<T> = T extends { stale: false } ? Omit<T, "stale"> : never;
/** `node` by its number on this map, or `id`. */
export type NodeKey = { id: string } | { node: number };

type Around = NonNullable<Known<MapAround>["around"]>;
/** `MapAround` with its rows read. */
export type Neighborhood = Omit<Around, "first" | "second"> & { first: Float32Array; second: Float32Array };

/** What is asked of one map. Each rejects with `StaleMap` once the backend answers for that map no more. */
export interface MapQuestions {
  tiles: (level: number, tiles: [number, number][]) => Promise<Float32Array[]>;
  topics: (areas: number[]) => Promise<MapThing[][]>;
  links: (rect: GraphMap["bounds"]) => Promise<Omit<Known<MapLinks>, "links"> & { links: Float32Array }>;
  names: (nodes: number[]) => Promise<Known<MapNames>["names"]>;
  places: (nodes: number[]) => Promise<Float32Array>;
  around: (node: NodeKey) => Promise<Neighborhood | null>;
  spots: (ids: string[]) => Promise<(MapSpot | null)[]>;
  card: (of: NodeKey | { area: number }) => Promise<Known<MapCard>["card"]>;
  link: (link: number) => Promise<Known<MapLinkCard>["link"]>;
  tie: (a: number | "user", b: number) => Promise<Known<MapTieCard>["tie"]>;
}

export function questionsOf(host: HostClient, map: string): MapQuestions {
  const ask = async <T extends MapPart<object>>(method: string, params: Params, isAnswer: (value: unknown) => value is T): Promise<Extract<T, { stale: false }>> => {
    const answer = await callOwn(host, method, { map, ...params }, isAnswer, PART_TIMEOUT_MS);
    if (answer.stale) throw new StaleMap();
    return answer as Extract<T, { stale: false }>;
  };
  return {
    tiles: async (level, tiles) => (await ask(GRAPH_MAP_TILES_METHOD, { level, tiles }, isMapTiles)).tiles.map(rowsIn),
    topics: async (areas) => (await ask(GRAPH_MAP_TOPICS_METHOD, { areas }, isMapTopics)).topics,
    links: async (rect) => {
      const { links, more, sessions } = await ask(GRAPH_MAP_LINKS_METHOD, rect, isMapLinks);
      return { links: rowsIn(links), more, sessions };
    },
    names: async (nodes) => (await ask(GRAPH_MAP_NAMES_METHOD, { nodes }, isMapNames)).names,
    places: async (nodes) => rowsIn((await ask(GRAPH_MAP_PLACES_METHOD, { nodes }, isMapPlaces)).places),
    around: async (node) => {
      const { around } = await ask(GRAPH_MAP_AROUND_METHOD, node, isMapAround);
      return around === null ? null : { ...around, first: rowsIn(around.first), second: rowsIn(around.second) };
    },
    spots: async (ids) => (await ask(GRAPH_MAP_SPOTS_METHOD, { ids }, isMapSpots)).spots,
    card: async (of) => (await ask(GRAPH_MAP_CARD_METHOD, of, isMapCard)).card,
    link: async (link) => (await ask(GRAPH_MAP_LINK_METHOD, { link }, isMapLinkCard)).link,
    tie: async (a, b) => (await ask(GRAPH_MAP_TIE_METHOD, { a, b }, isMapTieCard)).tie,
  };
}
/** The same for as long as the map is; `null`: there is none. */
export const useQuestions = (host: HostClient, map: string | null): MapQuestions | null => useMemo(() => (map === null ? null : questionsOf(host, map)), [host, map]);
