// The map on its canvas: what is looked at and from where, what moves, and when it is drawn. While nothing moves nothing is drawn.
//
// `show` takes a map. When it takes the place of another one, the dots glide from where they were to where they are, names fade and come back, and
// areas that are none any more shrink away.

import type { GraphMap } from "../../../../shared/graph-map.ts";
import { Camera, type Point, type View } from "./camera.ts";
import { between, eased, rise } from "./curve.ts";
import { dotsForCard, type Dots } from "./dots.ts";
import { contextOf } from "./gl.ts";
import { hitAt, isSameHit, lineOf, type Hit } from "./hit.ts";
import { ZOOM_STEP, listen } from "./input.ts";
import { calmOfAll, finenessOf, isApart, opennessOf } from "./levels.ts";
import { firstRows, lineRows, linkRows, secondRows, tieRows, type Line, type Palette } from "./lines.ts";
import { Loader } from "./Loader.ts";
import { PLAIN_MARK, type Color, type Look } from "../../parts/map-looks.ts";
import { marksOf, type Placed } from "./marks.ts";
import { Painter, type DotsSeen, type LineSet, type Picture } from "./Painter.ts";
import type { Box } from "./placing.ts";
import { chosenOf, colorsOf, sceneOf, type Answers, type Chosen, type Glide, type Lit, type Moment, type Scene } from "./scene.ts";
import { spotOf, viewOf, type Spot } from "./spot.ts";
import { WORD_ATTRIBUTES, Wording, type Words } from "./words.ts";

export interface MapEvents {
  /** The pointer is on something; `at` in the window of the map. */
  onHover: (hit: Hit | null, at: Point) => void;
  onClick: (hit: Hit | null) => void;
  /** The area the map stands in when it is seen from near; `null`: none, or it is seen from afar. */
  onPlace: (name: string | null) => void;
  /** Links of single pieces are seen. */
  onLinks: (seen: boolean) => void;
  /** The first picture of a map. */
  onShown: (map: GraphMap) => void;
  /** A part of the map could not be had: ask for the map again. */
  onProblem: (err: unknown) => void;
}

/** How long the dots glide, and how a map is dimmed and comes into view. */
const GLIDE_MS = 800;
const LEVELS_A_SECOND = 5;
/** Lights run along the links of what was chosen for so long. */
const PULSE_MS = 9000;
/** The parts of a new map may take so long until the old one gives way to what there is. */
const PARTS_MS = 1500;
const MOST_DENSITY = 2;
/** A longer pause between two pictures is none in which something moved. */
const LONGEST_STEP = 50;

interface Leaving {
  dots: Dots;
  mean: number;
  colors: readonly Color[];
  open: readonly number[];
  calm: readonly number[];
  apart: number;
  words: Float32Array;
}
interface Change {
  begun: number;
  glide: Omit<Glide, "t">;
  leaving: Leaving;
}
/** A map that waits for its first dots. */
interface Coming {
  scene: Scene;
  loader: Loader;
  camera: Camera;
  since: number;
  places: Float32Array | null | "none";
}

/** The canvas leads to the map on it, for tests and for measuring: it cannot be read off its pixels. */
export interface MapCanvas extends HTMLCanvasElement {
  mapView?: MapView;
}

export class MapView {
  readonly canvas: MapCanvas;
  readonly camera = new Camera();
  private readonly events: MapEvents;
  private readonly gl: WebGL2RenderingContext;
  private readonly ending = new AbortController();
  private readonly still = matchMedia("(prefers-reduced-motion: reduce)");
  private painter: Painter | null = null;
  private look: Look;
  private density = 1;

  private scene: Scene | null = null;
  private loader: Loader | null = null;
  private coming: Coming | null = null;
  private change: Change | null = null;
  private chosen: Chosen | null = null;
  private picked: Line | null = null;
  private hovered: Hit | null = null;
  private things: readonly Placed[] = [];
  private words: Words = { rows: new Float32Array(0), words: [], unknown: [], goesOn: false };
  private wording = new Wording();
  private blocked: readonly Box[] = [];

  private apart = 1;
  private dim = 0;
  private seen = 0;
  private place: string | null = null;
  private linksSeen = false;
  private frame = 0;
  private last = 0;
  private until = 0;
  /** Pictures drawn so far. */
  private pictures = 0;

