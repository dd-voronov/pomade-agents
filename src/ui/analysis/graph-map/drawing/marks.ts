// The things with a shape: the stars of the areas, topics, sessions, orphans, the user's own node, what is chosen with its neighbors, and what the
// pointer is on.

import { NEIGHBOR, NEIGHBOR_WIDTH, type MapThing } from "../../../../shared/graph-map.ts";
import { mix, rise } from "./curve.ts";
import { radiusOf } from "./dots.ts";
import type { Hit } from "./hit.ts";
import { CROWD, type Line } from "./lines.ts";
import { closenessOf } from "./levels.ts";
import { KIND_COLORS, KIND_SHAPE, PLAIN_MARK, SHAPE, colorOf, kindOf, type Color, type Look } from "../../parts/map-looks.ts";
import { areaPlace, lightOf, type Moment } from "./scene.ts";

/** Place, radius and shape; color; glow, hollow, white in the middle, ring. */
export const MARK_ATTRIBUTES = [4, 4, 4] as const;
/** More neighbors than this are points only, and none can be clicked. */
const POINTS_ONLY = 400;

interface Form {
  glow?: number;
  hollow?: boolean;
  /** White in the middle, 0 to 1. */
  white?: number;
  ring?: number;
}

/** A thing as it stands on the map now: for its name and for the pointer. */
export interface Placed {
  node: number;
  /** `null` until it is known. */
  id: string | null;
  /** Empty until it is known. */
  name: string;
  /** `null`: a piece. */
  kind: string | null;
  x: number;
  y: number;
  count: number;
  /** Pixels. */
  radius: number;
  /** The area it is; `null`: none. */
  area: number | null;
}

export interface Marks {
  rows: Float32Array;
  things: Placed[];
}

/** An area's star in pixels: by how many pieces stand in it. */
export const starRadius = (standing: number, most: number, open: number): number => Math.min(13, 3.2 + 5.2 * Math.sqrt(standing / most)) * mix(0.72, 1.35, open);
/** In the color and the shape of its kind; a session is a square with nothing in it. */
export const isHollow = (kind: string | null): boolean => kind === "session";
const shapeOf = (kind: string | null): number => (kind === null ? SHAPE.circle : isHollow(kind) ? SHAPE.square : KIND_SHAPE[kindOf(kind)]);
const kindColor = (kind: string | null, look: Look): Color => colorOf(KIND_COLORS[look][kindOf(kind ?? "")]);

const SCREEN_EDGE = 80;

class Collected {
  readonly rows: number[] = [];
  readonly things: Placed[] = [];
  private readonly moment: Moment;
  constructor(moment: Moment) {
    this.moment = moment;
  }
  isNear(x: number, y: number): boolean {
    const { camera } = this.moment;
    const [px, py] = camera.toWindow(x, y);
    return px > -SCREEN_EDGE && py > -SCREEN_EDGE && px < camera.width + SCREEN_EDGE && py < camera.height + SCREEN_EDGE;
  }
  add({ x, y }: { x: number; y: number }, radius: number, shape: number, [r, g, b]: Color, alpha: number, { glow = 0, hollow = false, white = 0, ring = 0 }: Form = {}): void {
    if (alpha < 0.01 || radius < 0.3 || !this.isNear(x, y)) return;
    this.rows.push(x, y, radius, shape, r, g, b, alpha, glow, hollow ? 1 : 0, white, ring);
  }
  name(thing: Placed): void {
    if (this.isNear(thing.x, thing.y)) this.things.push(thing);
  }
}
const placed = ({ node, id, name, kind, x, y, count }: MapThing, radius: number): Placed => ({ node, id, name, kind, x, y, count, radius, area: null });

/** `hovered` and `picked`: what the pointer is on, and the line whose card is open. */
export function marksOf(moment: Moment, hovered: Hit | null, picked: Line | null): Marks {
  const all = new Collected(moment);
  addAreas(all, moment);
  addUser(all, moment);
  addOrphans(all, moment);
  addSessions(all, moment);
  if (moment.chosen !== null && moment.dim > 0.01) addChosen(all, moment, moment.chosen);
  const plain = PLAIN_MARK[moment.look];
  if (picked !== null) for (const at of [{ x: picked.x0, y: picked.y0 }, { x: picked.x1, y: picked.y1 }]) all.add(at, 6, SHAPE.circle, plain, 1, { glow: 0.9, ring: 1 });
  if (hovered?.is === "node") all.add(hovered, 5, SHAPE.circle, plain, 0.75, { hollow: true, ring: 1 });
  if (hovered?.is === "merged") all.add(hovered, radiusOf(hovered.count), SHAPE.circle, plain, 0.75, { hollow: true, ring: 1 });
  return { rows: Float32Array.from(all.rows), things: all.things };
}

