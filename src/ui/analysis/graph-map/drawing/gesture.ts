// What a turn of the wheel and a throw of the hand mean.

import type { Point } from "./camera.ts";

/** How much of the hand's speed the map keeps. */
const THROW = 0.7;
/** The wheel's turn as a factor; a pinch on a trackpad comes as a wheel with Ctrl, in smaller numbers. */
export const wheelFactor = (deltaY: number, inLines: boolean, pinched: boolean): number => {
  const turn = Math.max(-120, Math.min(120, deltaY * (inLines ? 16 : 1)));
  return Math.exp(-turn * (pinched ? 0.011 : 0.0032));
};

export interface Trace extends Point {
  time: number;
}

/** The speed of the last few moves, or `null` when the hand had stopped before it let go. */
export function speedOf(trail: readonly Trace[], released: number): Point | null {
  const [first, last] = [trail[0], trail.at(-1)];
  if (first === undefined || last === undefined || last.time <= first.time || released - last.time >= 60) return null;
  const perSecond = 1000 / (last.time - first.time);
  return { x: (last.x - first.x) * perSecond * THROW, y: (last.y - first.y) * perSecond * THROW };
}
