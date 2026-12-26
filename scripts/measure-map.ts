// `node scripts/measure-map.ts [<pieces>...]`: how long the map of a made-up knowledge graph takes, 45,000 pieces (about 50,000 nodes) unless told.
// Each number is the middle one of several goes; "block" is the longest time in which the backend could answer nobody. It writes into a folder of its own only.

import { mkdtemp, rm } from "node:fs/promises";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";

import { mapTileSide } from "../src/shared/graph-map.ts";
import type { GraphLook } from "../src/backend/analysis/graph/graph.ts";
import { createGraphMaps } from "../src/backend/analysis/graph/map/map.ts";
import { madeUp } from "../src/backend/analysis/graph/map/test-graph.ts";
import { createGraphMapSetting } from "../src/backend/settings/graph-map-keys.ts";

const GOES = 5;
const DAY = new Date("2026-02-01T10:00:00Z");

/** The longest wait of somebody else's question while work goes on. */
async function blocked(work: () => Promise<unknown>): Promise<{ took: number; block: number }> {
  let [last, block, going] = [performance.now(), 0, true];
  const beat = (): void => {
    const now = performance.now();
    block = Math.max(block, now - last);
    last = now;
    if (going) setImmediate(beat);
  };
  setImmediate(beat);
  const from = performance.now();
  await work();
  const took = performance.now() - from;
  going = false;
  beat();
  return { took, block };
}
const middle = (numbers: number[]): number => [...numbers].sort((a, b) => a - b)[Math.floor(numbers.length / 2)] ?? 0;

async function measure(pieces: number, stateDir: string): Promise<void> {
  const graph = madeUp({ pieces, topics: Math.round(pieces / 13) });
  const look = { folder: "/made-up", graph, state: { state: "ready", problem: null, counts: { signals: pieces, entities: graph.nodes.size - pieces, links: graph.edges.length } } } as unknown as GraphLook;
  let text: string | null = null;
  const store = { settings: () => ({ ok: true as const, value: { adoptedAt: null, finishedSince: null } }), settingsText: () => text, onChange: () => () => undefined, rewriteSettings: (rewrite: (old: string | null) => string) => Promise.resolve(void (text = rewrite(text))) };
  const setting = createGraphMapSetting({ store, off: "", settingsPath: null });
  const open = (folder: string) => createGraphMaps({ graph: { look: () => Promise.resolve(look) }, setting, stateDir: join(stateDir, folder), shown: (path) => path, sessionKnown: () => null, projectShown: () => null, now: () => DAY, log: (line) => process.stderr.write(`${line}\n`) });

  const tell = (what: string, all: { took: number; block: number }[]): void => {
    process.stdout.write(`${what.padEnd(34)} ${middle(all.map(({ took }) => took)).toFixed(1).padStart(8)} ms   block ${Math.max(...all.map(({ block }) => block)).toFixed(0).padStart(4)} ms\n`);
  };
  const goes = async (what: string, work: (go: number) => Promise<unknown>): Promise<void> => {
    const all = [];
    for (let go = 0; go < GOES; go += 1) all.push(await blocked(() => work(go)));
    tell(what, all);
  };

  process.stdout.write(`\n${pieces} pieces, ${graph.nodes.size} nodes, ${graph.edges.length} links; load ${loadavg()[0]?.toFixed(1) ?? "?"}${(loadavg()[0] ?? 0) > 8 ? " (above 8: these are too high)" : ""}\n`);
  await goes("the first map", async (go) => {
    const maps = open(`${pieces}-${go}`);
    await maps.map();
    maps.stop();
  });
  await goes("the first map after a restart", async () => {
    const maps = open(`${pieces}-0`);
    await maps.map();
    maps.stop();
  });
  const maps = open(`${pieces}-hiding`);
  const first = await maps.map();
  const areas = first.areas.flatMap(({ id }) => id ?? []);
  await goes("something hidden, a new map", async (go) => {
    await maps.setSettings({ hide: [areas[go] ?? ""] });
    await maps.map();
  });
  await maps.setSettings({ show: areas.slice(0, GOES) });
  const { map, areas: [area] } = await maps.map();
  if (map === null || area === undefined) throw new Error("There is no map.");
  await goes("the same map asked for again", () => maps.map());
  await goes("tiles of a screen, level 3", () => {
    const [x, y] = [Math.floor(area.x / mapTileSide(3)), Math.floor(area.y / mapTileSide(3))];
    return maps.tiles({ map, level: 3, tiles: [-2, -1, 0, 1, 2].flatMap((dx) => [-1, 0, 1].map((dy): [number, number] => [x + dx, y + dy])) });
  });
  await goes("all tiles, level 0", () => maps.tiles({ map, level: 0, tiles: [-1, 0].flatMap((x) => [-1, 0].map((y): [number, number] => [x, y])) }));
  await goes("links near by", () => maps.links({ map, x0: area.x - 12, y0: area.y - 8, x1: area.x + 12, y1: area.y + 8 }));
  await goes("topics of all areas", () => maps.topics({ map, areas: first.areas.map((_, at) => at).slice(0, 128) }));
  await goes("around the largest area", () => maps.around({ map, node: area.node ?? 0 }));
  await goes("the card of the largest area", () => maps.card({ map, area: 0 }));
  await goes("the card of a piece", (go) => maps.card({ map, id: `sig-${String(1000 + go).padStart(6, "0")}` }));
  await goes("the tie of two areas", () => maps.tie({ map, a: 0, b: 1 }));
  maps.stop();
}

const stateDir = await mkdtemp(join(tmpdir(), "measure-map-"));
try {
  const asked = process.argv.slice(2).map(Number).filter((pieces) => pieces > 0);
  for (const pieces of asked.length === 0 ? [45_000] : asked) await measure(pieces, stateDir);
} finally {
  await rm(stateDir, { recursive: true, force: true });
}
