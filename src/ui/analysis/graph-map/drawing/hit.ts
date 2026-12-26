// What lies under the pointer: words and things first, then dots, links, the area around, and the strands between areas.

import { DOT, DOT_WIDTH, NEIGHBOR_WIDTH } from "../../../../shared/graph-map.ts";
import { dotInWindow, radiusOf } from "./dots.ts";
import { LINKS_SCALE } from "./levels.ts";
import { distanceTo, type Line, type LinkLine, type TieLine } from "./lines.ts";
import type { Placed } from "./marks.ts";
import type { Box } from "./placing.ts";
import type { Moment } from "./scene.ts";

export type Hit =
  /** A piece, a topic or a session; `id` and `name` as far as they are known. */
  | { is: "node"; node: number; id: string | null; name: string; x: number; y: number }
  /** An index in `GraphMap.areas`. */
  | { is: "area"; area: number }
  | { is: "merged"; x: number; y: number; reach: number; count: number }
  | { is: "link"; line: LinkLine }
  | { is: "tie"; line: TieLine };

export interface Word extends Box {
  hit: Hit;
}

const THING_SLACK = 7;
const DOT_SLACK = 6;
const LINE_SLACK = 6;
const TIE_SLACK = 9;
/** Links of a crowd of neighbors cannot be told apart. */
const MOST_LINKS = 400;
/** A link that is only begun can be clicked as far as it is seen. */
const BEGUN = 90;

export const hitOf = ({ node, id, name, x, y, area }: Placed): Hit => (area === null ? { is: "node", node, id, name, x, y } : { is: "area", area });

export function hitAt(px: number, py: number, moment: Moment, things: readonly Placed[], words: readonly Word[]): Hit | null {
  const word = (): Hit | null => words.find(({ x, y, width, height }) => px >= x && px <= x + width && py >= y && py <= y + height)?.hit ?? null;
  return thingAt(px, py, moment, things) ?? word() ?? dotAt(px, py, moment) ?? linkAt(px, py, moment) ?? areaAt(px, py, moment) ?? tieAt(px, py, moment);
}

/** The nearest of all, within `slack`. */
function nearest<T>(all: Iterable<T>, slack: number, distance: (one: T) => number): T | null {
  let best: T | null = null;
  let least = slack;
  for (const one of all) {
    const far = distance(one);
    if (far < least) [least, best] = [far, one];
  }
  return best;
}

function thingAt(px: number, py: number, { camera }: Moment, things: readonly Placed[]): Hit | null {
  const found = nearest(things, THING_SLACK, ({ x, y, radius }) => {
    const [tx, ty] = camera.toWindow(x, y);
    return Math.hypot(tx - px, ty - py) - radius;
  });
  return found === null ? null : hitOf(found);
}

function dotAt(px: number, py: number, moment: Moment): Hit | null {
  const { scene, camera, open } = moment;
  const { rows, count } = scene.dots;
  const of = (i: number, key: number): number => rows[i * DOT_WIDTH + key] ?? 0;
  const i = nearest(Array(count).keys(), DOT_SLACK, (one) => {
    const opened = open[of(one, DOT.area)] ?? 0;
    // From afar they are points of light.
    if (opened < 0.4) return Infinity;
    const [x, y] = dotInWindow(scene.dots, one, 1, opened, camera);
    return Math.hypot(x - px, y - py) - radiusOf(of(one, DOT.count));
  });
  if (i === null) return null;
  const at = { x: of(i, DOT.x), y: of(i, DOT.y) };
  if (of(i, DOT.count) > 1) return { is: "merged", ...at, reach: of(i, DOT.reach), count: of(i, DOT.count) };
  const node = of(i, DOT.piece);
  const known = scene.texts.get(node);
  return { is: "node", node, id: known?.id ?? null, name: known?.name ?? "", ...at };
}

function linkAt(px: number, py: number, { scene, camera, chosen }: Moment): Hit | null {
  const distance = ({ x0, y0, x1, y1, bend, begun }: LinkLine): number => {
    const [from, to] = [camera.toWindow(x0, y0), camera.toWindow(x1, y1)];
    return distanceTo(px, py, from, to, bend, begun ? Math.min(1, BEGUN / Math.max(1, Math.hypot(to[0] - from[0], to[1] - from[1]))) : 1);
  };
  const own = chosen === null || chosen.lit.first.length > MOST_LINKS * NEIGHBOR_WIDTH ? null : nearest(chosen.lines, LINE_SLACK, distance);
  const line = own ?? (camera.scale > LINKS_SCALE * 1.5 ? nearest(scene.near?.lines ?? [], LINE_SLACK, distance) : null);
  return line === null ? null : { is: "link", line };
}

function areaAt(px: number, py: number, { scene, camera }: Moment): Hit | null {
  const { x, y } = camera.toMap(px, py);
  const { areas } = scene.map;
  const area = nearest(areas.keys(), 1.12, (i) => {
    const one = areas[i];
    return one === undefined ? Infinity : Math.hypot(one.x - x, one.y - y) / one.r;
  });
  return area === null ? null : { is: "area", area };
}

function tieAt(px: number, py: number, { scene, camera }: Moment): Hit | null {
  if (camera.depth >= 2.2) return null;
  const line = nearest(scene.ties, TIE_SLACK, ({ x0, y0, x1, y1, bend }) => distanceTo(px, py, camera.toWindow(x0, y0), camera.toWindow(x1, y1), bend));
  return line === null ? null : { is: "tie", line };
}

export function isSameHit(a: Hit | null, b: Hit | null): boolean {
  if (a === null || b === null || a.is !== b.is) return a === b;
  switch (a.is) {
    case "node":
      return b.is === "node" && a.node === b.node && a.name === b.name;
    case "area":
      return b.is === "area" && a.area === b.area;
    case "merged":
      return b.is === "merged" && a.x === b.x && a.y === b.y;
    case "link":
      return b.is === "link" && a.line.link === b.line.link;
    case "tie":
      return b.is === "tie" && a.line.a === b.line.a && a.line.b === b.line.b;
  }
}
export const lineOf = (hit: Hit | null): Line | null => (hit?.is === "link" || hit?.is === "tie" ? hit.line : null);
