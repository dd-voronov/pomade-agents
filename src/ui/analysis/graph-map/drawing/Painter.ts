// Paints one picture of the map with WebGL2: the cloud under the dots, lines, dots, things with a shape, and words; at night what is bright spills
// over. It holds what lies on the graphics card and nothing else, so that after the context was lost another one is made and filled anew.

import { mix, rise } from "./curve.ts";
import { DOT_ATTRIBUTES } from "./dots.ts";
import { Batch, freeTarget, made, program, shape, target, type Program, type Source, type Target } from "./gl.ts";
import { closenessOf, linksAt, opennessOfAll } from "./levels.ts";
import { CROWD, LINE_ATTRIBUTES } from "./lines.ts";
import type { Color } from "../../parts/map-looks.ts";
import { MARK_ATTRIBUTES } from "./marks.ts";
import type { Moment } from "./scene.ts";
import { dots, spokes } from "./shaders/dots.ts";
import { finish, larger, smaller } from "./shaders/glow.ts";
import { arrows, curves } from "./shaders/lines.ts";
import { marks, words } from "./shaders/marks.ts";
import { ink, night, splat } from "./shaders/sky.ts";
import { WORD_ATTRIBUTES } from "./words.ts";
import { Writer } from "./writer.ts";

const PROGRAMS = { splat, night, ink, dots, spokes, curves, arrows, marks, words, smaller, larger, finish } satisfies Record<string, Source>;
type ProgramName = keyof typeof PROGRAMS;
/** Every kind of line has its rows on the card for as long as they stay the same. */
export type LineSet = "ties" | "tiesBefore" | "near" | "first" | "second" | "hovered" | "picked";
/** The dots of this map, and while it takes the place of another those of that one. */
export type DotSet = "here" | "before";

const QUAD = [-1, -1, 1, -1, -1, 1, 1, 1];
const CURVE_STEPS = 20;
const CURVE = Array.from({ length: CURVE_STEPS + 1 }, (_, i) => (i / CURVE_STEPS) * 2 - 1).flatMap((x) => [x, -1, x, 1]);
/** The cloud is soft: a quarter of the size does. */
const CLOUD_PART = 4;
const GLOW_STEPS = 5;

/** How a set of dots is seen in this picture. */
export interface DotsSeen {
  set: DotSet;
  /** 0 all in the ones they go into, 1 each at its own place. */
  apart: number;
  /** 0 on this map, 1 where they stand on the next. */
  glide: number;
  seen: number;
  mean: number;
  colors: readonly Color[];
  open: readonly number[];
  /** By area, `calmOf`. */
  calm: readonly number[];
  /** The area that stays lit, or -1. */
  lit: number;
  /** *General*, or -1: nothing stands in its middle. */
  general: number;
}
export interface Picture {
  moment: Moment;
  dots: readonly DotsSeen[];
  /** How strongly the strands between areas are seen, of this map and of the one before. */
  ties: { now: number; before: number };
  marks: Float32Array;
  words: Float32Array;
  /** Pixels of the canvas for one of the page. */
  density: number;
  /** For the light that runs along links, in seconds; `null`: nothing moves. */
  time: number | null;
}

export class Painter {
  readonly writer: Writer;
  private readonly gl: WebGL2RenderingContext;
  private readonly programs: Record<ProgramName, Program>;
  private readonly whole: Batch;
  private readonly dotSets: Record<DotSet, Batch>;
  private readonly areaTables: Record<DotSet, WebGLTexture>;
  private readonly lines: Record<LineSet, Batch>;
  private readonly marks: Batch;
  private readonly words: Batch;
  private cloud: Target | null = null;
  private scene: Target | null = null;
  private glow: Target[] = [];
  private picture: Picture | null = null;

  constructor(gl: WebGL2RenderingContext, look: Moment["look"], density: number) {
    this.gl = gl;
    // Light brighter than white can be drawn into and read smoothly.
    for (const name of ["EXT_color_buffer_float", "EXT_color_buffer_half_float", "OES_texture_float_linear"]) gl.getExtension(name);
    this.programs = Object.fromEntries(Object.entries(PROGRAMS).map(([name, source]) => [name, program(gl, source)])) as Record<ProgramName, Program>;
    const quad = shape(gl, QUAD);
    const curve = shape(gl, CURVE);
    const line = (): Batch => new Batch(gl, curve, LINE_ATTRIBUTES);
    this.whole = new Batch(gl, quad, [1]);
    this.whole.fill(new Float32Array([0]));
    this.dotSets = { here: new Batch(gl, quad, DOT_ATTRIBUTES), before: new Batch(gl, quad, DOT_ATTRIBUTES) };
    this.areaTables = { here: made(gl.createTexture()), before: made(gl.createTexture()) };
    this.lines = { ties: line(), tiesBefore: line(), near: line(), first: line(), second: line(), hovered: line(), picked: line() };
    this.marks = new Batch(gl, quad, MARK_ATTRIBUTES);
    this.words = new Batch(gl, quad, WORD_ATTRIBUTES);
    this.writer = new Writer(gl, look, density);
  }

