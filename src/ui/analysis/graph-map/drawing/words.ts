// Which words the map shows and where. What comes first has the first choice: what is chosen, the areas, the numbers in merged dots, then topics,
// neighbors, sessions and the pieces' own texts. A word that finds no free place waits until the map is nearer; it fades in and out.

import { DOT, DOT_WIDTH } from "../../../../shared/graph-map.ts";
import { mix, rise } from "./curve.ts";
import { dotInWindow, radiusOf } from "./dots.ts";
import { hitOf, type Word } from "./hit.ts";
import { CROWD } from "./lines.ts";
import { calmOf, opennessOfAll, textsAt } from "./levels.ts";
import { isHollow, starRadius, type Placed } from "./marks.ts";
import { AROUND, AROUND_WIDELY, Places, UNDER, boxAt, type Box, type Spot } from "./placing.ts";
import { areaPlace, lightOf, type Moment } from "./scene.ts";
import type { Style, Written } from "./writer.ts";

/** Box in the window, box in the picture of all words, alpha. */
export const WORD_ATTRIBUTES = [4, 4, 1] as const;

export interface Words {
  rows: Float32Array;
  /** Those that can be clicked. */
  words: Word[];
  /** Pieces whose text is to be asked for. */
  unknown: number[];
  /** Some still fade, or wait to be written. */
  goesOn: boolean;
}

export interface Writing {
  /** `null`: not written yet. */
  write: (text: string, style: Style) => Written | null;
  density: number;
  /** Boxes of the page over the map: no word is read under them. */
  blocked: readonly Box[];
  /** Without fading. */
  still: boolean;
}

/** How much of a word's way in or out is done in a picture. */
const FADE = 0.2;
const MOST_NUMBERS = 900;
/** Neighbors of what is chosen that show their text. */
const MOST_NEIGHBORS = 40;
/** A topic of so many pieces has its name even where it is crowded. */
const LARGE_TOPIC = 20;
const NEIGHBOR_TEXTS_SCALE = 20;
const SESSION_NAMES_SCALE = 70;
/** `graph.mapNames` takes no more at once. */
const MOST_NAMES = 500;

/** The words of one picture after the other: it remembers which are shown, so that none of them jumps. */
export class Wording {
  /** How far each word is faded in, by what it names and where it stands to it. */
  private readonly shown = new Map<string, number>();

  words(moment: Moment, apart: { now: number; to: number }, things: readonly Placed[], writing: Writing): Words {
    const sheet = new Sheet(this.shown, moment, writing);
    addChosen(sheet, moment, things);
    addAreaNames(sheet, moment);
    addNumbers(sheet, moment, apart);
    addNames(sheet, moment, things);
    const unknown = addTexts(sheet, moment);
    return sheet.finish(unknown);
  }
}

interface Wanted {
  key: string;
  text: string;
  style: Style;
  /** Of what it names, in the window, and how far from there. */
  at: readonly [number, number];
  gap: number;
  alpha: number;
  spots: readonly Spot[];
  /** Not where the window's edge would cut it, as long as the thing itself is in the window. */
  whole?: boolean;
  hit: Word["hit"];
}

class Sheet {
  /** Of words, and of numbers in dots, which only a large name may cover. */
  readonly places = new Places();
  readonly numbers = new Places();
  private readonly rows: number[] = [];
  private readonly words: Word[] = [];
  private readonly seen = new Set<string>();
  private goesOn = false;
  private readonly shown: Map<string, number>;
  private readonly moment: Moment;
  private readonly writing: Writing;

  constructor(shown: Map<string, number>, moment: Moment, writing: Writing) {
    this.shown = shown;
    this.moment = moment;
    this.writing = writing;
    for (const box of writing.blocked) this.places.take(box);
  }

