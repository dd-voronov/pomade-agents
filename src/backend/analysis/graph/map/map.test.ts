import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  DOT,
  DOT_WIDTH,
  LINK,
  LINK_WIDTH,
  MAP_FINEST,
  NEIGHBOR,
  NEIGHBOR_WIDTH,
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
  mapTileSide,
  rowsIn,
  rowsText,
  type GraphMap,
  type MapPart,
} from "../../../../shared/graph-map.ts";
import { createGraphMapSetting, type GraphMapSetting } from "../../../settings/graph-map-keys.ts";
import { openKnowledgeGraph, type KnowledgeGraph } from "../graph.ts";
import { createGraphReads } from "../page.ts";
import { edge, putGraph, signal } from "../test-rig.ts";
import { KEPT_FILE, openKeptMaps } from "./kept.ts";
import { createGraphMaps, type GraphMaps } from "./map.ts";
import { madeUpLines } from "./test-graph.ts";

const LINES = madeUpLines({ pieces: 1200, topics: 60 });
const NOW = new Date("2026-02-01T10:00:00Z");

let root: string;
let folder: string;
let graph: KnowledgeGraph;
let setting: GraphMapSetting;
let maps: GraphMaps;
let looks: number;
const logged: string[] = [];

/** The settings' file as the record store has it, in memory. */
function settingsFile(): GraphMapSetting {
  let text: string | null = null;
  const store = { settings: () => ({ ok: true as const, value: { adoptedAt: null, finishedSince: null } }), settingsText: () => text, onChange: () => () => undefined, rewriteSettings: (rewrite: (old: string | null) => string) => Promise.resolve(void (text = rewrite(text))) };
  return createGraphMapSetting({ store, off: "", settingsPath: null });
}
const open = (idleMs?: number): GraphMaps =>
  createGraphMaps({
    graph: { look: () => { looks += 1; return graph.look(); } },
    setting,
    stateDir: join(root, "state"),
    shown: (path) => path,
    sessionKnown: (id) => (id === "session-2" ? { name: "The second one", agent: "claude", startedAt: null, project: null, listed: true } : null),
    projectShown: () => null,
    now: () => NOW,
    log: (line) => logged.push(line),
    ...(idleMs === undefined ? {} : { idleMs }),
  });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "graph-map-"));
  folder = join(root, "graph");
  await putGraph(folder, LINES.nodes, LINES.edges);
  graph = openKnowledgeGraph({ folder: () => ({ ok: true, path: folder }), workspace: root, stateDir: join(root, "state"), waitMs: 300 });
  setting = settingsFile();
  looks = 0;
  logged.length = 0;
  maps = open();
});
afterEach(async () => {
  maps.stop();
  graph.stop();
  await rm(root, { recursive: true, force: true });
});

/** A well-formed answer about the map that was asked for. */
function fresh<T>(answer: MapPart<T>, is: (value: unknown) => boolean): T {
  expect(is(JSON.parse(JSON.stringify(answer)))).toBe(true);
  if (answer.stale) throw new Error("It is stale.");
  return answer;
}
async function drawn(): Promise<GraphMap & { map: string }> {
  const map = await maps.map();
  expect(isGraphMap(JSON.parse(JSON.stringify(map)))).toBe(true);
  if (map.map === null) throw new Error("There is no map.");
  return { ...map, map: map.map };
}
/** Every tile that the map's rectangle and what leans out of it can touch. */
function tilesOf({ bounds: { x0, y0, x1, y1 } }: GraphMap, level: number): [number, number][][] {
  const side = mapTileSide(level);
  const tiles: [number, number][] = [];
  for (let x = Math.floor((x0 - 40) / side); x <= Math.floor((x1 + 40) / side); x += 1) for (let y = Math.floor((y0 - 40) / side); y <= Math.floor((y1 + 40) / side); y += 1) tiles.push([x, y]);
  return Array.from({ length: Math.ceil(tiles.length / 64) }, (_, at) => tiles.slice(at * 64, (at + 1) * 64));
}
async function dotsAt(map: GraphMap & { map: string }, level: number): Promise<Float32Array[]> {
  const dots: Float32Array[] = [];
  for (const tiles of tilesOf(map, level)) for (const text of fresh(await maps.tiles({ map: map.map, level, tiles }), isMapTiles).tiles) {
    const rows = rowsIn(text);
    for (let at = 0; at < rows.length; at += DOT_WIDTH) dots.push(rows.slice(at, at + DOT_WIDTH));
  }
  return dots;
}
const giantOf = (map: GraphMap): { id: string; node: number; area: number } => ({ id: map.areas[0]?.id ?? "", node: map.areas[0]?.node ?? -1, area: 0 });

