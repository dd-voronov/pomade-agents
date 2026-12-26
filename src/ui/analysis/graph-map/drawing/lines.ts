// Every line of the map as rows for the graphics card: strands between areas, links near by, the links of what is chosen, and one that the pointer is on.

import { LINK, LINK_WIDTH, NEIGHBOR, NEIGHBOR_WIDTH, type GraphMap, type MapArea } from "../../../../shared/graph-map.ts";
import { colorOf, LINK_COLORS, type Color, type Look } from "../../parts/map-looks.ts";

/** Ends, the color at both, and how: width, bend, style, area. */
export const LINE_ATTRIBUTES = [4, 4, 4, 4] as const;
/** As in `shaders/lines.ts`. */
const STYLE = { plain: 0, dashed: 1, dotted: 2, begun: 3 } as const;
type Style = keyof typeof STYLE;
/** In no area, so it is not dimmed with one. */
const NOWHERE = -1;

/** How far a link leaves the straight line, as a part of its length. */
export const LINK_BEND = 0.06;
const TIE_BEND = 0.11;

export interface Ends {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  bend: number;
}
/** What the pointer can be on. `begun`: only its beginning is drawn. */
export interface LinkLine extends Ends {
  link: number;
  rel: string;
  area: number;
  begun: boolean;
}
export interface TieLine extends Ends {
  a: number | "user";
  b: number;
  count: number;
}
export type Line = LinkLine | TieLine;
export const isTie = (line: Line): line is TieLine => "count" in line;

export interface Palette {
  look: Look;
  /** By area. */
  colors: readonly Color[];
}
const colorIn = ({ look, colors }: Palette, area: number): Color => colors[area] ?? colorOf(LINK_COLORS[look].plain);

interface Pen {
  color: Color;
  style: Style;
  width: number;
  alpha: number;
}
function penOf(rel: string, area: number, palette: Palette): Pen {
  const colors = LINK_COLORS[palette.look];
  switch (rel) {
    case "supports":
      return { color: colorOf(colors.supports), style: "plain", width: 1.6, alpha: 0.95 };
    case "contradicts":
      return { color: colorOf(colors.contradicts), style: "dashed", width: 1.8, alpha: 1 };
    case "supersedes":
      return { color: colorOf(colors.supersedes), style: "dotted", width: 1.8, alpha: 0.9 };
    case "extracted_from":
      return { color: colorOf(colors.plain), style: "plain", width: 1, alpha: palette.look === "night" ? 0.16 : 0.3 };
    case "about":
      return { color: colorIn(palette, area), style: "plain", width: 1.3, alpha: 0.5 };
    default:
      return { color: colorIn(palette, area), style: "plain", width: 1, alpha: 0.3 };
  }
}

/** Rows of `LINE_ATTRIBUTES`. */
type Rows = number[];
const light = ([r, g, b]: Color, alpha: number): Color4 => [r * alpha, g * alpha, b * alpha, alpha];
type Color4 = [number, number, number, number];

function pushLink(rows: Rows, { x0, y0, x1, y1, bend, rel, area, begun }: Omit<LinkLine, "link">, palette: Palette, gain: number, dimmedWith: number): void {
  const { color, style, width, alpha } = penOf(rel, area, palette);
  const ink = light(color, Math.min(1, alpha * gain));
  rows.push(x0, y0, x1, y1, ...ink, ...ink, width, bend, STYLE[begun ? "begun" : style], dimmedWith);
}

/** Deterministic, so that the threads of a strand lie where they lay. */
function numbersFrom(seed: number): () => number {
  let now = seed;
  return () => {
    now = (Math.imul(now, 1103515245) + 12345) >>> 0;
    return now / 4294967296;
  };
}
/** A tie weaker than this part of the strongest is not drawn. */
const WEAKEST = 0.06;
const MOST_THREADS = 26;