  /** At the first of its spots that is free; where it stood before it holds on a little longer. */
  put({ key, text, style, at: [px, py], gap, alpha, spots, hit, whole = false }: Wanted): boolean {
    if (alpha < 0.02) return false;
    const word = this.writing.write(text, style);
    if (word === null) {
      this.goesOn = true;
      return false;
    }
    const { width, height } = this.moment.camera;
    const uncut = whole && px > 0 && py > 0 && px < width && py < height;
    let found = false;
    spots.forEach((spot, i) => {
      const box = boxAt(px, py, gap, word.width, word.height, spot);
      const own = `${key}/${i}`;
      const free = !found && (uncut ? this.isWhole(box) : this.isInWindow(box)) && this.isFree(box, this.shown.has(own) ? 3 : -1);
      if (free) {
        found = true;
        this.take(box, hit);
      }
      this.fade(own, free, box, word, alpha);
    });
    return found;
  }
  /** For a name that must not be missing: over numbers, where the fewest are, but never over a word. */
  putOver(wanted: Wanted): void {
    const { key, text, style, at: [px, py], gap, alpha } = wanted;
    const word = this.writing.write(text, style);
    if (word === null || alpha < 0.02) return;
    AROUND.some((spot, i) => {
      const box = boxAt(px, py, gap, word.width, word.height, spot);
      const own = `${key}/over ${i}`;
      if (!this.isInWindow(box) || !this.places.isFree(box) || !this.numbers.isFree(box, 7)) return false;
      this.take(box, wanted.hit);
      this.fade(own, true, box, word, alpha);
      return true;
    });
  }
  /** Where the fewest others lie under it, though none may be free. */
  putAnyway(wanted: Omit<Wanted, "spots">, crossed: (box: Box) => number): void {
    const word = this.writing.write(wanted.text, wanted.style);
    if (word === null) {
      this.goesOn = true;
      return;
    }
    const [px, py] = wanted.at;
    const boxes = AROUND.map((spot) => boxAt(px, py, wanted.gap, word.width, word.height, spot));
    const costs = boxes.map((box, i) => crossed(box) + (this.isWhole(box) ? 0 : 5) + (this.isFree(box) ? 0 : 5) + i * 0.01);
    const best = costs.indexOf(Math.min(...costs));
    boxes.forEach((box, i) => {
      if (i === best) this.take(box, wanted.hit);
      this.fade(`${wanted.key}/${i}`, i === best, box, word, wanted.alpha);
    });
  }
  /** In the middle of a dot; it gives way to words over it. */
  number(count: number, px: number, py: number, alpha: number): void {
    if (alpha < 0.02) return;
    const text = count > 999 ? `${Math.round(count / 100) / 10}k` : String(count);
    if (!this.places.isFree({ x: px - 5, y: py - 5, width: 10, height: 10 })) return;
    const word = this.writing.write(text, { size: count > 99 ? 10 : 10.5, weight: 620, color: "number", bare: true });
    if (word === null) this.goesOn = true;
    else this.draw({ x: px - word.width / 2, y: py - word.height / 2, width: word.width, height: word.height }, word, alpha);
  }

  /** Whether neither a word nor a number lies there. */
  isFree(box: Box, slack = 0): boolean {
    return this.places.isFree(box, slack) && this.numbers.isFree(box, slack);
  }

  finish(unknown: number[]): Words {
    for (const key of this.shown.keys()) if (!this.seen.has(key)) this.shown.delete(key);
    return { rows: Float32Array.from(this.rows), words: this.words, unknown, goesOn: this.goesOn };
  }

  private take(box: Box, hit: Word["hit"]): void {
    const inner = { x: box.x + 3, y: box.y + 2, width: box.width - 6, height: box.height - 4 };
    this.places.take(inner);
    this.words.push({ ...inner, hit });
  }
  private isInWindow({ x, y, width, height }: Box): boolean {
    const { camera } = this.moment;
    return x < camera.width && y < camera.height && x + width > 0 && y + height > 0;
  }
  private isWhole({ x, y, width, height }: Box): boolean {
    const { camera } = this.moment;
    return x > 0 && y > 0 && x + width < camera.width && y + height < camera.height;
  }
  private fade(key: string, free: boolean, box: Box, word: Written, alpha: number): void {
    const before = this.shown.get(key) ?? 0;
    const to = free ? 1 : 0;
    if (before === 0 && !free) return;
    let now = this.writing.still ? to : before + (to - before) * FADE;
    if (Math.abs(to - now) > 0.02) this.goesOn = true;
    else now = to;
    if (now === 0) return;
    this.shown.set(key, now);
    this.seen.add(key);
    this.draw(box, word, now * alpha);
  }
  /** On whole pixels of the screen, so that it is sharp. */
  private draw({ x, y }: Box, { width, height, u, v, du, dv }: Written, alpha: number): void {
    const { density } = this.writing;
    this.rows.push(Math.round(x * density) / density, Math.round(y * density) / density, width, height, u, v, du, dv, alpha);
  }
}