describe("the map", () => {
  it("tells its areas, ties, kinds, orphans, the user and what is too large", async () => {
    const map = await drawn();
    expect(map).toMatchObject({ state: "ready", signals: 1200, pieces: 1195, orphans: { count: 7 }, tooLarge: { id: "node-js", kind: "tool" }, hidden: [{ id: "nora", name: "Nora", kind: "persona" }] });
    expect(map.areas.reduce((sum, { standing }) => sum + standing, 0)).toBe(1195);
    expect(map.areas.at(-1)).toMatchObject({ node: null, id: null, name: "General", kind: null });
    expect(map.areas.every(({ linked, standing }) => linked >= standing)).toBe(true);
    expect(map.areas.map(({ standing }) => standing).slice(0, -1)).toEqual(map.areas.map(({ standing }) => standing).slice(0, -1).sort((a, b) => b - a));
    expect(map.ties[0]?.count).toBeGreaterThanOrEqual(map.ties[1]?.count ?? 0);
    expect(map.hiddenKinds).toContainEqual({ kind: "tool", count: 41, hidden: false });
    expect(map.hiddenKinds.map(({ kind }) => kind)).not.toContain("session");
    expect(map.user).toMatchObject({ id: "nora" });
    // The last pieces are of 2026-01-30, 40 a day: 14 days of the 30 are new.
    expect(map.areas.some(({ fresh: share }) => share > 0 && share < 1)).toBe(true);
    expect(map.areas[0]?.newest?.slice(0, 7)).toBe("2026-01");
  });

  it("counts the same orphans as the list", async () => {
    const reads = createGraphReads({ graph, shown: (path) => path, database: null, sessionKnown: () => null, projectShown: () => null });
    const { total, topicsTotal } = await reads.search({ orphans: true, disputed: true, replaced: true });
    expect((await drawn()).orphans.count).toBe(total + topicsTotal);
    reads.stop();
  });

  it("gives every piece in the dots of each level, and each dot the one it goes into", async () => {
    const map = await drawn();
    for (const level of [0, 3, MAP_FINEST]) {
      const dots = await dotsAt(map, level);
      expect(dots.reduce((sum, dot) => sum + (dot[DOT.count] ?? 0), 0)).toBe(1195);
      expect(dots.every((dot) => (dot[DOT.piece] === -1) === ((dot[DOT.count] ?? 0) > 1))).toBe(true);
      if (level === 0) continue;
      const above = new Set((await dotsAt(map, level - 1)).map((dot) => `${dot[DOT.x]} ${dot[DOT.y]} ${dot[DOT.count]} ${dot[DOT.fresh]}`));
      expect(dots.every((dot) => above.has(`${dot[DOT.intoX]} ${dot[DOT.intoY]} ${dot[DOT.intoCount]} ${dot[DOT.intoFresh]}`))).toBe(true);
    }
    expect(fresh(await maps.tiles({ map: map.map, level: 2, tiles: [[1e9, 0], [-1e9, 3]] }), isMapTiles).tiles).toEqual(["", ""]);
  });

  it("tells links near by, topics, names and where nodes are", async () => {
    const map = await drawn();
    const { x, y, r } = map.areas[0] ?? { x: 0, y: 0, r: 0 };
    const near = fresh(await maps.links({ map: map.map, x0: x - r, y0: y - r, x1: x + r, y1: y + r }), isMapLinks);
    const rows = rowsIn(near.links);
    expect(rows.length).toBeGreaterThan(100 * LINK_WIDTH);
    expect(near.sessions.length).toBeGreaterThan(0);
    expect(map.rels[rows[LINK.rel] ?? -1]).toBeDefined();
    const whole = fresh(await maps.links({ map: map.map, x0: -1e9, y0: -1e9, x1: 1e9, y1: 1e9 }), isMapLinks);
    // All but the links to the user, who is hidden, and of the orphans.
    expect(rowsIn(whole.links).length / LINK_WIDTH).toBeGreaterThan(2000);

    const { topics } = fresh(await maps.topics({ map: map.map, areas: [0, 1, 99] }), isMapTopics);
    expect(topics.map((list) => list.length > 0)).toEqual([true, expect.any(Boolean), false]);
    const { names } = fresh(await maps.names({ map: map.map, nodes: [giantOf(map).node, 1e6] }), isMapNames);
    expect(names).toEqual([{ id: map.areas[0]?.id, name: map.areas[0]?.name, kind: map.areas[0]?.kind }, null]);

    const { spots } = fresh(await maps.spots({ map: map.map, ids: ["sig-000001", "sig-000100", "nora", giantOf(map).id, "gone"] }), isMapSpots);
    expect(spots).toMatchObject([{ orphan: true, area: null, hiddenBy: null }, { orphan: false, hiddenBy: null }, { place: null, area: null, hiddenBy: "user" }, { area: 0, place: { x: Math.fround(x), y: Math.fround(y) } }, null]);
    const places = rowsIn(fresh(await maps.places({ map: map.map, nodes: [spots[1]?.node ?? 0, spots[2]?.node ?? 0] }), isMapPlaces).places);
    expect([...places]).toEqual([spots[1]?.place?.x, spots[1]?.place?.y, NaN, NaN]);
  });

  it("tells what is around a node, and goes on through no giant", async () => {
    const map = await drawn();
    const piece = fresh(await maps.around({ map: map.map, id: "sig-000100" }), isMapAround).around;
    if (piece === null) throw new Error("It is not there.");
    const first = rowsIn(piece.first);
    expect(first.length).toBe(piece.total * NEIGHBOR_WIDTH);
    const second = rowsIn(piece.second);
    const giants = new Set(Array.from({ length: piece.total }, (_, at) => first.slice(at * NEIGHBOR_WIDTH, (at + 1) * NEIGHBOR_WIDTH)).filter((row) => (row[NEIGHBOR.kind] ?? 0) >= 0 && (row[NEIGHBOR.count] ?? 0) >= 50).map((row) => `${row[NEIGHBOR.x]} ${row[NEIGHBOR.y]}`));
    for (let at = 0; at < second.length; at += NEIGHBOR_WIDTH) expect(giants.has(`${second[at + NEIGHBOR.viaX]} ${second[at + NEIGHBOR.viaY]}`)).toBe(false);
    expect(fresh(await maps.around({ map: map.map, id: "node-js" }), isMapAround).around).toMatchObject({ giant: true, second: "" });
    expect(fresh(await maps.around({ map: map.map, id: "nora" }), isMapAround).around).toBeNull();
    expect(fresh(await maps.around({ map: map.map, node: 1e6 }), isMapAround).around).toBeNull();
  });

  it("has a card for a thing, a piece, General, a link and a tie", async () => {
    const map = await drawn();
    const { id } = giantOf(map);
    const card = async (which: { id: string } | { node: number } | { area: number }) => fresh(await maps.card({ map: map.map, ...which }), isMapCard).card;
    const thing = await card({ id });
    expect(thing).toMatchObject({ card: "thing", id, isArea: true, standing: map.areas[0]?.standing, linked: map.areas[0]?.linked, newest: [{ date: map.areas[0]?.newest }, {}, {}, {}] });
    expect(await card({ area: 0 })).toEqual(thing);
    expect(await card({ area: map.areas.length - 1 })).toMatchObject({ card: "general", standing: map.areas.at(-1)?.standing });
    expect(await card({ area: 999 })).toBeNull();
    expect(await card({ id: "sig-000040" })).toMatchObject({ card: "piece", kind: null, type: expect.any(String), piece: { session: { id: "session-2", name: "The second one", inApp: true }, date: "2026-01-01" } });
    expect(await card({ id: "session-2" })).toMatchObject({ card: "thing", name: "The second one", kind: "session", isArea: false });
    expect(await card({ id: "gone" })).toBeNull();

    const links = LINES.edges as { from: string; to: string; rel: string }[];
    const partOf = fresh(await maps.link({ map: map.map, link: 0 }), isMapLinkCard).link;
    expect(partOf).toMatchObject({ rel: "part_of", from: { id: links[0]?.from }, to: { id: links[0]?.to }, told: { id: "sig-000001" }, why: null, session: { id: "session-1" } });
    expect(fresh(await maps.link({ map: map.map, link: 1e6 }), isMapLinkCard).link).toBeNull();

    const [tie] = map.ties;
    const shared = fresh(await maps.tie({ map: map.map, a: tie?.a ?? 0, b: tie?.b ?? 0 }), isMapTieCard).tie;
    expect(shared).toMatchObject({ count: tie?.count, a: { id: map.areas[tie?.a ?? 0]?.id }, b: { id: map.areas[tie?.b ?? 0]?.id } });
    const mine = map.user?.ties[0];
    expect(fresh(await maps.tie({ map: map.map, a: "user", b: mine?.area ?? 0 }), isMapTieCard).tie).toMatchObject({ a: { id: "nora" }, count: mine?.count });
  });

  it("tells why, where a link says so", async () => {
    await putGraph(folder, [...LINES.nodes, signal("sig-900001", "One.")], [...LINES.edges, edge("sig-900001", "about", "tool-1"), edge("sig-900001", "extracted_from", "session-1"), edge("sig-900001", "contradicts", "sig-000100", "It was said the other way round.")]);
    const map = await drawn();
    expect(fresh(await maps.link({ map: map.map, link: LINES.edges.length + 2 }), isMapLinkCard).link).toMatchObject({ rel: "contradicts", why: "It was said the other way round.", told: null, bothHold: false });
  });
});