  fillDots(set: DotSet, rows: Float32Array): void {
    this.dotSets[set].fill(rows);
  }
  fillLines(set: LineSet, rows: Float32Array): void {
    this.lines[set].fill(rows);
  }
  /** Gives the memory of the graphics card back; the canvas draws no more. */
  free(): void {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  paint(picture: Picture): void {
    const { gl } = this;
    const { width, height } = gl.canvas;
    const isNight = picture.moment.look === "night";
    this.picture = picture;
    this.marks.fill(picture.marks);
    this.words.fill(picture.words);
    for (const seen of picture.dots) this.fillAreas(seen);

    gl.enable(gl.BLEND);
    this.paintCloud(isNight);
    if (isNight) this.scene = target(gl, width, height, this.scene);
    this.drawInto(isNight ? this.scene : null);
    this.paintGround();
    gl.enable(gl.BLEND);
    this.paintLinesUnderDots(isNight);
    this.paintDots();
    this.paintChosenLines(isNight);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.set("marks");
    this.marks.draw();
    if (isNight) this.spillLight(width, height);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.bind(this.set("words"), "uWritten", this.writer.texture, 0);
    this.words.draw();
    gl.bindVertexArray(null);
    this.picture = null;
  }

  private get now(): Picture {
    if (this.picture === null) throw new Error("Nothing is painted now.");
    return this.picture;
  }

  /** Two rows, one pixel an area: its color; how far it is open, whether it stays lit, how calm it is, and whether something stands in its middle. */
  private fillAreas({ set, colors, open, calm, lit, general }: DotsSeen): void {
    const { gl } = this;
    const wide = Math.max(1, colors.length);
    const table = new Float32Array(wide * 8);
    colors.forEach((color, i) => {
      table.set(color, i * 4);
      table.set([open[i] ?? 0, i === lit ? 1 : 0, calm[i] ?? 1, i === general ? 0 : 1], (wide + i) * 4);
    });
    gl.bindTexture(gl.TEXTURE_2D, this.areaTables[set]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, wide, 2, 0, gl.RGBA, gl.FLOAT, table);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  }

  private drawInto(into: Target | null): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, into?.frame ?? null);
    gl.viewport(0, 0, into?.width ?? gl.canvas.width, into?.height ?? gl.canvas.height);
  }
  private bind(to: Program, name: string, texture: WebGLTexture, unit: number): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(to.uniform(name), unit);
  }
  /** Uses a program, with what all of them may ask for. */
  private set(name: ProgramName, numbers: Record<string, number> = {}): Program {
    const { gl } = this;
    const { moment, time } = this.now;
    const { camera, look, dim } = moment;
    const one = this.programs[name];
    one.use();
    gl.uniform2f(one.uniform("uCenter"), camera.x, camera.y);
    gl.uniform2f(one.uniform("uWindow"), camera.width, camera.height);
    const all = { uScale: camera.scale, uPaper: look === "ink" ? 1 : 0, uDim: dim, uOpenAll: opennessOfAll(camera), uClose: closenessOf(camera), uTime: time ?? 0, ...numbers };
    for (const [key, value] of Object.entries(all)) gl.uniform1f(one.uniform(key), value);
    if (one.uniform("uAreas") !== null) this.bind(one, "uAreas", this.areaTables.here, 0);
    return one;
  }
  private drawDots(name: ProgramName, numbers: Record<string, number>): void {
    for (const { set, apart, glide, seen, mean } of this.now.dots) {
      if (seen < 0.004) continue;
      const one = this.set(name, { ...numbers, uApart: rise(0, 1, apart), uGlide: glide, uSeen: seen, uMean: mean });
      this.bind(one, "uAreas", this.areaTables[set], 0);
      this.dotSets[set].draw();
    }
  }
  /** In a small window the same light falls on less room: there is less of it. */
  private get air(): number {
    const { scene, camera } = this.now.moment;
    const { x0, x1 } = scene.map.bounds;
    return Math.min(1, ((x1 - x0) * camera.scale) / 1000) ** 1.8;
  }

  private paintCloud(isNight: boolean): void {
    const { gl } = this;
    const { camera } = this.now.moment;
    this.cloud = target(gl, Math.max(1, Math.round(camera.width / CLOUD_PART)), Math.max(1, Math.round(camera.height / CLOUD_PART)), this.cloud);
    this.drawInto(this.cloud);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendFunc(gl.ONE, gl.ONE);
    const soft = (isNight ? 12 : 10) * Math.min(9, 2 ** (Math.max(0, camera.depth) * 0.45)) * Math.max(0.8, Math.min(1.5, camera.width / 1300));
    this.drawDots("splat", { uSoft: soft, uGain: isNight ? this.air : 1 });
  }
  private paintGround(): void {
    const { gl, cloud } = this;
    if (cloud === null) return;
    gl.disable(gl.BLEND);
    const ground = this.set(this.now.moment.look);
    this.bind(ground, "uCloud", cloud.texture, 0);
    gl.uniform2f(ground.uniform("uTexel"), 1 / cloud.width, 1 / cloud.height);
    this.whole.draw();
  }

  /** `pulse`: how strongly a light runs along; `heads`: with arrows. */
  private paintLines(set: LineSet, alpha: number, { pulse = 0, heads = false } = {}): void {
    const batch = this.lines[set];
    if (batch.count === 0 || alpha < 0.004) return;
    const { time, moment } = this.now;
    const numbers = { uAlpha: alpha, uPulse: time === null ? 0 : pulse, uStub: 70 + closenessOf(moment.camera) * 50 };
    this.set("curves", numbers);
    batch.draw();
    if (!heads) return;
    this.set("arrows", numbers);
    batch.draw(4);
  }
  private paintLinesUnderDots(isNight: boolean): void {
    const { gl } = this;
    const { moment, ties } = this.now;
    const { camera, dim } = moment;
    // Light on light never gets whiter than white; ink on ink gets darker.
    if (isNight) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
    else gl.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA);
    const strands = (1 - rise(0.6, 2.4, camera.depth)) * mix(1, 0.14, dim) * this.air;
    this.paintLines("ties", strands * ties.now);
    this.paintLines("tiesBefore", strands * ties.before);
    const near = linksAt(camera);
    if (near < 1) this.drawDots("spokes", { uSpoke: (isNight ? 0.2 : 0.3) * (1 - near) });
    this.paintLines("near", near * moment.seen, { heads: camera.scale > 44 });
  }
  private paintDots(): void {
    const { gl } = this;
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.drawDots("dots", { uDotGain: (0.72 + 0.28 * opennessOfAll(this.now.moment.camera)) * mix(0.5, 1, this.air) });
  }
  private paintChosenLines(isNight: boolean): void {
    const { gl } = this;
    const { chosen, dim, camera } = this.now.moment;
    if (chosen !== null) {
      const isCrowd = chosen.lines.length > CROWD;
      if (isNight && isCrowd) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
      this.paintLines("second", dim * 0.55);
      this.paintLines("first", dim, { pulse: isCrowd ? 0 : 1, heads: camera.scale > 24 });
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    this.paintLines("hovered", 1, { heads: true });
    this.paintLines("picked", 1, { pulse: 1, heads: true });
  }

  private spillLight(width: number, height: number): void {
    const { gl, scene } = this;
    if (scene === null) return;
    gl.disable(gl.BLEND);
    const steps: Target[] = [];
    let from = scene;
    for (let i = 0; i < GLOW_STEPS; i++) {
      const to = target(gl, Math.max(2, width >> (i + 1)), Math.max(2, height >> (i + 1)), this.glow[i] ?? null);
      this.resample("smaller", from, to, 1, { uFirst: i === 0 ? 1 : 0 });
      steps.push(to);
      from = to;
    }
    this.glow = steps;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (const to of steps.slice(0, -1).reverse()) {
      this.resample("larger", from, to, 0.5);
      from = to;
    }
    gl.disable(gl.BLEND);
    this.drawInto(null);
    const last = this.set("finish", { uSpill: 0.42 * mix(0.3, 1, this.air) });
    this.bind(last, "uScene", scene.texture, 0);
    this.bind(last, "uGlow", from.texture, 1);
    this.whole.draw();
  }
  private resample(name: "smaller" | "larger", from: Target, to: Target, texel: number, numbers: Record<string, number> = {}): void {
    this.drawInto(to);
    const one = this.set(name, numbers);
    this.bind(one, "uFrom", from.texture, 0);
    this.gl.uniform2f(one.uniform("uTexel"), texel / from.width, texel / from.height);
    this.whole.draw();
  }

  /** For a canvas that is hidden for long: the large pictures go, and come back with the next one. */
  rest(): void {
    for (const one of [this.cloud, this.scene, ...this.glow]) if (one !== null) freeTarget(this.gl, one);
    this.cloud = null;
    this.scene = null;
    this.glow = [];
  }
}
