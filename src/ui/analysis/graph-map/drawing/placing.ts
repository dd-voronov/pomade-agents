// Finds words a place where they cover nothing: those that come first win.

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** Where a word may stand to the thing it names: `side` -1 left of it, 0 its middle, 1 right; `level` -1 over it, 0 beside, 1 under. Fractions are allowed.
 *  `off`: so many pixels farther away. */
export interface Spot {
  side: number;
  level: number;
  off?: number;
}
export const UNDER: Spot = { side: 0, level: 1 };
/** The order a name is tried in: under, over, a little to a side, and beside. */
export const AROUND: readonly Spot[] = [
  UNDER,
  { side: 0, level: -1 },
  { side: 0.6, level: 1 },
  { side: -0.6, level: 1 },
  { side: 0.6, level: -1 },
  { side: -0.6, level: -1 },
  { side: 1, level: 0 },
  { side: -1, level: 0 },
];

/** Near by first, then a little farther. */
export const AROUND_WIDELY: readonly Spot[] = [...AROUND, ...[7, 14].flatMap((off) => AROUND.map((spot) => ({ ...spot, off })))];

/** The box of a word at a spot of the thing at `x`, `y`, `near` pixels from its middle. `inner`: how much of the word's own border may be lost. */
export function boxAt(x: number, y: number, near: number, width: number, height: number, { side, level, off = 0 }: Spot, inner = 2): Box {
  const gap = near + off;
  const beside = level === 0;
  return {
    x: beside ? x + (side > 0 ? gap - inner : side < 0 ? -gap - width + inner : -width / 2) : x - width / 2 + (side * width) / 2,
    y: beside ? y - height / 2 : level > 0 ? y + gap - inner : y - gap - height + inner,
    width,
    height,
  };
}

const CELL = 64;

/** Boxes that are taken, found by the squares of the window they lie in. */
export class Places {
  private readonly cells = new Map<number, Box[]>();

  take(box: Box): void {
    this.each(box, (key) => {
      const cell = this.cells.get(key);
      if (cell === undefined) this.cells.set(key, [box]);
      else cell.push(box);
      return false;
    });
  }
  /** Whether nothing lies there. `slack`: pixels two boxes may share, so that a word that is shown does not flicker at the edge of another. */
  isFree(box: Box, slack = 0): boolean {
    return !this.each(box, (key) => this.cells.get(key)?.some((other) => overlap(box, other, slack)) ?? false);
  }
  private each({ x, y, width, height }: Box, one: (key: number) => boolean): boolean {
    for (let i = Math.floor(x / CELL); i <= Math.floor((x + width) / CELL); i++) for (let j = Math.floor(y / CELL); j <= Math.floor((y + height) / CELL); j++) if (one(i * 65536 + j)) return true;
    return false;
  }
}

export const overlap = (a: Box, b: Box, slack = 0): boolean => a.x + slack < b.x + b.width && a.x + a.width - slack > b.x && a.y + slack < b.y + b.height && a.y + a.height - slack > b.y;