describe("hiding and showing", () => {
  it("gives another map, the old mark is stale then, and the first one comes back to the last digit", async () => {
    const before = await drawn();
    const { id } = giantOf(before);
    const settings = await maps.setSettings({ hide: [id], hideKinds: ["project"] });
    expect(isGraphMapSettings(settings)).toBe(true);
    // Nobody has asked for the new one yet: the old one still answers.
    expect(fresh(await maps.names({ map: before.map, nodes: [0] }), isMapNames).names).toHaveLength(1);
    const hidden = await drawn();
    expect(hidden.map).not.toBe(before.map);
    expect(hidden.numbers).toBe(before.numbers);
    expect(hidden.areas.map((area) => area.id)).not.toContain(id);
    expect(hidden.areas.map((area) => area.kind)).not.toContain("project");
    expect(hidden.hidden.map((one) => one.id)).toEqual(["nora", id]);
    expect(hidden.hiddenKinds).toContainEqual({ kind: "project", count: 23, hidden: true });
    expect(await maps.names({ map: before.map, nodes: [0] })).toEqual({ stale: true });
    expect(fresh(await maps.spots({ map: hidden.map, ids: [id, "project-1"] }), isMapSpots).spots).toMatchObject([{ hiddenBy: "node", place: null }, { hiddenBy: "kind", place: null }]);
    expect(fresh(await maps.card({ map: hidden.map, id }), isMapCard).card).toMatchObject({ id, isArea: false, spot: { hiddenBy: "node" } });

    await maps.setSettings({ show: [id], showKinds: ["project"] });
    expect(await drawn()).toEqual(before);
  });

  it("takes the user's own node for what it is, and a hidden piece only leaves its dot out", async () => {
    const before = await drawn();
    expect(await maps.setSettings({ show: ["nora"] })).toMatchObject({ user: true, hidden: [] });
    const shown = await drawn();
    expect(shown).toMatchObject({ hidden: [], areas: before.areas });
    const place = shown.user ?? { x: 0, y: 0 };
    expect(shown.areas.every(({ x, y, r }) => Math.hypot(x - place.x, y - place.y) > r)).toBe(true);
    expect(fresh(await maps.around({ map: shown.map, id: "nora" }), isMapAround).around?.total).toBeGreaterThan(400);

    expect(await maps.setSettings({ hide: ["nora", "sig-000100"] })).toMatchObject({ user: false, hidden: ["sig-000100"] });
    const without = await drawn();
    expect(without.pieces).toBe(before.pieces - 1);
    expect(without.areas.map(({ id, x, y }) => ({ id, x, y }))).toEqual(before.areas.map(({ id, x, y }) => ({ id, x, y })));
  });

  it("draws only the last of many changes, and one map for all who ask at once", async () => {
    await drawn();
    for (const id of ["tool-1", "tool-2", "tool-3"]) await maps.setSettings({ hide: [id] });
    looks = 0;
    const all = await Promise.all([maps.map(), maps.map(), maps.map()]);
    expect(new Set(all.map(({ map }) => map)).size).toBe(1);
    expect(all[0].hidden.map(({ id }) => id)).toEqual(["nora", "tool-3", "tool-2", "tool-1"]);
  });
});