/** The strands between areas, and from the user's own node when it is shown. A giant's do not make all others thin. */
export function tieLines(map: Pick<GraphMap, "areas" | "ties" | "user" | "tooLarge" | "settings">): TieLine[] {
  const { areas, ties, user, tooLarge, settings } = map;
  const giant = areas.findIndex(({ id }) => id !== null && id === tooLarge?.id);
  const strongest = strongestTie(ties, giant);
  const place = (area: number): MapArea | undefined => areas[area];
  const lines: TieLine[] = [];
  for (const { a, b, count } of ties) {
    const [from, to] = [place(a), place(b)];
    if (from === undefined || to === undefined || count < strongest * WEAKEST) continue;
    lines.push({ a, b, count, x0: from.x, y0: from.y, x1: to.x, y1: to.y, bend: ((a * 7 + b * 13) % 2) * 2 * TIE_BEND - TIE_BEND });
  }
  if (user !== null && settings.user) {
    for (const { area, count } of user.ties) {
      const to = place(area);
      if (to !== undefined && count >= strongest * WEAKEST) lines.push({ a: "user", b: area, count, x0: user.x, y0: user.y, x1: to.x, y1: to.y, bend: ((area * 13) % 2) * 2 * TIE_BEND - TIE_BEND });
    }
  }
  return lines;
}
const strongestTie = (ties: GraphMap["ties"], giant: number): number => Math.max(1, ...ties.filter(({ a, b }) => a !== giant && b !== giant).map(({ count }) => count));

/** All ties of the user meet in one point, and are drawn weaker for that. */
const USER_TIES = 0.25;
/** Of each tie as many threads as it is strong, spread within the areas. */
export function tieRows(lines: readonly TieLine[], map: Pick<GraphMap, "areas" | "ties" | "tooLarge">, palette: Palette, userColor: Color): Float32Array {
  const night = palette.look === "night";
  const giant = map.areas.findIndex(({ id }) => id !== null && id === map.tooLarge?.id);
  const strongest = strongestTie(map.ties, giant);
  // Its strands go everywhere, over all the others.
  const crowd = map.tooLarge === null ? 1 : night ? 0.45 : 0.6;
  const random = numbersFrom(7);
  const rows: Rows = [];
  const spread = (radius: number): [number, number] => {
    const [turn, far] = [random() * 2 * Math.PI, radius * 0.62 * Math.sqrt(random())];
    return [Math.cos(turn) * far, Math.sin(turn) * far];
  };
  for (const { a, b, count, x0, y0, x1, y1, bend } of lines) {
    const from = a === "user" ? userColor : colorIn(palette, a);
    const to = colorIn(palette, b);
    const threads = Math.min(MOST_THREADS, Math.round(1 + 21 * (count / strongest)));
    for (let i = 0; i < threads; i++) {
      const [fromX, fromY] = spread(a === "user" ? 2 : (map.areas[a]?.r ?? 0));
      const [toX, toY] = spread(map.areas[b]?.r ?? 0);
      const alpha = (night ? 0.2 : 0.15) * crowd * (a === "user" ? USER_TIES : 1) * (0.45 + 0.55 * random());
      rows.push(x0 + fromX, y0 + fromY, x1 + toX, y1 + toY, ...light(from, alpha), ...light(to, alpha), night ? 0.9 : 0.8, bend + (random() - 0.5) * 0.05, STYLE.plain, NOWHERE);
    }
  }
  return Float32Array.from(rows);
}

/** The links near by, as the backend gives them. */
export function linkLines(links: Float32Array, rels: readonly string[]): LinkLine[] {
  return Array.from({ length: links.length / LINK_WIDTH }, (_, i) => {
    const of = (key: number): number => links[i * LINK_WIDTH + key] ?? 0;
    return { x0: of(LINK.fromX), y0: of(LINK.fromY), x1: of(LINK.toX), y1: of(LINK.toY), bend: LINK_BEND, rel: rels[of(LINK.rel)] ?? "", link: of(LINK.link), area: of(LINK.area), begun: of(LINK.far) === 1 };
  });
}
export function linkRows(lines: readonly LinkLine[], palette: Palette): Float32Array {
  const rows: Rows = [];
  for (const line of lines) pushLink(rows, line, palette, 1, line.area);
  return Float32Array.from(rows);
}

