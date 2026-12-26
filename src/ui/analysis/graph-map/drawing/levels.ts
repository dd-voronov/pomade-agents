// How much of the map is seen at a scale: which level of the dots, how far an area is open, and when single pieces and their links come.
//
// From afar the dots are fine points of light that nobody clicks; nearer they become fewer and larger, each a dot with a number or a piece.

import { MAP_FINEST, mapTileSide, type GraphMap } from "../../../../shared/graph-map.ts";
import type { Camera } from "./camera.ts";
import { between, mix, rise } from "./curve.ts";

type Seen = Pick<Camera, "scale" | "depth">;

/** At this many pixels a unit even a small map stands as openly as a large one seen from near. */
const roomy = (scale: number): number => rise(16, 30, scale);

/** Pieces in a square unit of an area as it is laid out, and more of them where it cannot grow: *General* is never larger than the largest other one. */
const ROOMY_DENSITY = 1.3;
type Packed = Pick<GraphMap["areas"][number], "r" | "standing">;
/** How much of its light a dot keeps where dots are packed, so that a crowded area is no brighter than another and its name can be read. */
export const calmOf = ({ r, standing }: Packed): number => Math.min(1, ROOMY_DENSITY / Math.max(1e-6, standing / r ** 2));

/** Doublings a packed area opens later, by the doublings of its density; at 0.5 its pieces have exactly as much room. */
const LATE = 0.75;
/** An area: 0 a cloud, 1 its topics and dots. A packed one opens nearer: where its pieces have as much room in the window, and somewhat
 *  later, as the dots of many small topics stand between one another there. */
export function opennessOf(area: Packed, { scale, depth }: Seen): number {
  const packed = Math.log2(calmOf(area)) * LATE;
  const [near, room] = [depth + packed, roomy(scale * 2 ** packed)];
  return Math.max(rise(150, 330, area.r * scale * 2 ** packed), rise(2.7, 4, near), room) * Math.max(rise(0.5, 1.1, near), room);
}

/** What is linked to a third of all pieces stands in the middle, where all strands cross as well. */
const GIANT_CALM = 0.55;
export const calmOfAll = ({ areas, tooLarge }: Pick<GraphMap, "areas" | "tooLarge">): number[] => areas.map((area) => calmOf(area) * (tooLarge !== null && area.id === tooLarge.id ? GIANT_CALM : 1));

/** `opennessOf` for the map as a whole. */
export const opennessOfAll = ({ scale, depth }: Seen): number => Math.max(rise(0.6, 3.4, depth), roomy(scale));

/** Between which two levels the map stands: 3.4 is past level 3 on the way to 4. */
export function finenessOf({ scale, depth }: Seen): number {
  const doublings = Math.log2(scale);
  const larger = mix(2.7, -1.1, Math.max(rise(0.2, 3.4, depth), roomy(scale)));
  return between(0.001, MAP_FINEST, doublings + larger + 2.3 * rise(3.5, 5, doublings));
}
/** The level whose dots are drawn. */
export const levelOf = (fineness: number): number => Math.max(1, Math.ceil(fineness));
/** Whether the dots of a level stand each at its own place, or all in the ones of the level above that they go into. */
export const isApart = (fineness: number, level: number): boolean => fineness - (level - 1) > 0.5;

/** 1: close up. */
export const closenessOf = ({ scale }: Seen): number => rise(4.6, 6.2, Math.log2(scale));
/** How far the links of single pieces are seen; from `LINKS_SCALE` on they are asked for. */
export const LINKS_SCALE = 26;
export const linksAt = ({ scale }: Seen): number => rise(27, 52, scale);
export const textsAt = ({ scale }: Seen): number => rise(66, 96, scale);

/** So much around the window is loaded too, for dragging. */
const MARGIN = 0.3;
/** `graph.mapTiles` takes no more at once. */
export const MOST_TILES = 64;
type Rect = GraphMap["bounds"];
type Window = Pick<Camera, "x" | "y" | "scale" | "width" | "height">;
/** The tiles of a level that cover the window and a margin, as far as the map reaches; the middle ones first. */
export function tilesInView(camera: Window, level: number, bounds: Rect): [number, number][] {
  const side = mapTileSide(level);
  const [wide, high] = [(camera.width / 2 / camera.scale) * (1 + MARGIN), (camera.height / 2 / camera.scale) * (1 + MARGIN)];
  const first = (at: number, edge: number): number => Math.floor(Math.max(at, edge) / side);
  const last = (at: number, edge: number): number => Math.floor(Math.min(at, edge) / side);
  const tiles: [number, number][] = [];
  for (let x = first(camera.x - wide, bounds.x0); x <= last(camera.x + wide, bounds.x1); x++)
    for (let y = first(camera.y - high, bounds.y0); y <= last(camera.y + high, bounds.y1); y++) tiles.push([x, y]);
  const far = ([x, y]: [number, number]): number => Math.hypot((x + 0.5) * side - camera.x, (y + 0.5) * side - camera.y);
  return tiles.sort((a, b) => far(a) - far(b));
}

/** The part of the map whose links are asked for: larger than the window and the same for a while, so that not every move asks again. */
export function linksRect(camera: Window): Rect {
  const from = LINKS_SCALE * 2 ** Math.floor(Math.log2(camera.scale / LINKS_SCALE));
  const [wide, high] = [(camera.width / 2 / from) * 1.1, (camera.height / 2 / from) * 1.1];
  const step = wide * 0.7;
  const [x, y] = [Math.floor(camera.x / step), Math.floor(camera.y / step)];
  return { x0: x * step - wide, y0: y * step - high, x1: (x + 1) * step + wide, y1: (y + 1) * step + high };
}
