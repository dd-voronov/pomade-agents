import { describe, expect, it } from "vitest";

import { AREAS_MOST, AREAS_WANTED, AREA_FROM, AREA_LEAST } from "./areas.ts";
import { NONE } from "./belongs.ts";
import { hidingKey, hiddenIn } from "./drawn.ts";
import { chance, isPiece, isSession, kindOf, neighborsOf, numbered, type Numbered } from "./numbered.ts";
import { boundsOf, placeAll, toKeep, type KeptMap, type Places } from "./places.ts";
import { atOnce } from "./slices.ts";
import { DOT_ROOM } from "./spots.ts";
import { graphOf, madeUp, madeUpLines, type MadeUp } from "./test-graph.ts";

const numbers = (options: MadeUp): Numbered => atOnce(numbered(madeUp(options)));
const lay = (graph: Numbered, hidden: ReadonlySet<number> = new Set(), kept: KeptMap | null = null): Places => atOnce(placeAll(graph, (node) => hidden.has(node), kept));
const things = (graph: Numbered): number[] => [...graph.count.keys()].filter((node) => !isPiece(graph, node) && !isSession(graph, node) && node !== graph.user).sort((a, b) => (graph.count[b] ?? 0) - (graph.count[a] ?? 0));
const ofKinds = (graph: Numbered, ...kinds: string[]): Set<number> => new Set(things(graph).filter((node) => kinds.includes(kindOf(graph, node) ?? "")));
const standing = (graph: Numbered, places: Places): number[] => [...graph.pieces].filter((piece) => (places.area[piece] ?? NONE) !== NONE);
const distance = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);
const at = (places: Places, node: number): { x: number; y: number } => ({ x: places.x[node] ?? NaN, y: places.y[node] ?? NaN });

/** Everything that is true of every map. */
function check(graph: Numbered, places: Places): void {
  const { areas } = places;
  for (const [i, one] of areas.entries()) for (const other of areas.slice(i + 1)) expect(distance(one, other)).toBeGreaterThan(one.r + other.r);
  const generals = areas.filter(({ node }) => node === NONE);
  expect(generals.length).toBeLessThanOrEqual(1);
  const [general] = generals;
  if (general !== undefined) {
    expect(areas.at(-1)).toBe(general);
    if (areas.length > 1) {
      expect(general.r).toBeLessThanOrEqual(Math.max(...areas.slice(0, -1).map(({ r }) => r)));
      // At a side: no area is farther out in its direction.
      const middle = { x: areas.slice(0, -1).reduce((sum, { x }) => sum + x, 0) / (areas.length - 1), y: areas.slice(0, -1).reduce((sum, { y }) => sum + y, 0) / (areas.length - 1) };
      const [ux, uy] = [(general.x - middle.x) / distance(general, middle), (general.y - middle.y) / distance(general, middle)];
      const along = (area: { x: number; y: number }): number => (area.x - middle.x) * ux + (area.y - middle.y) * uy;
      expect(areas.slice(0, -1).every((area) => along(area) < along(general))).toBe(true);
    }
  }
  for (const piece of graph.pieces) {
    const place = at(places, piece);
    expect(Number.isNaN(place.x)).toBe(false);
    if (graph.orphan[piece] === 1) {
      expect(places.area[piece]).toBe(NONE);
      continue;
    }
    const own = areas[places.area[piece] ?? NONE];
    if (general !== undefined) expect(distance(place, general) <= general.r).toBe(own === general);
    expect(areas.filter((area) => area !== own && distance(place, area) < area.r)).toEqual([]);
  }
}
/** How much of all that is not in General stands in the middle third of the map, both ways: a ninth if it were spread evenly. */
function middleHolds(graph: Numbered, places: Places): number {
  const { x0, y0, x1, y1 } = boundsOf(places.areas);
  const inThird = (value: number, from: number, to: number): boolean => value >= from + (to - from) / 3 && value <= to - (to - from) / 3;
  const dots = standing(graph, places).filter((piece) => places.areas[places.area[piece] ?? NONE]?.node !== NONE);
  return dots.filter((piece) => inThird(places.x[piece] ?? NaN, x0, x1) && inThird(places.y[piece] ?? NaN, y0, y1)).length / dots.length;
}