/** What is chosen, always: beside its neighbors, not over them. */
function addChosen(sheet: Sheet, { chosen, camera, dim, seen }: Moment, things: readonly Placed[]): void {
  if (chosen === null || chosen.lit.isArea || chosen.lines.length === 0 || dim < 0.02) return;
  const { lit, neighbors } = chosen;
  const near = neighbors.size > CROWD ? [] : things.filter(({ node }) => neighbors.has(node)).map(({ x, y }) => camera.toWindow(x, y));
  const crossed = (box: Box): number => near.filter(([x, y]) => x > box.x - 5 && x < box.x + box.width + 5 && y > box.y - 5 && y < box.y + box.height + 5).length;
  sheet.putAnyway(
    {
      key: `chosen ${lit.id}`,
      text: lit.name,
      style: { size: 13, weight: 600, color: "strong", wrap: lit.kind === null ? 230 : 400, lines: 4 },
      at: camera.toWindow(lit.x, lit.y),
      gap: 17,
      alpha: dim * seen,
      hit: { is: "node", node: lit.node, id: lit.id, name: lit.name, x: lit.x, y: lit.y },
    },
    crossed,
  );
}

/** The largest first; one that finds no room is tried again in small letters. */
function addAreaNames(sheet: Sheet, moment: Moment): void {
  const { scene, camera, open, seen } = moment;
  const { areas } = scene.map;
  const order = [...areas.keys()].sort((a, b) => (areas[b]?.standing ?? 0) - (areas[a]?.standing ?? 0));
  for (const i of order) {
    const area = areas[i];
    if (area === undefined || !camera.sees(area, area.r)) continue;
    const opened = open[i] ?? 0;
    const at = areaPlace(moment, i);
    const isGeneral = area.node === null;
    const large = Math.min(1, Math.sqrt(area.standing / scene.most));
    const size = Math.round(Math.min(mix(11.5, 21, large) * (camera.width < 700 ? 0.82 : 1) + 2 * rise(0, 1.5, camera.depth), 23));
    const wanted = {
      text: area.name,
      at: camera.toWindow(at.x, at.y),
      gap: isGeneral ? 0 : starRadius(area.standing, scene.most, opened) + 5,
      alpha: lightOf(moment, area.node, 0.42) * seen * (isGeneral ? 1 - opened * 0.6 : 1),
      hit: { is: "area", area: i } as const,
      whole: !isGeneral,
    };
    const style: Style = { size, weight: isGeneral ? 500 : 640, color: isGeneral && calmOf(area) === 1 ? "soft" : "strong" };
    const withCount = area.r * camera.scale > 44 ? { ...style, under: area.standing.toLocaleString("en-US") } : style;
    const spots = isGeneral ? [{ side: 0, level: 0 }] : AROUND;
    if (sheet.put({ ...wanted, key: `area ${area.id ?? ""}`, style: withCount, spots })) continue;
    sheet.put({ ...wanted, key: `area ${area.id ?? ""} small`, style: { ...style, size: Math.min(size, 11) }, spots: isGeneral ? spots : AROUND_WIDELY });
  }
}

/** The numbers in merged dots. Names that come after leave them free. */
function addNumbers(sheet: Sheet, moment: Moment, { now, to }: { now: number; to: number }): void {
  const { scene, camera, open, chosen, dim, seen } = moment;
  if (opennessOfAll(camera) < 0.05) return;
  const { rows, count } = scene.dots;
  const isOwn = now > 0.5;
  const told = new Set<string>();
  const taken: Box[] = [];
  for (let i = 0; i < count && taken.length < MOST_NUMBERS; i++) {
    const of = (key: number): number => rows[i * DOT_WIDTH + key] ?? 0;
    const pieces = isOwn ? of(DOT.count) : of(DOT.intoCount);
    const opened = open[of(DOT.area)] ?? 0;
    if (pieces <= 1 || opened <= 0.35) continue;
    const [px, py] = dotInWindow(scene.dots, i, now, camera);
    if (px < -20 || py < -20 || px > camera.width + 20 || py > camera.height + 20) continue;
    if (!isOwn) {
      const key = `${of(DOT.intoX)} ${of(DOT.intoY)}`;
      if (told.has(key)) continue;
      told.add(key);
    }
    const isLit = chosen?.lit.isArea === true && chosen.lit.area === of(DOT.area);
    const light = isLit || chosen === null ? 1 : mix(1, 0.12, dim);
    sheet.number(pieces, px, py, ((opened - 0.35) / 0.65) * (isOwn ? rise(0.55, 1, now) : rise(0.45, 0, now)) * light * seen);
    if (isOwn === (to === 1)) {
      const half = radiusOf(pieces) * 0.7;
      taken.push({ x: px - half, y: py - half, width: half * 2, height: half * 2 });
    }
  }
  for (const box of taken) sheet.numbers.take(box);
}

