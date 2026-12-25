// Stretches of time, as pairs of ms: joined, taken from one another, added up.

/** From the first up to the second, in ms. */
export type Span = readonly [from: number, to: number];

/** The stretch between two times; none when one is not known or they are the wrong way round. */
export function spanBetween(from: string | null, to: string | null): Span[] {
  if (from === null || to === null) return [];
  const span: Span = [Date.parse(from), Date.parse(to)];
  return span[1] > span[0] ? [span] : [];
}

/** All of `spans` in order, those that touch as one. */
export function joined(spans: readonly Span[]): Span[] {
  const all: [number, number][] = [];
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = all.at(-1);
    if (last !== undefined && from <= last[1]) last[1] = Math.max(last[1], to);
    else all.push([from, to]);
  }
  return all;
}

/** What of `spans` is in none of `others`; both as `joined` gives them. */
export function without(spans: readonly Span[], others: readonly Span[]): Span[] {
  const left: Span[] = [];
  let next = 0;
  for (const [start, to] of spans) {
    let from = start;
    while (next < others.length && (others[next] as Span)[1] <= from) next += 1;
    for (let i = next; i < others.length && (others[i] as Span)[0] < to; i += 1) {
      const [begins, ends] = others[i] as Span;
      if (begins > from) left.push([from, begins]);
      from = Math.max(from, ends);
    }
    if (from < to) left.push([from, to]);
  }
  return left;
}

export const lengthOf = (spans: readonly Span[]): number => spans.reduce((sum, [from, to]) => sum + to - from, 0);