describe("what is kept", () => {
  it("gives the same map after a restart and after it was let go, also one that grew", async () => {
    const more = madeUpLines({ pieces: 1500, topics: 60 });
    const first = await drawn();
    await putGraph(folder, more.nodes, more.edges);
    const grown = await drawn();
    expect(grown.map).not.toBe(first.map);
    expect(grown.numbers).toBe(first.numbers);
    const areaOf = (map: GraphMap, id: string | null) => map.areas.find((area) => area.id === id);
    for (const { id, x, y } of first.areas) expect(areaOf(grown, id)).toMatchObject({ x, y });
    maps.stop();
    maps = open(20);
    const again = await drawn();
    expect({ ...again, numbers: "" }).toEqual({ ...grown, numbers: "" });
    await new Promise((done) => setTimeout(done, 80));
    looks = 0;
    expect(fresh(await maps.names({ map: grown.map, nodes: [0] }), isMapNames).names).toHaveLength(1);
    expect(looks).toBe(1);
  });

  it("is made again when its file is damaged", async () => {
    const before = await drawn();
    maps.stop();
    await writeFile(join(root, "state", KEPT_FILE), "this is no database, whatever its name says");
    maps = open();
    expect(await drawn()).toEqual(before);
    expect(logged.join()).toContain("made anew");
    expect((await readFile(join(root, "state", KEPT_FILE))).subarray(0, 6).toString()).toBe("SQLite");
  });

  it("holds the maps used last", () => {
    let time = 0;
    const kept = openKeptMaps({ path: join(root, "state", "other.sqlite"), now: () => new Date((time += 1000)), log: (line) => logged.push(line) });
    const map = { from: 30, laidOutWith: 1, areas: [{ id: null, x: 1.1, y: 2.2, r: 3.3 }], ids: ["a", "b"], rows: Float32Array.from([1, 2, 0, -1, 3, 4, 0, 0]) };
    for (let at = 0; at < 40; at += 1) kept.write(`${at}`, map);
    expect(kept.read("0")).toEqual(map);
    kept.write("40", { ...map, ids: [], rows: new Float32Array(0) });
    expect(kept.read("1")).toBeNull();
    expect(kept.read("0")).toEqual(map);
    expect(kept.read("40")).toMatchObject({ ids: [] });
    expect(logged).toEqual([]);
    kept.close();
  });
});

