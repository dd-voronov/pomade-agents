// Dots that hold several pieces are drawn with their number, larger than the room they stood in. Here those of one level are pushed apart until none
// covers another, a topic's mark, or the mark and the name of an area.

import type { Steps } from "./slices.ts";

export interface Round {
  x: number;
  y: number;
  /** Pixels. */
  r: number;
}
const ROUNDS = 6;
const A_STEP = 4000;
/** Pixels between two dots. */
const GAP = 2;
/** Where a push is shorter than this part of a pixel the two stand well enough. */
const ENOUGH = 0.25;
const HALF = 1 << 15;

/** Moves `dots`. `fixed` stay, and the dots move away from them. `scale`: pixels a unit takes. */
export function* pushApart(dots: Round[], fixed: readonly Round[], scale: number): Steps<void> {
  const all = [...dots, ...fixed];
  const largest = all.reduce((most, { r }) => Math.max(most, r), 1);
  const cell = (largest * 2 + GAP) / scale;
  const keyOf = (cx: number, cy: number): number => (cx + HALF) * HALF * 2 + cy + HALF;
  const at = (place: number): number => Math.floor(place / cell);
  for (let round = 0; round < ROUNDS; round += 1) {
    const cells = new Map<number, number[]>();
    all.forEach(({ x, y }, i) => {
      const key = keyOf(at(x), at(y));
      const held = cells.get(key);
      if (held === undefined) cells.set(key, [i]);
      else held.push(i);
    });
    yield;
    let moved = false;
    for (const [i, one] of dots.entries()) {
      if (i % A_STEP === A_STEP - 1) yield;
      const [cx, cy] = [at(one.x), at(one.y)];
      for (let x = cx - 1; x <= cx + 1; x += 1) {
        for (let y = cy - 1; y <= cy + 1; y += 1) {
          for (const j of cells.get(keyOf(x, y)) ?? []) {
            const other = all[j];
            const isFixed = j >= dots.length;
            // Each pair once.
            if (other === undefined || (!isFixed && j <= i)) continue;
            const [dx, dy] = [one.x - other.x, one.y - other.y];
            const far = Math.hypot(dx, dy);
            const missing = (one.r + other.r + GAP) / scale - far;
            if (missing * scale < ENOUGH) continue;
            // Two on the very same place part to the side their numbers say, the same on every map.
            const [wayX, wayY] = far > 1e-6 ? [dx / far, dy / far] : [Math.cos(i), Math.sin(i)];
            const part = isFixed ? missing : missing / 2;
            one.x += wayX * part;
            one.y += wayY * part;
            if (!isFixed) {
              other.x -= wayX * part;
              other.y -= wayY * part;
            }
            moved = true;
          }
        }
      }
    }
    if (!moved) return;
  }
}
