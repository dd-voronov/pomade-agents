// The map of the knowledge graph (T-101), over the built backend: the map in parts, something hidden, the settings changed by hand, a graph that grows.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { madeUpLines } from "../src/backend/analysis/graph/map/test-graph.ts";
import {
  GRAPH_MAP_CARD_METHOD,
  GRAPH_MAP_CHANGED_EVENT,
  GRAPH_MAP_METHOD,
  GRAPH_MAP_TILES_METHOD,
  SETTINGS_GRAPH_MAP_METHOD,
  SETTINGS_SET_GRAPH_MAP_METHOD,
  isGraphMap,
  isMapCard,
  isMapTiles,
  type GraphMap,
  type GraphMapSettings,
} from "../src/shared/graph-map.ts";
import { DEFAULT_GRAPH_FOLDER } from "../src/shared/graph-settings.ts";
import { apiServed, expect, test } from "./fixtures.ts";

const text = (all: readonly object[]): string => all.map((one) => `${JSON.stringify(one)}\n`).join("");
const putGraph = async (folder: string, pieces: number): Promise<void> => {
  const { nodes, edges } = madeUpLines({ pieces, topics: 40 });
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "nodes.jsonl"), text(nodes));
  await writeFile(join(folder, "edges.jsonl"), text(edges));
};

test.use({ seed: { into: (sandbox) => putGraph(join(sandbox.workspace, DEFAULT_GRAPH_FOLDER), 800) } });

test("the graph is laid out as a map, and another one when something is hidden", async ({ backend, pomade, sandbox }) => {
  const ask = async <T>(method: string, params: object = {}): Promise<T> => (await pomade.fake.callApi(method, params as never)) as T;
  const changes = (): number => pomade.fake.published.filter(({ name }) => name === GRAPH_MAP_CHANGED_EVENT).length;
  const settings = join(sandbox.workspace, "Apps/pomade-agents/settings.yaml");
  await apiServed(pomade, () => backend.output());

  const first = await ask<GraphMap>(GRAPH_MAP_METHOD);
  expect(isGraphMap(first)).toBe(true);
  expect(first).toMatchObject({ state: "ready", signals: 800, settings: { off: null, look: "night", user: false } });
  expect(first.areas.length).toBeGreaterThan(5);
  const largest = first.areas[0]?.id ?? "";
  expect(isMapTiles(await ask(GRAPH_MAP_TILES_METHOD, { map: first.map, level: 0, tiles: [[0, 0], [-1, -1]] }))).toBe(true);
  expect(isMapCard(await ask(GRAPH_MAP_CARD_METHOD, { map: first.map, id: largest }))).toBe(true);

  expect(await ask<GraphMapSettings>(SETTINGS_SET_GRAPH_MAP_METHOD, { hide: [largest], look: "ink" })).toMatchObject({ look: "ink", hidden: [largest] });
  await expect.poll(changes, { message: backend.output() }).toBe(1);
  const hidden = await ask<GraphMap>(GRAPH_MAP_METHOD);
  expect(hidden.areas.map(({ id }) => id)).not.toContain(largest);
  expect(await ask(GRAPH_MAP_TILES_METHOD, { map: first.map, level: 0, tiles: [[0, 0]] })).toEqual({ stale: true });

  // By hand in the file: all is shown again, and it is the first map.
  await writeFile(settings, (await readFile(settings, "utf8")).replace(/^mapHidden:\n( +- .*\n)+/mu, ""));
  await expect.poll(changes, { message: backend.output() }).toBe(2);
  expect(await ask(SETTINGS_GRAPH_MAP_METHOD)).toMatchObject({ look: "ink", hidden: [] });
  expect(await ask<GraphMap>(GRAPH_MAP_METHOD)).toMatchObject({ map: first.map, areas: first.areas });

  await putGraph(join(sandbox.workspace, DEFAULT_GRAPH_FOLDER), 900);
  await expect.poll(async () => (await ask<GraphMap>(GRAPH_MAP_METHOD)).signals).toBe(900);
  const grown = await ask<GraphMap>(GRAPH_MAP_METHOD);
  for (const { id, x, y } of first.areas) expect(grown.areas.find((area) => area.id === id)).toMatchObject({ x, y });
});