  /** `null`: this browser cannot draw the map. */
  static on(host: HTMLElement, look: Look, events: MapEvents): MapView | null {
    const canvas = document.createElement("canvas");
    const gl = contextOf(canvas);
    return gl === null ? null : new MapView(host, canvas, gl, look, events);
  }

  private constructor(host: HTMLElement, canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, look: Look, events: MapEvents) {
    this.canvas = canvas;
    this.gl = gl;
    this.look = look;
    this.events = events;
    this.camera.still = this.still.matches;
    this.canvas.mapView = this;
    host.prepend(canvas);
    const { signal } = this.ending;
    canvas.addEventListener("webglcontextlost", (event) => this.lose(event), { signal });
    canvas.addEventListener("webglcontextrestored", () => this.prepare(), { signal });
    this.still.addEventListener("change", () => (this.camera.still = this.still.matches), { signal });
    listen(canvas, this.meaning(), signal);
    const watch = new ResizeObserver(() => this.resize());
    watch.observe(canvas);
    signal.addEventListener("abort", () => watch.disconnect());
    this.prepare();
    this.resize();
  }

  /** Takes the map off the page and gives its memory back. */
  end(): void {
    this.ending.abort();
    cancelAnimationFrame(this.frame);
    this.loader?.end();
    this.coming?.loader.end();
    this.painter?.free();
    this.canvas.remove();
  }

  // ── What the page asks for ──

  /** `from`: where it was looked at before; absent or `null`: all of it, or, when it takes the place of another map, where that is looked at. */
  show(map: GraphMap, answers: Answers, from: Spot | null = null): void {
    const before = this.scene;
    if (before !== null && before.map.map === map.map) return this.renew(before, map);
    const camera = this.cameraFor(map, from);
    const scene = sceneOf(map, answers);
    const loader = new Loader(scene, { onDots: () => this.arrive(), onNear: () => this.fillNear(scene), onNames: () => this.draw(300), onProblem: this.events.onProblem });
    this.coming?.loader.end();
    this.coming = { scene, loader, camera, since: performance.now(), places: null };
    this.askPlaces(this.coming);
    this.draw(0);
  }
  /** The very same map, with other settings: orphans are shown, or something was hidden that never was on it. */
  private renew(scene: Scene, map: GraphMap): void {
    scene.map = map;
    scene.ties = sceneOf(map, scene.answers).ties;
    this.fillAll();
    this.draw(100);
  }
  setLook(look: Look): void {
    if (look === this.look) return;
    this.look = look;
    this.fillAll();
    this.draw(200);
  }
  /** Lights a node and what is linked to it. */
  light(lit: Lit | null): void {
    this.picked = null;
    // What was lit fades out with its lines.
    if (lit !== null && this.scene !== null) {
      this.chosen = chosenOf(lit, this.scene.map.rels);
      this.fillChosen();
      this.draw(this.still.matches ? 100 : PULSE_MS);
    }
    this.lights = lit !== null ? 1 : 0;
    this.draw(400);
  }
  /** Lights a link or a strand. */
  pick(line: Line | null): void {
    this.picked = line;
    this.lights = line === null ? 0 : 0.6;
    this.chosen = null;
    if (line !== null) this.fill("picked", lineRows(line, this.palette));
    this.draw(line === null || this.still.matches ? 400 : PULSE_MS);
  }
  /** To how much the rest is dimmed. */
  private lights = 0;
  /** Boxes of the page over the map, where no word can be read, and how far a card covers it. */
  setCovered(blocked: readonly Box[], covered: { right: number; bottom: number }): void {
    this.blocked = blocked;
    this.camera.covered = covered;
    this.draw(200);
  }
  fly(to: View): void {
    this.camera.flyTo(to, performance.now());
    this.draw(100);
  }
  home(): void {
    this.camera.goHome(performance.now());
    this.draw(100);
  }
  zoom(direction: 1 | -1): void {
    this.camera.zoomBy(ZOOM_STEP ** direction);
    this.draw(100);
  }
  /** Close enough for the topics and dots of an area. */
  flyToArea(index: number): void {
    const area = this.scene?.map.areas[index];
    if (area !== undefined) this.fly({ x: area.x, y: area.y, scale: Math.max(this.camera.fit * 2 ** 1.7, (this.camera.room * 0.5) / area.r) });
  }
  /** Until it falls apart. */
  flyToMerged({ x, y, reach }: { x: number; y: number; reach: number }): void {
    const { scale, room } = this.camera;
    this.fly({ x, y, scale: between(scale * 2.2, scale * 7, (room * 0.3) / Math.max(reach, 0.3)) });
  }
  /** So that most of what is linked to it is seen too, as long as it is still seen closely. */
  flyToLit({ x, y, kind, first }: Lit): void {
    const far: number[] = [];
    for (let i = 0; i < first.length; i += 10) far.push(Math.hypot((first[i] ?? 0) - x, (first[i + 1] ?? 0) - y));
    far.sort((a, b) => a - b);
    const reach = far[Math.floor((far.length - 1) * 0.7)] ?? 1;
    this.fly({ x, y, scale: between(kind === null ? 30 : 26, 80, (this.camera.room * 0.4) / Math.max(reach, 0.5)) });
  }
  /** Where it is looked at; `null`: all of it is seen, or there is none yet. */
  get spot(): Spot | null {
    return this.scene === null || this.camera.isHome || this.camera.depth < 0.4 ? null : spotOf(this.camera, this.scene.map.areas);
  }
  /** Where a thing with a name, or what is chosen, stands in the window of the map; `null`: it is not seen. */
  whereIs(id: string): Point | null {
    const thing = this.things.find((one) => one.id === id) ?? (this.chosen?.lit.id === id ? this.chosen.lit : undefined);
    if (thing === undefined) return null;
    const [x, y] = this.camera.toWindow(thing.x, thing.y);
    return { x, y };
  }
  /** What is seen now, in numbers. */
  get state(): { pictures: number; map: string | null; look: Look; level: number; dots: number; words: number; depth: number; gliding: boolean; areas: number } {
    return {
      pictures: this.pictures,
      map: this.scene?.map.map ?? null,
      look: this.look,
      level: this.scene?.dots.level ?? -1,
      dots: this.scene?.dots.count ?? 0,
      words: this.words.rows.length / 9,
      depth: this.camera.depth,
      gliding: this.change !== null || this.coming !== null,
      areas: this.scene?.map.areas.length ?? 0,
    };
  }

