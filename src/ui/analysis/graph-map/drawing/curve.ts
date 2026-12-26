// Small sums that the map's parts share.

export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const between = (low: number, high: number, value: number): number => Math.min(high, Math.max(low, value));
/** 0 up to `from`, 1 from `to` on, and a smooth way between. */
export function rise(from: number, to: number, value: number): number {
  const t = between(0, 1, (value - from) / (to - from));
  return t * t * (3 - 2 * t);
}
/** Slow at both ends. */
export const eased = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