describe("no map", () => {
  it("lays nothing out before a map is asked for", () => {
    expect(maps.settings()).toMatchObject({ look: "night" });
    expect(looks).toBe(0);
    expect(existsSync(join(root, "state", KEPT_FILE))).toBe(false);
  });

  it("is told of an empty folder and a refused one, and comes with the graph", async () => {
    await rm(folder, { recursive: true });
    const empty = await maps.map();
    expect(isGraphMap(empty)).toBe(true);
    expect(empty).toMatchObject({ map: null, state: "new", areas: [], pieces: 0 });
    await putGraph(folder, [{ id: "x" }], []);
    expect(await maps.map()).toMatchObject({ map: null, state: "refused", problem: expect.stringContaining("nodes.jsonl line 1") });
    expect(await maps.names({ map: "x", nodes: [1] })).toEqual({ stale: true });
    await putGraph(folder, LINES.nodes, LINES.edges);
    expect((await drawn()).signals).toBe(1200);
  });

  it("is whole when the graph is written while it is made", async () => {
    const making = maps.map();
    const more = madeUpLines({ pieces: 1300, topics: 60 });
    await putGraph(folder, more.nodes, more.edges);
    const made = await making;
    if (made.map !== null) expect(made.areas.reduce((sum, { standing }) => sum + standing, 0)).toBe(made.pieces);
    expect((await drawn()).signals).toBe(1300);
  });
});

it("reads the rows of a text, and none of one that is broken", () => {
  const rows = Float32Array.from({ length: 50_000 }, (_, at) => at / 3);
  expect(rowsIn(rowsText(rows))).toEqual(rows);
  expect(rowsIn("not base64!")).toEqual(new Float32Array(0));
  expect(rowsIn("AAAAAAAA")).toEqual(new Float32Array(1));
});