  // ── The canvas and its context ──

  private lose(event: Event): void {
    // Without this it would not come back.
    event.preventDefault();
    this.painter = null;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }
  private prepare(): void {
    if (this.gl.isContextLost()) return;
    this.painter = new Painter(this.gl, this.look, this.density);
    this.fillAll();
    this.draw(200);
  }
  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (width === 0 || height === 0) {
      this.painter?.rest();
      return;
    }
    this.density = Math.min(MOST_DENSITY, devicePixelRatio || 1);
    this.camera.resize(width, height);
    this.coming?.camera.resize(width, height);
    this.canvas.width = Math.round(width * this.density);
    this.canvas.height = Math.round(height * this.density);
    // At once: a canvas of another size is empty until it is drawn.
    cancelAnimationFrame(this.frame);
    this.step(performance.now());
  }
  private get palette(): Palette {
    return { look: this.look, colors: this.scene === null ? [] : colorsOf(this.scene.map, this.look) };
  }

  // ── From one map to the next ──

  /** Looked at from where the one before was, when that is still there: whole when it was seen whole, else over the same area. */
  private cameraFor(map: GraphMap, from: Spot | null): Camera {
    const camera = new Camera();
    camera.resize(this.camera.width, this.camera.height);
    camera.covered = this.camera.covered;
    const { x0, y0, x1, y1 } = map.bounds;
    camera.setBounds({ left: x0, top: y0, right: x1, bottom: y1 }, true);
    const spot = this.scene === null ? from : this.spot;
    const view = spot === null ? null : viewOf(spot, map.areas);
    if (view !== null) camera.look(view);
    return camera;
  }
  /** Where the dots of the map that shows now stand on the one that comes. */
  private askPlaces(coming: Coming): void {
    const before = this.scene;
    if (before === null || before.dots.count === 0 || before.map.numbers !== coming.scene.map.numbers || this.still.matches) {
      coming.places = "none";
      return;
    }
    const { rows, count } = before.dots;
    const nodes = Array.from({ length: Math.min(count, 20_000) }, (_, i) => rows[i * 16 + 15] ?? 0);
    const use = (places: Coming["places"]): void => {
      coming.places = places;
      this.arrive();
    };
    coming.scene.answers.places(nodes).then(use, () => use("none"));
  }
  /** Dots or places came: the next map takes over once it has both, and the one before stands still. */
  private arrive(): void {
    const coming = this.coming;
    if (coming === null) return this.fillDots();
    const isLate = performance.now() - coming.since > PARTS_MS;
    if (this.change !== null || !coming.loader.hasDots || (coming.places === null && !isLate)) return;
    this.coming = null;
    const before = this.scene;
    const places = coming.places instanceof Float32Array ? coming.places : null;
    if (before !== null && this.still.matches) this.crossFade();
    this.change = before === null || this.still.matches || before.map.areas.length + coming.scene.map.areas.length === 0 ? null : this.changeFrom(before, coming.scene, places);
    this.loader?.end();
    this.loader = coming.loader;
    this.scene = coming.scene;
    this.takeCamera(coming.camera, before !== null);
    this.chosen = null;
    this.picked = null;
    this.hovered = null;
    this.lights = 0;
    this.dim = 0;
    if (before !== null) this.seen = 1;
    this.fillAll();
    this.wording = new Wording();
    this.draw(GLIDE_MS);
    this.events.onShown(coming.scene.map);
  }
  private takeCamera(next: Camera, softly: boolean): void {
    const to = { x: next.x, y: next.y, scale: next.scale };
    const { x0, y0, x1, y1 } = this.scene?.map.bounds ?? { x0: 0, y0: 0, x1: 1, y1: 1 };
    this.camera.setBounds({ left: x0, top: y0, right: x1, bottom: y1 }, false);
    if (softly && !this.still.matches) this.camera.glideTo(to, performance.now(), GLIDE_MS);
    else {
      this.camera.stop();
      this.camera.look(to);
    }
  }
  private changeFrom(before: Scene, next: Scene, places: Float32Array | null): Change {
    const at = new Map(before.map.areas.map((area) => [area.id, area]));
    const still = new Set(next.map.areas.map(({ id }) => id));
    const colors = colorsOf(before.map, this.look);
    const leaving: Leaving = {
      dots: before.dots,
      mean: before.dots.mean,
      colors,
      open: before.map.areas.map((area) => opennessOf(area, this.camera)),
      calm: calmOfAll(before.map),
      apart: this.apart,
      words: this.words.rows,
    };
    const nextColors = colorsOf(next.map, this.look);
    const colorAt = (x: number, y: number): Color | null => {
      let [least, best] = [1.6, -1];
      next.map.areas.forEach((area, i) => {
        const far = Math.hypot(area.x - x, area.y - y) / area.r;
        if (far < least) [least, best] = [far, i];
      });
      return nextColors[best] ?? null;
    };
    this.painter?.fillDots("before", dotsForCard(before.dots, { places: places ?? new Float32Array(0), colorAt }));
    this.painter?.fillLines("tiesBefore", tieRows(before.ties, before.map, { look: this.look, colors }, PLAIN_MARK[this.look]));
    return { begun: performance.now(), glide: { from: next.map.areas.map(({ id }) => at.get(id) ?? null), gone: before.map.areas.filter(({ id }) => !still.has(id)) }, leaving };
  }
  /** With reduced motion nothing glides: the picture that was there fades over the new one. */
  private crossFade(): void {
    const old = document.createElement("canvas");
    old.width = this.canvas.width;
    old.height = this.canvas.height;
    this.paint(performance.now());
    old.getContext("2d")?.drawImage(this.canvas, 0, 0);
    old.setAttribute("aria-hidden", "true");
    old.style.cssText = "position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none";
    this.canvas.after(old);
    old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: "forwards" }).finished.then(
      () => old.remove(),
      () => old.remove(),
    );
  }

  // ── What lies on the graphics card ──

  private fill(set: LineSet, rows: Float32Array): void {
    this.painter?.fillLines(set, rows);
  }
  private fillAll(): void {
    const { scene } = this;
    if (scene === null) return;
    this.painter?.fillDots("here", dotsForCard(scene.dots));
    this.fill("ties", tieRows(scene.ties, scene.map, this.palette, PLAIN_MARK[this.look]));
    this.fill("near", linkRows(scene.near?.lines ?? [], this.palette));
    this.fillChosen();
    for (const [set, line] of [["hovered", lineOf(this.hovered)], ["picked", this.picked]] as const) this.fill(set, line === null ? new Float32Array(0) : lineRows(line, this.palette));
  }
  private fillChosen(): void {
    const { chosen, scene } = this;
    this.fill("first", chosen === null ? new Float32Array(0) : firstRows(chosen.lines, this.palette));
    this.fill("second", chosen === null || scene === null ? new Float32Array(0) : secondRows(chosen.lit.second, scene.map.rels, this.palette));
  }
  private fillNear(of: Scene): void {
    if (of === this.scene) this.fill("near", linkRows(of.near?.lines ?? [], this.palette));
    this.draw(200);
  }
  /** Another level or other tiles. Between two levels the dots go on from where they stand. */
  private fillDots(): void {
    const { scene } = this;
    if (scene === null) return;
    this.painter?.fillDots("here", dotsForCard(scene.dots));
    const level = scene.dots.level;
    if (level === this.levelDrawn + 1) this.apart = 0;
    else if (level === this.levelDrawn - 1) this.apart = 1;
    else if (level !== this.levelDrawn) this.apart = this.apartTo;
    this.levelDrawn = level;
    this.draw(100);
  }
  private levelDrawn = -1;
  private get apartTo(): number {
    return this.scene === null || isApart(finenessOf(this.camera), this.scene.dots.level) ? 1 : 0;
  }

  // ── A picture ──

  /** One picture as soon as the screen takes it, and so many milliseconds more of them. */
  private draw(ms: number): void {
    this.until = Math.max(this.until, performance.now() + ms);
    if (this.frame === 0 && this.painter !== null && !this.ending.signal.aborted) this.frame = requestAnimationFrame((now) => this.step(now));
  }
  private step(now: number): void {
    this.frame = 0;
    const seconds = this.last === 0 ? 1 / 60 : Math.min(LONGEST_STEP, Math.max(0, now - this.last)) / 1000;
    this.last = now;
    const moves = [this.camera.step(now, seconds), this.stepLight(seconds), this.stepLevel(seconds), this.stepChange(now)].some(Boolean);
    this.load();
    this.paint(now);
    if (moves || this.words.goesOn || now < this.until) this.draw(0);
    else this.last = 0;
  }
  private stepLight(seconds: number): boolean {
    const towards = (value: number, to: number, speed: number): number => {
      const next = this.still.matches ? to : value + (to - value) * (1 - Math.exp(-seconds * speed));
      return Math.abs(to - next) < 0.004 ? to : next;
    };
    this.dim = towards(this.dim, this.lights, 9);
    if (this.dim === 0 && this.lights === 0) this.chosen = null;
    if (this.scene !== null) this.seen = towards(this.seen, 1, 5);
    return this.dim !== this.lights || (this.scene !== null && this.seen !== 1);
  }
  private stepLevel(seconds: number): boolean {
    const to = this.apartTo;
    if (this.apart === to) return false;
    const step = this.still.matches ? 1 : seconds * LEVELS_A_SECOND;
    this.apart = to > this.apart ? Math.min(to, this.apart + step) : Math.max(to, this.apart - step);
    return true;
  }
  private stepChange(now: number): boolean {
    if (this.change === null) return false;
    if (now - this.change.begun >= GLIDE_MS) {
      this.change = null;
      this.painter?.fillDots("before", new Float32Array(0));
      this.fill("tiesBefore", new Float32Array(0));
      if (this.coming !== null) this.arrive();
    }
    return true;
  }
  private load(): void {
    const { coming, scene, loader, camera } = this;
    if (coming !== null) {
      coming.loader.view(coming.camera, []);
      if (coming.places === null && performance.now() - coming.since > PARTS_MS) this.arrive();
      if (coming.places === null) this.draw(0);
    } else if (scene !== null) loader?.view(camera, this.openness(scene));
  }
  private openness(scene: Scene): number[] {
    return scene.map.areas.map((area) => opennessOf(area, this.camera));
  }

  private momentAt(scene: Scene, now: number): Moment {
    const { camera, look, chosen, dim, seen, change } = this;
    const t = change === null ? 1 : between(0, 1, (now - change.begun) / GLIDE_MS);
    return { scene, camera, look, colors: colorsOf(scene.map, look), open: this.openness(scene), chosen, dim, seen, glide: change === null ? null : { ...change.glide, t: eased(t) } };
  }
  private paint(now: number): void {
    const { scene, painter } = this;
    if (scene === null || painter === null || this.gl.isContextLost()) return;
    const moment = this.momentAt(scene, now);
    const passed = this.change === null ? 1 : between(0, 1, (now - this.change.begun) / GLIDE_MS);
    painter.writer.begin(this.look, this.density);
    const { rows, things } = marksOf(moment, this.hovered, this.picked);
    this.things = things;
    // Names wait until the areas are nearly there.
    const words = this.wordsOf(passed < 0.62 ? null : moment, passed);
    painter.paint({
      moment,
      dots: this.dotsSeen(scene, moment, passed),
      ties: { now: this.seen * rise(0.75, 1, passed), before: 1 - rise(0, 0.3, passed) },
      marks: rows,
      words,
      density: this.density,
      time: this.still.matches ? null : now / 1000,
    });
    this.pictures++;
    this.tell(scene);
  }
  private wordsOf(moment: Moment | null, passed: number): Float32Array {
    if (moment === null) {
      // Those of the map before fade where they stood.
      const left = 1 - rise(0, 0.2, passed);
      this.words = { rows: new Float32Array(0), words: [], unknown: [], goesOn: true };
      return this.change === null || left === 0 ? new Float32Array(0) : this.change.leaving.words.map((value, i) => (i % NUMBERS_A_WORD === NUMBERS_A_WORD - 1 ? value * left : value));
    }
    const { painter } = this;
    if (painter === null) return new Float32Array(0);
    this.words = this.wording.words(moment, { now: this.apart, to: this.apartTo }, this.things, {
      write: (text, style) => painter.writer.write(text, style),
      density: this.density,
      blocked: this.blocked,
      still: this.still.matches,
    });
    this.loader?.askTexts(this.words.unknown);
    return this.words.rows;
  }
  private dotsSeen(scene: Scene, { colors, open, chosen, seen }: Moment, passed: number): Picture["dots"] {
    const here: DotsSeen = { set: "here", apart: this.apart, glide: 0, seen: seen * (this.change === null ? 1 : rise(0.6, 0.95, passed)), mean: scene.dots.mean, colors, open, calm: calmOfAll(scene.map), lit: chosen?.lit.isArea === true ? chosen.lit.area : -1, general: scene.map.areas.findIndex(({ node }) => node === null) };
    if (this.change === null) return [here];
    const { leaving } = this.change;
    return [{ set: "before", apart: leaving.apart, glide: eased(passed), seen: 1 - rise(0.65, 1, passed), mean: leaving.mean, colors: leaving.colors, open: leaving.open, calm: leaving.calm, lit: -1, general: -1 }, here];
  }
  /** What the page shows beside the map. */
  private tell(scene: Scene): void {
    const { camera } = this;
    let place: string | null = null;
    if (camera.depth > 1.6) {
      let nearest = 1.15;
      for (const { name, x, y, r } of scene.map.areas) {
        const far = Math.hypot(x - (camera.x - camera.covered.right / 2 / camera.scale), y - camera.y) / r;
        if (far < nearest) [nearest, place] = [far, name];
      }
    }
    if (place !== this.place) this.events.onPlace((this.place = place));
    const links = camera.scale > 40;
    if (links !== this.linksSeen) this.events.onLinks((this.linksSeen = links));
  }

  // ── The pointer ──

  private meaning(): Parameters<typeof listen>[1] {
    const { camera } = this;
    const then = <T extends unknown[]>(act: (...given: T) => void) => (...given: T): void => {
      act(...given);
      this.draw(100);
    };
    return {
      onHover: (at) => this.hover(at),
      onClick: (at) => {
        const hit = this.hitAt(at);
        if (hit?.is === "merged") this.flyToMerged(hit);
        else this.events.onClick(hit);
      },
      onTouch: then(() => camera.stop()),
      onDrag: then((dx, dy) => camera.panBy(dx, dy)),
      onThrow: then((speed) => camera.slide(speed)),
      onZoom: then((factor, at, softly) => camera.zoomBy(factor, at ?? undefined, softly)),
      onHome: () => this.home(),
    };
  }
  hitAt({ x, y }: Point): Hit | null {
    return this.scene === null || this.change !== null ? null : hitAt(x, y, this.momentAt(this.scene, performance.now()), this.things, this.words.words);
  }
  private hover(at: Point | null): void {
    const hit = at === null ? null : this.hitAt(at);
    this.events.onHover(hit, at ?? { x: 0, y: 0 });
    if (isSameHit(hit, this.hovered)) return;
    this.hovered = hit;
    const line = lineOf(hit);
    this.fill("hovered", line === null ? new Float32Array(0) : lineRows(line, this.palette));
    this.draw(0);
  }
}
const NUMBERS_A_WORD = WORD_ATTRIBUTES.reduce((sum, width) => sum + width, 0);
