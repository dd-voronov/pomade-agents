// The pointer, the wheel, the pinch and the keys on the map, told as what they mean.

import type { Point } from "./camera.ts";

export interface Meaning {
  /** The pointer is over the map; `null`: it left, or the map is dragged. */
  onHover: (at: Point | null) => void;
  onClick: (at: Point) => void;
  /** Something is held or turned: what moves by itself stops. */
  onTouch: () => void;
  onDrag: (dx: number, dy: number) => void;
  /** Let go in motion; pixels a second. */
  onThrow: (speed: Point) => void;
  /** `softly`: a step, not a gesture that is followed. */
  onZoom: (factor: number, at: Point | null, softly: boolean) => void;
  onHome: () => void;
}

/** So far a press may wander and still be a click. */
const CLICK_SLACK = 4;
const TWICE_MS = 350;
const TWICE_SLACK = 8;
export const ZOOM_STEP = 1.7;
const TWICE_ZOOM = 2.6;
const ARROW_STEP = 90;
/** How much of the hand's speed the map keeps. */
const THROW = 0.7;
/** The wheel's turn as a factor; a pinch on a trackpad comes as a wheel with Ctrl, in smaller numbers. */
export const wheelFactor = (deltaY: number, inLines: boolean, pinched: boolean): number => {
  const turn = Math.max(-120, Math.min(120, deltaY * (inLines ? 16 : 1)));
  return Math.exp(-turn * (pinched ? 0.011 : 0.0032));
};

const apart = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
interface Trace extends Point {
  time: number;
}

/** The speed of the last few moves, or `null` when the hand had stopped before it let go. */
export function speedOf(trail: readonly Trace[], released: number): Point | null {
  const [first, last] = [trail[0], trail.at(-1)];
  if (first === undefined || last === undefined || last.time <= first.time || released - last.time >= 60) return null;
  const perSecond = 1000 / (last.time - first.time);
  return { x: (last.x - first.x) * perSecond * THROW, y: (last.y - first.y) * perSecond * THROW };
}

/** Listens until the signal is aborted. */
export function listen(canvas: HTMLCanvasElement, meaning: Meaning, signal: AbortSignal): void {
  const held = new Map<number, Point>();
  let pressed: Point = { x: 0, y: 0 };
  let wandered = 0;
  let trail: Trace[] = [];
  let spread = 0;
  let clicked: Trace = { x: 0, y: 0, time: -Infinity };

  const pointOf = (event: MouseEvent): Point => {
    const { left, top } = canvas.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  };
  const pinch = (): { spread: number; middle: Point } | null => {
    const [a, b] = [...held.values()];
    return a === undefined || b === undefined ? null : { spread: Math.max(1, apart(a, b)), middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };

  const onDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    pressed = pointOf(event);
    held.set(event.pointerId, pressed);
    wandered = 0;
    trail = [];
    meaning.onTouch();
    spread = pinch()?.spread ?? 0;
  };
  const onMove = (event: PointerEvent): void => {
    const at = pointOf(event);
    const before = held.get(event.pointerId);
    if (before === undefined) return meaning.onHover(at);
    held.set(event.pointerId, at);
    wandered = Math.max(wandered, apart(at, pressed));
    const two = pinch();
    if (two !== null) {
      wandered = Infinity;
      meaning.onZoom(two.spread / spread, two.middle, false);
      spread = two.spread;
      return;
    }
    if (wandered < CLICK_SLACK) return;
    canvas.dataset["drag"] = "";
    meaning.onHover(null);
    meaning.onDrag(at.x - before.x, at.y - before.y);
    trail = [...trail.slice(-5), { ...at, time: event.timeStamp }];
  };
  const onUp = (event: PointerEvent): void => {
    if (!held.delete(event.pointerId)) return;
    delete canvas.dataset["drag"];
    if (event.type === "pointercancel" || held.size > 0) return;
    if (wandered >= CLICK_SLACK) {
      const speed = speedOf(trail, event.timeStamp);
      if (speed !== null) meaning.onThrow(speed);
      return;
    }
    const at = pointOf(event);
    if (event.timeStamp - clicked.time < TWICE_MS && apart(at, clicked) < TWICE_SLACK) {
      clicked = { ...at, time: -Infinity };
      meaning.onZoom(TWICE_ZOOM, at, true);
      return;
    }
    clicked = { ...at, time: event.timeStamp };
    meaning.onClick(at);
  };
  const onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    meaning.onHover(null);
    meaning.onZoom(wheelFactor(event.deltaY, event.deltaMode === WheelEvent.DOM_DELTA_LINE, event.ctrlKey), pointOf(event), true);
  };
  const KEYS: Record<string, () => void> = {
    "+": () => meaning.onZoom(ZOOM_STEP, null, true),
    "=": () => meaning.onZoom(ZOOM_STEP, null, true),
    "-": () => meaning.onZoom(1 / ZOOM_STEP, null, true),
    _: () => meaning.onZoom(1 / ZOOM_STEP, null, true),
    "0": meaning.onHome,
    ArrowLeft: () => meaning.onDrag(ARROW_STEP, 0),
    ArrowRight: () => meaning.onDrag(-ARROW_STEP, 0),
    ArrowUp: () => meaning.onDrag(0, ARROW_STEP),
    ArrowDown: () => meaning.onDrag(0, -ARROW_STEP),
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const act = KEYS[event.key];
    if (act === undefined) return;
    event.preventDefault();
    act();
  };

  canvas.addEventListener("pointerdown", onDown, { signal });
  canvas.addEventListener("pointermove", onMove, { signal });
  canvas.addEventListener("pointerup", onUp, { signal });
  canvas.addEventListener("pointercancel", onUp, { signal });
  canvas.addEventListener("pointerleave", () => meaning.onHover(null), { signal });
  canvas.addEventListener("wheel", onWheel, { passive: false, signal });
  canvas.addEventListener("keydown", onKeyDown, { signal });
}