function addAreas(all: Collected, moment: Moment): void {
  const { scene, camera, look, colors, open, chosen, seen, glide } = moment;
  const night = look === "night";
  const ringOf = (node: number | null): number => (chosen !== null && node === chosen.lit.node ? moment.dim : 0);
  scene.map.areas.forEach((area, i) => {
    const opened = open[i] ?? 0;
    // General has no star, only its topics.
    if (area.node !== null) {
      const at = areaPlace(moment, i);
      // One that was not there before grows.
      const grown = glide === null || glide.from[i] != null ? 1 : rise(0.4, 1, glide.t);
      const radius = starRadius(area.standing, scene.most, opened) * grown;
      all.add(at, radius, shapeOf(area.kind), colors[i] ?? kindColor(area.kind, look), lightOf(moment, area.node, 0.3) * seen, { glow: night ? 0.9 : 0.6, white: night ? 1 : 0, ring: ringOf(area.node) });
      all.name({ node: area.node, id: area.id, name: area.name, kind: area.kind, ...at, count: area.linked, radius, area: i });
    }
    if (opened <= 0.02 || !camera.sees(area, area.r * 1.2)) return;
    for (const topic of scene.topics.get(i) ?? []) {
      const small = 3 + Math.min(5, Math.sqrt(topic.count) * 0.55);
      all.add(topic, small, shapeOf(topic.kind), kindColor(topic.kind, look), opened * lightOf(moment, topic.node, 0.3) * seen, { glow: night ? 0.55 : 0.3, white: night ? 0.7 : 0, ring: ringOf(topic.node) });
      if (opened > 0.4) all.name(placed(topic, small));
    }
  });
  for (const area of glide?.gone ?? []) all.add(area, starRadius(area.standing, scene.most, 0) * (1 - rise(0, 0.6, glide?.t ?? 1)), shapeOf(area.kind), kindColor(area.kind, look), 1, { glow: night ? 0.9 : 0.6, white: night ? 1 : 0 });
}

function addUser(all: Collected, moment: Moment): void {
  const { user, settings } = moment.scene.map;
  if (user === null || !settings.user) return;
  all.add(user, 10, SHAPE.circle, PLAIN_MARK[moment.look], lightOf(moment, user.node, 0.3) * moment.seen, { glow: 1, white: 1, ring: moment.chosen?.lit.node === user.node ? moment.dim : 0 });
  all.name(placed(user, 10));
}

function addOrphans(all: Collected, moment: Moment): void {
  const { scene, look, chosen, seen, dim } = moment;
  if (!scene.map.settings.orphans) return;
  for (let i = 0; i < scene.orphans.length; i += 3) {
    const [node = -1, x = 0, y = 0] = scene.orphans.subarray(i, i + 3);
    all.add({ x, y }, 4.5, SHAPE.circle, kindColor(null, look), lightOf(moment, node, 0.3) * seen, { glow: 0.3, hollow: true, ring: chosen?.lit.node === node ? dim : 0 });
    all.name({ node, id: null, name: "", kind: null, x, y, count: 0, radius: 5, area: null });
  }
}

function addSessions(all: Collected, moment: Moment): void {
  const { scene, camera, look, chosen, seen, dim } = moment;
  const shown = rise(34, 64, camera.scale);
  if (shown === 0) return;
  for (const session of scene.near?.sessions ?? []) {
    all.add(session, 4, SHAPE.square, kindColor(null, look), shown * lightOf(moment, session.node, 0.3) * seen * 0.9, { glow: 0.2, hollow: true, ring: chosen?.lit.node === session.node ? dim : 0 });
    if (shown > 0.4) all.name(placed(session, 5));
  }
}

function addChosen(all: Collected, { scene, camera, look, colors, dim }: Moment, { lit }: NonNullable<Moment["chosen"]>): void {
  const night = look === "night";
  const { kinds, areas } = scene.map;
  const kindAt = (index: number): string | null => (index < 0 ? null : (kinds[index] ?? "other"));
  /** A piece wears the color of its area. */
  const colorAt = (kind: string | null, area: number): Color => (kind === null ? colors[area] : undefined) ?? kindColor(kind, look);
  const areaNodes = new Set(areas.map(({ node }) => node));
  for (let i = 0; i < lit.second.length; i += NEIGHBOR_WIDTH) {
    const of = (key: number): number => lit.second[i + key] ?? 0;
    const kind = kindAt(of(NEIGHBOR.kind));
    all.add({ x: of(NEIGHBOR.x), y: of(NEIGHBOR.y) }, kind === null ? 2.6 : 3, shapeOf(kind), colorAt(kind, of(NEIGHBOR.area)), dim * 0.5, { glow: 0.3, white: night ? 0.5 : 0 });
  }
  const count = lit.first.length / NEIGHBOR_WIDTH;
  const points = count > POINTS_ONLY;
  for (let i = 0; i < lit.first.length; i += NEIGHBOR_WIDTH) {
    const of = (key: number): number => lit.first[i + key] ?? 0;
    const node = of(NEIGHBOR.node);
    if (areaNodes.has(node)) continue;
    const kind = kindAt(of(NEIGHBOR.kind));
    const at = { x: of(NEIGHBOR.x), y: of(NEIGHBOR.y) };
    if (points) {
      all.add(at, 1.3 + closenessOf(camera) * 3, shapeOf(kind), colorAt(kind, of(NEIGHBOR.area)), dim * 0.7, { glow: 0.15, white: night ? 0.3 : 0 });
      continue;
    }
    all.add(at, kind === null ? 5 : 5.5, shapeOf(kind), colorAt(kind, of(NEIGHBOR.area)), dim, { glow: count > CROWD ? 0.5 : 0.95, hollow: isHollow(kind), white: night ? 0.9 : 0 });
    all.name({ node, id: null, name: lit.names[String(node)] ?? "", kind, ...at, count: of(NEIGHBOR.count), radius: 6, area: null });
  }
  if (!lit.isArea && lit.node !== scene.map.user?.node) all.add(lit, 7.5, shapeOf(lit.kind), colorAt(lit.kind, lit.area), dim, { glow: 1.5, white: 1, ring: 1 });
}
