// Where the map is looked at from: its middle, its scale, and how it moves there. Nothing here knows the page or the drawing.

import { between, eased, mix } from "./curve.ts";

export interface Point {
  x: number;
  y: number;
}
export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface View extends Point {
  /** Pixels one unit of the map takes. */
  scale: number;
}

/** Closer there is nothing more to see. */
export const LARGEST_SCALE = 230;
/** A map of a few pieces is not blown up to the whole window. */
const MOST_FIT = 60;
/** Left free around the whole map, for the names at its edge and the controls at its bottom. */
const HOME_MARGIN = { x: 60, y: 100, down: 22 };
/** Out to a little less than the whole. */
const SMALLEST = 0.6;
/** Below this speed, in pixels a second, a slide ends. */
const SLIDE_END = 4;

interface Flight {
  begun: number;
  ms: number;
  /** `t` from 0 to 1. */
  at: (t: number) => View;
}

/** The way from one view to another as an arc: out, over, and in (van Wijk and Nuij, "Smooth and efficient zooming and panning"). `size`: the shorter side of the window. */
export function arc(from: View, to: View, size: number): { length: number; at: (t: number) => View } {
  const rho = 1.3;
  const [w0, w1] = [size / from.scale, size / to.scale];
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const d = Math.hypot(dx, dy);
  if (d < 1e-3 * w0) {
    const length = Math.log(w1 / w0) / rho;
    return { length: Math.abs(length), at: (t) => ({ x: from.x + t * dx, y: from.y + t * dy, scale: size / (w0 * Math.exp(rho * t * length)) }) };
  }
  const turn = (w: number, sign: number): number => {
    const b = (w1 * w1 - w0 * w0 + sign * rho ** 4 * d * d) / (2 * w * rho * rho * d);
    return Math.log(Math.sqrt(b * b + 1) - b);
  };
  const [r0, r1] = [turn(w0, 1), turn(w1, -1)];
  const length = (r1 - r0) / rho;
  return {
    length,
    at: (t) => {
      const s = rho * t * length + r0;
      const gone = (w0 / (rho * rho * d)) * (Math.cosh(r0) * Math.tanh(s) - Math.sinh(r0));
      return { x: from.x + gone * dx, y: from.y + gone * dy, scale: size / ((w0 * Math.cosh(r0)) / Math.cosh(s)) };
    },
  };
}

export class Camera implements View {
  x = 0;
  y = 0;
  scale = 1;
  /** Of the window, in pixels. */
  width = 1;
  height = 1;
  /** Where the whole map fits. */
  fit = 1;
  /** Pixels at the right and the bottom that a card covers. */
  covered = { right: 0, bottom: 0 };
  /** Goes where it is told at once, without a way there. */
  still = false;
  private bounds: Bounds = { left: 0, top: 0, right: 1, bottom: 1 };
  private flight: Flight | null = null;
  /** On the way to a scale, around a point of the window. */
  private zooming: { scale: number; at: Point } | null = null;
  /** Pixels a second. */
  private sliding: Point = { x: 0, y: 0 };

  /** How far in, in doublings from where the whole map fits. */
  get depth(): number {
    return Math.log2(this.scale / this.fit);
  }
  get isHome(): boolean {
    return Math.abs(this.depth) < 1e-6;
  }
  /** The shorter side of what no card covers. */
  get room(): number {
    return Math.min(this.width - this.covered.right, this.height - this.covered.bottom);
  }

  /** The window has another size: a map that was shown whole still is. */
  resize(width: number, height: number): void {
    const wasHome = this.isHome || this.width === 1;
    this.width = width;
    this.height = height;
    this.refit(wasHome);
  }
  /** The map takes another place. `home`: show all of it now. */
  setBounds(bounds: Bounds, home: boolean): void {
    this.bounds = bounds;
    this.refit(home);
  }
  private refit(home: boolean): void {
    const { left, top, right, bottom } = this.bounds;
    // In a window smaller than its margins there is still a map.
    this.fit = Math.max(1e-3, Math.min(MOST_FIT, Math.max(40, this.width - HOME_MARGIN.x) / (right - left), Math.max(40, this.height - HOME_MARGIN.y) / (bottom - top)));
    if (home) this.goHome(null);
  }