describe("a map laid out anew", () => {
  it("is one whole map whatever is hidden: areas apart, General at one side, dots in the middle", () => {
    let maps = 0;
    for (let seed = 1; seed <= 6; seed += 1) {
      const graph = numbers({ pieces: 900 + seed * 300, seed, everywhere: seed % 2 === 0, topics: 60 + seed * 20 });
      const all = things(graph);
      const sets = [new Set<number>(), new Set(all.slice(0, 1)), new Set(all.slice(0, 3)), new Set(all.slice(0, 12)), ofKinds(graph, "project", "app"), ofKinds(graph, "tool"), ofKinds(graph, "project", "app", "tool"), ofKinds(graph, "concept")];
      for (let more = 0; more < 6; more += 1) sets.push(new Set(all.filter((node) => chance(node, seed * 100 + more) < 0.15 * (more + 1))));
      for (const hidden of sets) {
        const places = lay(graph, hidden);
        check(graph, places);
        expect(places.areas.some(({ node }) => hidden.has(node))).toBe(false);
        if (places.areas.length >= 5) expect(middleHolds(graph, places)).toBeGreaterThan(0.1);
        maps += 1;
      }
    }
    expect(maps).toBe(84);
    // Two or three seconds of work; more on a computer that is busy.
  }, 30_000);

  it("is the same twice, and another one with something hidden", () => {
    const [one, other] = [numbers({ pieces: 1500 }), numbers({ pieces: 1500 })];
    const hidden = new Set(things(one).slice(0, 2));
    expect(lay(one)).toEqual(lay(other));
    expect(lay(one, hidden)).toEqual(lay(other, hidden));
    expect(lay(one, hidden).areas[0]).not.toEqual(lay(one).areas[0]);
  });

  it("has areas from 30 pieces, or 0.2% of all, and from fewer while there are not two dozen", () => {
    const graph = numbers({ pieces: 4000 });
    const pieces = (places: Places): number[] => places.areas.flatMap(({ node }) => (node === NONE ? [] : [graph.count[node] ?? 0]));
    const all = lay(graph);
    expect(all.from).toBe(AREA_FROM);
    expect(Math.min(...pieces(all))).toBeGreaterThanOrEqual(AREA_FROM);
    expect(all.areas.map(({ node }) => kindOf(graph, node))).not.toContain("persona");

    const few = lay(graph, ofKinds(graph, "project", "app", "tool", "org", "skill", "place"));
    expect(few.from).toBeLessThan(AREA_FROM);
    expect(few.from).toBeGreaterThanOrEqual(AREA_LEAST);
    expect(pieces(few).length).toBeGreaterThanOrEqual(AREAS_WANTED);
    expect(pieces(few).length).toBeLessThanOrEqual(AREAS_MOST);
    expect(lay(numbers({ pieces: 20_000, topics: 600 })).from).toBe(40);
  });

  it("puts a piece into the smallest area it is linked to, and what is linked to nothing visible into General", () => {
    const graph = numbers({ pieces: 2500 });
    const hidden = ofKinds(graph, "project");
    const { areas, area } = lay(graph, hidden);
    const isArea = new Set(areas.map(({ node }) => node));
    for (const piece of graph.pieces) {
      if (graph.orphan[piece] === 1) continue;
      const its = [...neighborsOf(graph, piece)].filter((node) => isArea.has(node)).map((node) => graph.count[node] ?? 0);
      const own = areas[area[piece] ?? NONE]?.node ?? NONE;
      if (its.length > 0) expect(graph.count[own]).toBe(Math.min(...its));
      else if ([...neighborsOf(graph, piece)].every((node) => hidden.has(node) || node === graph.user || isSession(graph, node))) expect(own).toBe(NONE);
    }
  });

  it("keeps dots apart, closer only where an area is crowded", () => {
    const graph = numbers({ pieces: 1200, orphans: 0 });
    const places = lay(graph);
    const nodes = standing(graph, places).filter((piece) => places.areas[places.area[piece] ?? 0]?.node !== NONE);
    const close = nodes.filter((one) => nodes.some((other) => other !== one && distance(at(places, one), at(places, other)) < DOT_ROOM * 0.99));
    expect(close.length).toBeLessThan(nodes.length * 0.02);
  });

  it("makes sense of small, odd and wholly hidden graphs", () => {
    const five = numbers({ pieces: 5, orphans: 1, topics: 3 });
    expect(lay(five).areas).toMatchObject([{ node: NONE, standing: 4 }]);
    check(five, lay(five));

    const noGiant = numbers({ pieces: 300, often: {}, topics: 0, everywhere: false });
    expect(lay(noGiant).areas).toMatchObject([{ node: NONE, standing: 295, x: 0, y: 0 }]);

    const graph = numbers({ pieces: 900 });
    const nothing = lay(graph, new Set(things(graph)));
    expect(nothing.areas).toMatchObject([{ node: NONE, standing: 895 }]);
    check(graph, nothing);

    const orphans = numbers({ pieces: 20, orphans: 20 });
    expect(lay(orphans).areas).toEqual([]);
    expect(Number.isNaN(lay(orphans).x[orphans.pieces[0] ?? 0])).toBe(false);
  });
});