/** So many neighbors are a crowd: each of its links is faint, and none can be clicked. */
export const CROWD = 80;
/** From the node to its neighbors. */
export function firstLines(node: { x: number; y: number; area: number }, first: Float32Array, rels: readonly string[]): LinkLine[] {
  return Array.from({ length: first.length / NEIGHBOR_WIDTH }, (_, i) => {
    const of = (key: number): number => first[i * NEIGHBOR_WIDTH + key] ?? 0;
    return { x0: node.x, y0: node.y, x1: of(NEIGHBOR.x), y1: of(NEIGHBOR.y), bend: LINK_BEND, rel: rels[of(NEIGHBOR.rel)] ?? "", link: of(NEIGHBOR.link), area: of(NEIGHBOR.area) >= 0 ? of(NEIGHBOR.area) : node.area, begun: false };
  });
}
export function firstRows(lines: readonly LinkLine[], palette: Palette): Float32Array {
  const gain = lines.length <= CROWD ? 2.2 : palette.look === "night" ? 0.09 : 0.14;
  const rows: Rows = [];
  for (const line of lines) pushLink(rows, line, palette, gain, NOWHERE);
  return Float32Array.from(rows);
}
/** From the neighbors to theirs. */
export function secondRows(second: Float32Array, rels: readonly string[], palette: Palette): Float32Array {
  const rows: Rows = [];
  for (let i = 0; i < second.length; i += NEIGHBOR_WIDTH) {
    const of = (key: number): number => second[i + key] ?? 0;
    const rel = rels[of(NEIGHBOR.rel)] ?? "";
    // A session's lines are faint near by, but here they show the way.
    pushLink(rows, { x0: of(NEIGHBOR.viaX), y0: of(NEIGHBOR.viaY), x1: of(NEIGHBOR.x), y1: of(NEIGHBOR.y), bend: LINK_BEND, rel: rel === "extracted_from" ? "involves" : rel, area: of(NEIGHBOR.area), begun: false }, palette, palette.look === "night" ? 0.6 : 0.8, NOWHERE);
  }
  return Float32Array.from(rows);
}

/** One line that the pointer is on or that was clicked. */
export function lineRows(line: Line, palette: Palette): Float32Array {
  const rows: Rows = [];
  if (isTie(line)) {
    const color = light(colorIn(palette, line.a === "user" ? line.b : line.a), 1);
    rows.push(line.x0, line.y0, line.x1, line.y1, ...color, ...color, 2.5, line.bend, STYLE.plain, NOWHERE);
  } else pushLink(rows, line, palette, 3, NOWHERE);
  return Float32Array.from(rows);
}

/** How far a point of the window is from a curve between two others. `shown`: the part of it that is drawn. */
export function distanceTo(px: number, py: number, [ax, ay]: readonly [number, number], [bx, by]: readonly [number, number], bend: number, shown = 1): number {
  const wide = Math.abs(bend) * Math.hypot(bx - ax, by - ay) + 12;
  if (px < Math.min(ax, bx) - wide || px > Math.max(ax, bx) + wide || py < Math.min(ay, by) - wide || py > Math.max(ay, by) + wide) return Infinity;
  const [mx, my] = [(ax + bx) / 2 - (by - ay) * bend, (ay + by) / 2 + (bx - ax) * bend];
  let nearest = Infinity;
  let [fromX, fromY] = [ax, ay];
  const steps = 10;
  for (let i = 1; i <= steps; i++) {
    const t = (i / steps) * shown;
    const [toX, toY] = [(1 - t) ** 2 * ax + 2 * (1 - t) * t * mx + t * t * bx, (1 - t) ** 2 * ay + 2 * (1 - t) * t * my + t * t * by];
    const [wayX, wayY] = [toX - fromX, toY - fromY];
    const along = Math.max(0, Math.min(1, ((px - fromX) * wayX + (py - fromY) * wayY) / (wayX * wayX + wayY * wayY + 1e-6)));
    nearest = Math.min(nearest, Math.hypot(fromX + wayX * along - px, fromY + wayY * along - py));
    [fromX, fromY] = [toX, toY];
  }
  return nearest;
}