  toWindow(x: number, y: number): [number, number] {
    return [(x - this.x) * this.scale + this.width / 2, (y - this.y) * this.scale + this.height / 2];
  }
  toMap(px: number, py: number): Point {
    return { x: (px - this.width / 2) / this.scale + this.x, y: (py - this.height / 2) / this.scale + this.y };
  }
  sees({ x, y }: Point, radius: number): boolean {
    const [px, py] = this.toWindow(x, y);
    const r = radius * this.scale;
    return px + r > 0 && py + r > 0 && px - r < this.width && py - r < this.height;
  }

  /** `now`: when the flight begins; `null`: be there at once. */
  goHome(now: number | null): void {
    const { left, top, right, bottom } = this.bounds;
    this.flyTo({ x: (left + right) / 2, y: (top + bottom) / 2 + HOME_MARGIN.down / this.fit, scale: this.fit }, now);
  }
  /** The place comes to the middle of what no card covers. */
  flyTo(place: View, now: number | null): void {
    const scale = this.allowed(place.scale);
    const to = { x: place.x + this.covered.right / 2 / scale, y: place.y + this.covered.bottom / 2 / scale, scale };
    this.stop();
    if (now === null || this.still) {
      this.look(to);
      return;
    }
    const { length, at } = arc({ x: this.x, y: this.y, scale: this.scale }, to, Math.min(this.width, this.height));
    this.flight = { begun: now, ms: Math.min(2200, 420 + length * 330), at };
  }
  /** Straight there, in step with a map that changes: without a card's part of the window. */
  glideTo(to: View, now: number, ms: number): void {
    const from = { x: this.x, y: this.y, scale: this.scale };
    this.stop();
    this.flight = { begun: now, ms, at: (t) => ({ x: mix(from.x, to.x, t), y: mix(from.y, to.y, t), scale: from.scale * (to.scale / from.scale) ** t }) };
  }
  /** Around a point of the window, which stays where it is. `softly`: over a few pictures. */
  zoomBy(factor: number, at: Point = { x: this.width / 2, y: this.height / 2 }, softly = true): void {
    this.flight = null;
    const scale = this.allowed((this.zooming?.scale ?? this.scale) * factor);
    if (softly && !this.still) this.zooming = { scale, at };
    else this.zoomTo(scale, at);
  }
  panBy(dx: number, dy: number): void {
    this.flight = null;
    this.x -= dx / this.scale;
    this.y -= dy / this.scale;
  }
  /** Moves on by itself and comes to rest: after a drag that was let go in motion. */
  slide(speed: Point): void {
    if (!this.still) this.sliding = speed;
  }
  stop(): void {
    this.flight = null;
    this.zooming = null;
    this.sliding = { x: 0, y: 0 };
  }
  /** Without a card or a margin: as it was looked at before. */
  look({ x, y, scale }: View): void {
    this.x = x;
    this.y = y;
    this.scale = this.allowed(scale);
  }

  /** Moves on; `seconds` since the picture before. Whether it goes on. */
  step(now: number, seconds: number): boolean {
    if (this.flight !== null) {
      const { begun, ms, at } = this.flight;
      const t = between(0, 1, (now - begun) / ms);
      const { x, y, scale } = at(eased(t));
      this.x = x;
      this.y = y;
      this.scale = scale;
      if (t >= 1) this.flight = null;
      return true;
    }
    if (this.zooming !== null) {
      const { scale, at } = this.zooming;
      const next = this.scale * (scale / this.scale) ** (1 - Math.exp(-seconds * 16));
      const there = Math.abs(Math.log(scale / next)) < 0.0008;
      this.zoomTo(there ? scale : next, at);
      if (there) this.zooming = null;
      return true;
    }
    if (Math.abs(this.sliding.x) + Math.abs(this.sliding.y) > SLIDE_END) {
      this.panBy(this.sliding.x * seconds, this.sliding.y * seconds);
      const slower = Math.exp(-seconds * 6);
      this.sliding = { x: this.sliding.x * slower, y: this.sliding.y * slower };
      return true;
    }
    return false;
  }

  private allowed(scale: number): number {
    return between(this.fit * SMALLEST, LARGEST_SCALE, scale);
  }
  private zoomTo(scale: number, at: Point): void {
    const under = this.toMap(at.x, at.y);
    this.scale = scale;
    this.x = under.x - (at.x - this.width / 2) / scale;
    this.y = under.y - (at.y - this.height / 2) / scale;
  }
}
