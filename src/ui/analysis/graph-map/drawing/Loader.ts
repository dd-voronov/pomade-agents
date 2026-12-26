// Asks for the parts of a map as they come into view, each once: the dots of the level that is seen, the topics of areas that open, links and sessions
// near by, and the texts of pieces. What was there stays until all of the next is.

import { mapTileSide, type GraphMap } from "../../../../shared/graph-map.ts";
import type { Camera } from "./camera.ts";
import { dotsOf } from "./dots.ts";
import { LINKS_SCALE, MOST_TILES, finenessOf, levelOf, linksRect, tilesInView } from "./levels.ts";
import { nearOf, type Scene } from "./scene.ts";

/** Tiles that are kept beyond those in view. */
const MOST_KEPT = 1500;
/** `graph.mapTopics` takes no more at once. */
const MOST_AREAS = 128;

export interface Loaded {
  onDots: () => void;
  onNear: () => void;
  /** Topics or texts. */
  onNames: () => void;
  /** An answer failed: the map is another one by now, or nobody answers. */
  onProblem: (err: unknown) => void;
}

export class Loader {
  private readonly scene: Scene;
  private readonly loaded: Loaded;
  /** `null`: asked for. */
  private readonly tiles = new Map<string, Float32Array | null>();
  private dotsKey: string | null = null;
  private nearKey = "";
  private over = false;

  constructor(scene: Scene, loaded: Loaded) {
    this.scene = scene;
    this.loaded = loaded;
  }
  /** What still comes is thrown away. */
  end(): void {
    this.over = true;
  }

  /** The dots of a view are there, be it none at all. */
  get hasDots(): boolean {
    return this.dotsKey !== null;
  }

  view(camera: Camera, open: readonly number[]): void {
    this.viewDots(camera);
    this.viewTopics(camera, open);
    if (camera.scale > LINKS_SCALE) this.viewLinks(camera);
  }
  askTexts(nodes: number[]): void {
    if (nodes.length === 0) return;
    const { texts, answers } = this.scene;
    for (const node of nodes) texts.set(node, null);
    this.when(
      answers.names(nodes),
      (names) => {
        names.forEach((name, i) => texts.set(nodes[i] ?? -1, name));
        this.loaded.onNames();
      },
      () => nodes.forEach((node) => texts.delete(node)),
    );
  }

  private when<T>(answer: Promise<T>, use: (value: T) => void, undo: () => void): void {
    answer.then(
      (value) => {
        if (!this.over) use(value);
      },
      (err: unknown) => {
        if (this.over) return;
        undo();
        this.loaded.onProblem(err);
      },
    );
  }

  private viewDots(camera: Camera): void {
    const { scene, tiles } = this;
    const level = levelOf(finenessOf(camera));
    const wanted = tilesInView(camera, level, reached(scene.map.bounds, level));
    const keys = wanted.map(([x, y]) => `${level}/${x}/${y}`);
    const missing = wanted.filter((_, i) => !tiles.has(keys[i] ?? ""));
    for (let i = 0; i < missing.length; i += MOST_TILES) this.askTiles(level, missing.slice(i, i + MOST_TILES));
    const key = keys.join();
    if (key === this.dotsKey || keys.some((one) => tiles.get(one) == null)) return;
    this.dotsKey = key;
    // Always in the same order, so that what lies over what does not change with a drag.
    const rows = [...keys].sort().map((one) => tiles.get(one) ?? new Float32Array(0));
    scene.dots = dotsOf(level, rows);
    this.loaded.onDots();
    this.forget(new Set(keys));
  }
  private askTiles(level: number, tiles: [number, number][]): void {
    const keys = tiles.map(([x, y]) => `${level}/${x}/${y}`);
    for (const key of keys) this.tiles.set(key, null);
    this.when(
      this.scene.answers.tiles(level, tiles),
      (rows) => {
        keys.forEach((key, i) => this.tiles.set(key, rows[i] ?? new Float32Array(0)));
        this.loaded.onNames();
      },
      () => keys.forEach((key) => this.tiles.delete(key)),
    );
  }
  /** The oldest go first: a map holds them in the order they were asked for. */
  private forget(needed: ReadonlySet<string>): void {
    for (const [key, rows] of this.tiles) {
      if (this.tiles.size <= MOST_KEPT) return;
      if (rows !== null && !needed.has(key)) this.tiles.delete(key);
    }
  }

  private viewTopics(camera: Camera, open: readonly number[]): void {
    const { map, topics, answers } = this.scene;
    const missing = [...map.areas.keys()].filter((i) => {
      const area = map.areas[i];
      return area !== undefined && !topics.has(i) && (open[i] ?? 0) > 0.02 && camera.sees(area, area.r);
    });
    const areas = missing.slice(0, MOST_AREAS);
    if (areas.length === 0) return;
    for (const i of areas) topics.set(i, null);
    this.when(
      answers.topics(areas),
      (found) => {
        areas.forEach((area, i) => topics.set(area, found[i] ?? []));
        this.loaded.onNames();
      },
      () => areas.forEach((area) => topics.delete(area)),
    );
  }

  private viewLinks(camera: Camera): void {
    const { scene } = this;
    const rect = linksRect(camera);
    const key = Object.values(rect).join();
    if (key === this.nearKey) return;
    this.nearKey = key;
    this.when(
      scene.answers.links(rect),
      (links) => {
        if (key !== this.nearKey) return;
        scene.near = nearOf(scene.map, links);
        this.loaded.onNear();
      },
      () => {
        if (key === this.nearKey) this.nearKey = "";
      },
    );
  }
}

/** Merged dots may stand a little outside of the areas. */
function reached({ x0, y0, x1, y1 }: GraphMap["bounds"], level: number): GraphMap["bounds"] {
  const more = Math.min(4, mapTileSide(level) / 8);
  return { x0: x0 - more, y0: y0 - more, x1: x1 + more, y1: y1 + more };
}
