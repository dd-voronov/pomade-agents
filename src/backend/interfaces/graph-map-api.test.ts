import { describe, expect, it } from "vitest";

import type { GraphMaps } from "../analysis/graph/map/map.ts";
import { graphMapHandlers } from "./graph-map-api.ts";

/** Answers with what was asked of which part. */
const asked = new Proxy({}, { get: (_, name) => (params: unknown) => [String(name), params] }) as unknown as GraphMaps;
const call = async (method: string, params?: unknown): Promise<unknown> => graphMapHandlers(asked)[method]?.(params as never, { from: "pomade-agents" });

describe("the methods of the map", () => {
  it.each([
    ["graph.map", undefined, "map", undefined],
    ["graph.mapTiles", { map: "m", level: 6, tiles: [[-1, 2]], more: 1 }, "tiles", { map: "m", level: 6, tiles: [[-1, 2]] }],
    ["graph.mapTopics", { map: "m", areas: [0, 3] }, "topics", { map: "m", areas: [0, 3] }],
    ["graph.mapLinks", { map: "m", x0: -1.5, y0: 0, x1: 2, y1: 3 }, "links", { map: "m", x0: -1.5, y0: 0, x1: 2, y1: 3 }],
    ["graph.mapAround", { map: "m", id: "a", node: 1 }, "around", { map: "m", id: "a" }],
    ["graph.mapAround", { map: "m", node: 0 }, "around", { map: "m", node: 0 }],
    ["graph.mapNames", { map: "m", nodes: [1] }, "names", { map: "m", nodes: [1] }],
    ["graph.mapPlaces", { map: "m", nodes: [] }, "places", { map: "m", nodes: [] }],
    ["graph.mapSpots", { map: "m", ids: ["a"] }, "spots", { map: "m", ids: ["a"] }],
    ["graph.mapCard", { map: "m", area: 2 }, "card", { map: "m", area: 2 }],
    ["graph.mapCard", { map: "m", id: "a" }, "card", { map: "m", id: "a" }],
    ["graph.mapLink", { map: "m", link: 7 }, "link", { map: "m", link: 7 }],
    ["graph.mapTie", { map: "m", a: "user", b: 1 }, "tie", { map: "m", a: "user", b: 1 }],
    ["settings.graphMap", undefined, "settings", undefined],
    ["settings.setGraphMap", { look: "ink", hide: ["a"], showKinds: ["app"], user: false }, "setSettings", { look: "ink", hide: ["a"], showKinds: ["app"], user: false }],
  ])("%s passes %j on", async (method, params, part, passed) => {
    expect(await call(method, params)).toEqual([part, passed]);
  });

  it.each([
    ["graph.mapTiles", { level: 1, tiles: [] }],
    ["graph.mapTiles", { map: "m", level: 7, tiles: [] }],
    ["graph.mapTiles", { map: "m", level: 1, tiles: [[1]] }],
    ["graph.mapTiles", { map: "m", level: 1, tiles: Array.from({ length: 65 }, () => [0, 0]) }],
    ["graph.mapTopics", { map: "m", areas: [-1] }],
    ["graph.mapLinks", { map: "m", x0: 0, y0: 0, x1: Infinity, y1: 1 }],
    ["graph.mapAround", { map: "m" }],
    ["graph.mapNames", { map: "m", nodes: [0.5] }],
    ["graph.mapSpots", { map: "m", ids: "a" }],
    ["graph.mapCard", { map: "m", area: "x" }],
    ["graph.mapLink", undefined],
    ["graph.mapTie", { map: "m", a: "x", b: 1 }],
    ["settings.setGraphMap", {}],
    ["settings.setGraphMap", { look: "blue" }],
    ["settings.setGraphMap", { hide: ["a"], show: ["a"] }],
    ["settings.setGraphMap", { hideKinds: ["a", "b"], showKinds: ["b"] }],
  ])("%s refuses %j", async (method, params) => {
    await expect(call(method, params)).rejects.toMatchObject({ code: "invalid-params" });
  });
});