/** Topics, neighbors and sessions: neighbors of what is chosen first, sessions last, then by how many pieces they have. */
function addNames(sheet: Sheet, moment: Moment, things: readonly Placed[]): void {
  const { scene, camera, chosen, dim, seen } = moment;
  const isNeighbor = ({ node }: Placed): boolean => chosen?.neighbors.has(node) ?? false;
  const order = things
    .filter(({ area, name, node }) => area === null && name !== "" && node !== chosen?.lit.node)
    .sort((a, b) => Number(isNeighbor(b)) - Number(isNeighbor(a)) || Number(isHollow(a.kind)) - Number(isHollow(b.kind)) || b.count - a.count);
  let neighbors = 0;
  const named = new Set<number>();
  for (const thing of order) {
    const { node, name, kind, x, y, count, radius } = thing;
    const near = isNeighbor(thing);
    if (named.has(node)) continue;
    if (kind === null && (camera.scale <= NEIGHBOR_TEXTS_SCALE || neighbors++ >= MOST_NEIGHBORS)) continue;
    if (isHollow(kind) && !near && camera.scale < SESSION_NAMES_SCALE) continue;
    named.add(node);
    const style: Style =
      kind === null
        ? { size: 11.5, weight: 450, color: "strong", wrap: 170 }
        : isHollow(kind)
          ? { size: 11, weight: 450, color: "faint", wrap: 150, lines: 2 }
          : { size: count > 60 ? 13 : 12, weight: 560, color: near || node === scene.map.user?.node ? "strong" : "soft" };
    const wanted = { key: `thing ${node}`, text: name, style, at: camera.toWindow(x, y), gap: radius + 4, alpha: lightOf(moment, node, 0.42) * seen * (kind === null ? dim : 1), spots: AROUND, hit: hitOf(thing) };
    if (!sheet.put(wanted) && kind !== null && count >= LARGE_TOPIC) sheet.putOver(wanted);
  }
}
const TEXT_SPOTS: readonly Spot[] = [UNDER, { side: 0, level: -1 }];

/** Close up the pieces' own words, the newest first. Answers those that are not known yet. */
function addTexts(sheet: Sheet, moment: Moment): number[] {
  const { scene, camera, chosen, seen } = moment;
  const shown = textsAt(camera);
  if (shown === 0) return [];
  const { rows, count } = scene.dots;
  const unknown: number[] = [];
  const pieces: { node: number; x: number; y: number; at: [number, number]; fresh: number }[] = [];
  for (let i = 0; i < count; i++) {
    const of = (key: number): number => rows[i * DOT_WIDTH + key] ?? 0;
    const node = of(DOT.piece);
    if (of(DOT.count) !== 1 || node === chosen?.lit.node || chosen?.neighbors.has(node) === true) continue;
    const at = camera.toWindow(of(DOT.x), of(DOT.y));
    if (at[0] < -90 || at[1] < -60 || at[0] > camera.width + 90 || at[1] > camera.height + 20) continue;
    pieces.push({ node, x: of(DOT.x), y: of(DOT.y), at, fresh: of(DOT.fresh) });
  }
  pieces.sort((a, b) => b.fresh - a.fresh || b.node - a.node);
  for (const { node, x, y, at } of pieces) {
    const text = scene.texts.get(node);
    if (text === undefined && unknown.length < MOST_NAMES) unknown.push(node);
    if (text == null) continue;
    sheet.put({ key: `piece ${node}`, text: text.name, style: { size: 11.5, weight: 430, color: "soft", wrap: 158 }, at, gap: 10, alpha: shown * lightOf(moment, node, 0.42) * seen, spots: TEXT_SPOTS, hit: { is: "node", node, ...text, x, y } });
  }
  return unknown;
}