describe("a map that goes on from a kept one", () => {
  const base = { pieces: 3000, topics: 100 };
  const before = numbers(base);
  const first = lay(before);
  const kept = toKeep(before, first);

  it("is the very same with the same graph, and says that nothing is to be kept anew", () => {
    const again = lay(before, new Set(), kept);
    expect({ ...again, changed: true }).toEqual(first);
    expect(again.changed).toBe(false);
  });

  it("moves no piece when 1,000 come, and gives those free places", () => {
    const after = numbers({ ...base, pieces: 4000 });
    const next = lay(after, new Set(), kept);
    check(after, next);
    expect(next.changed).toBe(true);
    const old = new Set(first.areas.map(({ node }) => before.ids[node]));
    const isNew = new Set(next.areas.filter(({ node }) => node !== NONE && !old.has(after.ids[node])).map(({ node }) => node));
    let moved = 0;
    for (const piece of before.pieces) {
      const now = after.numberOf.get(before.ids[piece] ?? "") ?? -1;
      if (next.x[now] === first.x[piece] && next.y[now] === first.y[piece]) continue;
      moved += 1;
      // Only for an area that arose, and into it.
      expect(isNew.has(next.areas[next.area[now] ?? NONE]?.node ?? NONE)).toBe(true);
    }
    expect(isNew.size === 0).toBe(moved === 0);
    for (const area of first.areas) {
      const its = next.areas.find(({ node }) => (node === NONE ? null : after.ids[node]) === (area.node === NONE ? null : before.ids[area.node]));
      expect(its).toMatchObject({ x: area.x, y: area.y });
    }
  });

  it("moves none at all when no area arises", () => {
    const { nodes, edges } = madeUpLines(base);
    const giant = before.ids[first.areas[0]?.node ?? 0] ?? "";
    const extra = Array.from({ length: 1000 }, (_, i) => `sig-${800_000 + i}`);
    const after = atOnce(numbered(graphOf({
      nodes: [...nodes, ...extra.map((id) => ({ id, class: "signal", signal_type: "fact", value: `More ${id}`, confidence: "high", recurrence: 1, sources: [], status: "active" }))],
      edges: [...edges, ...extra.flatMap((from) => [{ from, to: giant, rel: "about" }, { from, to: "session-1", rel: "extracted_from" }])],
    })));
    const next = lay(after, new Set(), kept);
    check(after, next);
    expect(next.areas.length).toBe(first.areas.length);
    for (const node of [...before.pieces, ...things(before)]) expect([next.x[node], next.y[node]]).toEqual([first.x[node], first.y[node]]);
  });

  it("gives an area that arises a place of its own and moves only its pieces there", () => {
    const { nodes, edges } = madeUpLines(base);
    const small = things(before).find((node) => (before.count[node] ?? 0) < 20 && (before.count[node] ?? 0) > 5) ?? 0;
    const id = before.ids[small] ?? "";
    const extra = Array.from({ length: 40 }, (_, i) => `sig-${800_000 + i}`);
    const after = atOnce(numbered(graphOf({
      nodes: [...nodes, ...extra.map((one) => ({ id: one, class: "signal", signal_type: "fact", value: `More ${one}`, confidence: "high", recurrence: 1, sources: [], status: "active" }))],
      edges: [...edges, ...extra.flatMap((from) => [{ from, to: id, rel: "about" }, { from, to: "session-1", rel: "extracted_from" }])],
    })));
    const next = lay(after, new Set(), kept);
    check(after, next);
    expect(next.areas.map(({ node }) => node)).toContain(small);
    const moved = [...before.pieces].filter((piece) => next.x[piece] !== first.x[piece]);
    expect(moved.length).toBeGreaterThan(0);
    for (const piece of moved) expect([...neighborsOf(before, piece)]).toContain(small);
  });

  it("is laid out anew when the graph has doubled, and when it is another graph", () => {
    const doubled = numbers({ ...base, pieces: 6100 });
    expect(lay(doubled, new Set(), kept)).toEqual(lay(doubled));
    const other = numbers({ pieces: 1000, seed: 9 });
    expect(lay(other, new Set(), kept)).toEqual(lay(other));
  });
});

describe("what is hidden", () => {
  const graph = numbers({ pieces: 200 });
  it("is a node, a kind or the user, and a hidden piece changes no place", () => {
    const hiding = { hidden: ["sig-000009", "tool-1", "gone"], hiddenKinds: ["project"], user: false };
    const by = hiddenIn(graph, hiding);
    const of = (id: string): unknown => by(graph.numberOf.get(id) ?? -1);
    expect([of("sig-000009"), of("tool-1"), of("project-1"), of("nora"), of("tool-2"), of("sig-000010")]).toEqual(["node", "node", "kind", "user", null, null]);
    expect(hiddenIn(graph, { ...hiding, user: true })(graph.user)).toBeNull();
    expect(hidingKey(graph, hiding)).toBe(hidingKey(graph, { ...hiding, hidden: ["tool-1", "project-2"] }));
    expect(hidingKey(graph, hiding)).not.toBe(hidingKey(graph, { ...hiding, hidden: [] }));
  });
});
