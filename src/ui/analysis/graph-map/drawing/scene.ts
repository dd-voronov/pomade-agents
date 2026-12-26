// What the page has of one map: the areas, and the parts of the rest that were asked for so far. `Moment` is how all of it is seen in one picture.

import type { GraphMap, MapThing } from "../../../../shared/graph-map.ts";
import { rowsIn } from "../../../../shared/graph-map.ts";
import type { Camera } from "./camera.ts";
import { mix } from "./curve.ts";
import { NO_DOTS, type Dots } from "./dots.ts";
import { firstLines, linkLines, tieLines, type LinkLine, type TieLine } from "./lines.ts";
import { KIND_COLORS, colorOf, kindOf, type Color, type Look } from "../../parts/map-looks.ts";

/** What the backend answers about one map. Each rejects when that map is gone, and the page asks for the next one. */
export interface Answers {
  tiles: (level: number, tiles: [number, number][]) => Promise<Float32Array[]>;
  topics: (areas: number[]) => Promise<MapThing[][]>;
  links: (rect: GraphMap["bounds"]) => Promise<{ links: Float32Array; sessions: MapThing[] }>;
  /** Names of nodes by number, `null` for none there. */
  names: (nodes: number[]) => Promise<({ id: string; name: string } | null)[]>;
  /** Rows of `x, y`. */
  places: (nodes: number[]) => Promise<Float32Array>;
}

/** A node with its place, and what is linked to it. */
export interface Lit {
  node: number;
  id: string;
  name: string;
  /** `null`: a piece. */
  kind: string | null;
  x: number;
  y: number;
  /** Where it stands, or the area it is; -1: none. */
  area: number;
  isArea: boolean;
  first: Float32Array;
  second: Float32Array;
  names: Record<string, string>;
}

/** The parts of a map as they come. `null` for one that was asked for. */
export interface Scene {
  map: GraphMap;
  answers: Answers;
  /** Rows of `number, x, y`. */
  orphans: Float32Array;
  ties: TieLine[];
  /** The most pieces that stand in an area, a giant's left out. */
  most: number;
  dots: Dots;
  topics: Map<number, MapThing[] | null>;
  near: { lines: LinkLine[]; sessions: MapThing[] } | null;
  texts: Map<number, { id: string; name: string } | null>;
}

export function sceneOf(map: GraphMap, answers: Answers): Scene {
  const standing = map.areas.filter(({ id }) => id === null || id !== map.tooLarge?.id).map((area) => area.standing);
  return { map, answers, orphans: rowsIn(map.orphans.rows), ties: tieLines(map), most: Math.max(1, ...standing), dots: NO_DOTS, topics: new Map(), near: null, texts: new Map() };
}
export const nearOf = (map: GraphMap, { links, sessions }: { links: Float32Array; sessions: MapThing[] }): Scene["near"] => ({ lines: linkLines(links, map.rels), sessions });

export const colorsOf = (map: Pick<GraphMap, "areas">, look: Look): Color[] => map.areas.map(({ kind }) => colorOf(KIND_COLORS[look][kindOf(kind ?? "")]));

/** What is chosen, with its lines. */
export interface Chosen {
  lit: Lit;
  lines: LinkLine[];
  /** By number. */
  neighbors: ReadonlySet<number>;
}
export function chosenOf(lit: Lit, rels: readonly string[]): Chosen {
  const neighbors = new Set<number>();
  for (let i = 2; i < lit.first.length; i += 10) neighbors.add(lit.first[i] ?? -1);
  return { lit, lines: firstLines(lit, lit.first, rels), neighbors };
}

/** While another map takes the place of the one before: where each area comes from, by its index; `null`: it was not there. */
export interface Glide {
  /** 0 where they were, 1 where they are. */
  t: number;
  from: readonly ({ x: number; y: number } | null)[];
  /** Areas that are none any more; they shrink away. */
  gone: readonly { x: number; y: number; kind: string | null; standing: number }[];
}

export interface Moment {
  scene: Scene;
  camera: Camera;
  look: Look;
  /** By area. */
  colors: readonly Color[];
  /** By area: 0 a cloud, 1 its topics and dots. */
  open: readonly number[];
  chosen: Chosen | null;
  /** How much what does not belong to it is dimmed. */
  dim: number;
  /** 0 to 1 while the map comes into view. */
  seen: number;
  glide: Glide | null;
}

/** Where an area stands now. */
export function areaPlace({ scene, glide }: Pick<Moment, "scene" | "glide">, index: number): { x: number; y: number } {
  const area = scene.map.areas[index] ?? { x: 0, y: 0 };
  const from = glide?.from[index] ?? null;
  return glide === null || from === null ? area : { x: mix(from.x, area.x, glide.t), y: mix(from.y, area.y, glide.t) };
}

/** Of what does not belong to what is chosen; `low`: how much is left of it. */
export function lightOf({ chosen, dim }: Pick<Moment, "chosen" | "dim">, node: number | null, low: number): number {
  return chosen === null || dim === 0 || node === chosen.lit.node || (node !== null && chosen.neighbors.has(node)) ? 1 : mix(1, low, dim);
}
