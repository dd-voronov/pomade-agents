// What a piece belongs to, given the areas: it stands in the smallest one it is linked to, else in that of a topic of its, and is drawn towards the next
// smallest. A topic, which is any thing that is no area, stands where most of its pieces do, and a piece with its largest topic there.

import { isPiece, isSession, neighborsOf, type Numbered } from "./numbered.ts";
import type { Steps } from "./slices.ts";

/** No area: General for a piece on the map. No topic, no second area. */
export const NONE = -1;
const A_STEP = 4000;

export interface Belongs {
  /** Of each piece, by number: the thing that is its area and the one it is drawn to; `NONE`. Nothing is told of orphans. */
  home: Int32Array;
  second: Int32Array;
  /** The thing it stands with; `NONE`. */
  topic: Int32Array;
  /** Of each thing that is no area: the area it stands in, `NONE`: General. */
  topicHome: Int32Array;
  /** Of each thing: the pieces that stand with it. */
  topicSize: Uint32Array;
}

export interface Sorting {
  graph: Numbered;
  hidden: (node: number) => boolean;
  isArea: (node: number) => boolean;
  /** The area a piece stood in on the kept map, as a thing or `NONE`; `undefined`: it was not there. A topic's likewise. */
  stood: (node: number) => number | undefined;
  /** An area the kept map did not have. */
  isNew: (area: number) => boolean;
}

/** The two with the fewest pieces of the areas offered. */
function smallest(graph: Numbered): { offered: Set<number>; first: number; second: number; offer(area: number): void; clear(): void } {
  const smaller = (a: number, b: number): boolean => b === NONE || (graph.count[a] ?? 0) < (graph.count[b] ?? 0) || (graph.count[a] === graph.count[b] && a < b);
  return {
    offered: new Set(),
    first: NONE,
    second: NONE,
    offer(area) {
      if (this.offered.has(area)) return;
      this.offered.add(area);
      if (smaller(area, this.first)) [this.first, this.second] = [area, this.first];
      else if (smaller(area, this.second)) this.second = area;
    },
    clear() {
      this.offered.clear();
      this.first = this.second = NONE;
    },
  };
}

/** What can be a topic: a thing that is shown and is neither an area nor a session nor the user. */
export const canBeTopic = ({ graph, hidden, isArea }: Pick<Sorting, "graph" | "hidden" | "isArea">, node: number): boolean =>
  !isPiece(graph, node) && node !== graph.user && !isSession(graph, node) && !isArea(node) && !hidden(node);

function homes(sorting: Sorting, home: Int32Array, second: Int32Array): void {
  const { graph, isArea, stood, isNew } = sorting;
  const found = smallest(graph);
  /** The smallest area a topic is linked to, whatever the link says. */
  const partOf = new Map<number, number>();
  const areaOfTopic = (topic: number): number => {
    const known = partOf.get(topic);
    if (known !== undefined) return known;
    const own = smallest(graph);
    for (const other of neighborsOf(graph, topic)) if (isArea(other)) own.offer(other);
    partOf.set(topic, own.first);
    return own.first;
  };
  for (const piece of graph.pieces) {
    found.clear();
    const linked = neighborsOf(graph, piece);
    for (const other of linked) if (isArea(other)) found.offer(other);
    const before = stood(piece);
    if (before === NONE && found.first === NONE) continue;
    if (found.first === NONE) {
      for (const other of linked) {
        const area = canBeTopic(sorting, other) ? areaOfTopic(other) : NONE;
        if (area !== NONE) found.offer(area);
      }
    }
    // Which of two areas is the smaller one changes as they grow. What stands stays, unless a new area is its own now.
    const stays = before !== undefined && found.offered.has(before) && !isNew(found.first);
    home[piece] = stays ? before : found.first;
    second[piece] = stays && before !== found.first ? found.first : found.second;
  }
}

/** The area that most of a topic's pieces stand in. */
function mostlyIn({ graph }: Sorting, topic: number, home: Int32Array): number {
  const per = new Map<number, number>();
  for (const other of neighborsOf(graph, topic)) if (isPiece(graph, other) && graph.orphan[other] === 0) per.set(home[other] ?? NONE, (per.get(home[other] ?? NONE) ?? 0) + 1);
  let best = NONE;
  for (const [area, many] of per) {
    const most = per.get(best) ?? 0;
    if (many > most || (many === most && area < best)) best = area;
  }
  return best;
}

export function* belongs(sorting: Sorting): Steps<Belongs> {
  const { graph, isArea, stood } = sorting;
  const of = (): Int32Array => new Int32Array(graph.size).fill(NONE);
  const [home, second, topic, topicHome] = [of(), of(), of(), of()];
  const topicSize = new Uint32Array(graph.size);
  homes(sorting, home, second);
  yield;
  for (let node = 0; node < graph.size; node += 1) {
    if (node % A_STEP === 0) yield;
    if ((graph.count[node] ?? 0) === 0 || !canBeTopic(sorting, node)) continue;
    const before = stood(node);
    topicHome[node] = before !== undefined && (before === NONE || isArea(before)) ? before : mostlyIn(sorting, node, home);
  }
  yield;
  for (const piece of graph.pieces) {
    if (graph.orphan[piece] === 1) continue;
    let best = NONE;
    for (const other of neighborsOf(graph, piece)) {
      if (!canBeTopic(sorting, other) || topicHome[other] !== home[piece]) continue;
      if (best === NONE || (graph.count[other] ?? 0) > (graph.count[best] ?? 0) || (graph.count[other] === graph.count[best] && other < best)) best = other;
    }
    topic[piece] = best;
    if (best !== NONE) topicSize[best] = (topicSize[best] ?? 0) + 1;
  }
  return { home, second, topic, topicHome, topicSize };
}
