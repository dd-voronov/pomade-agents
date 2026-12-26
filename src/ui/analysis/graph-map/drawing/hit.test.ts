import { describe, expect, it } from "vitest";

import { DOT, DOT_WIDTH } from "../../../../shared/graph-map.ts";
import { Camera } from "./camera.ts";
import { dotsOf } from "./dots.ts";
import { hitAt, isSameHit, type Word } from "./hit.ts";
import { distanceTo, type LinkLine, type TieLine } from "./lines.ts";
import type { Placed } from "./marks.ts";
import type { Moment } from "./scene.ts";

const row = (values: Partial<Record<keyof typeof DOT, number>>): number[] => {
  const one = Array<number>(DOT_WIDTH).fill(0);
  for (const [key, value] of Object.entries(values)) one[DOT[key as keyof typeof DOT]] = value;
  return one;
};
const LINK: LinkLine = { x0: 10, y0: -10, x1: 30, y1: -10, bend: 0, link: 4, begun: false } as LinkLine;
const TIE: TieLine = { a: 0, b: 1, count: 9, x0: 0, y0: 0, x1: 100, y1: 0, bend: 0 };

/** Two areas, a piece at 10, 0 and three merged at 20, 0. */
function momentAt(scale: number, { open = 1, depth = 0 } = {}): Moment {
  const camera = new Camera();
  camera.resize(1000, 800);
  camera.setBounds({ left: -500, top: -400, right: 500, bottom: 400 }, true);
  Object.assign(camera, { x: 0, y: 0, scale, fit: scale / 2 ** depth });
  const dots = dotsOf(5, [Float32Array.from([...row({ x: 10, count: 1, piece: 7 }), ...row({ x: 20, count: 3, piece: -1, reach: 2 })])]);
  const scene = { map: { areas: [{ x: 0, y: 0, r: 40 }, { x: 100, y: 0, r: 30 }] }, dots, ties: [TIE], near: { lines: [LINK], sessions: [] }, texts: new Map([[7, { id: "s-7", name: "Rows keep their order" }]]) };
  return { scene, camera, open: [open, open], chosen: null } as unknown as Moment;
}
/** In the window, where a place of the map is. */
const over = (moment: Moment, x: number, y: number, things: Placed[] = [], words: Word[] = []): ReturnType<typeof hitAt> => {
  const [px, py] = moment.camera.toWindow(x, y);
  return hitAt(px, py, moment, things, words);
};

describe("what is under the pointer", () => {
  it("is a piece, merged ones, or the area around them", () => {
    const moment = momentAt(20);
    expect(over(moment, 10, 0)).toEqual({ is: "node", node: 7, id: "s-7", name: "Rows keep their order", x: 10, y: 0 });
    expect(over(moment, 20.2, 0)).toEqual({ is: "merged", x: 20, y: 0, reach: 2, count: 3 });
    expect(over(moment, 15, 3)).toEqual({ is: "area", area: 0 });
  });

  it("is no dot from afar, where they are points of light", () => {
    expect(over(momentAt(4, { open: 0 }), 10, 0)).toEqual({ is: "area", area: 0 });
  });

  it("is a thing or a word before what lies under it", () => {
    const moment = momentAt(20);
    const thing = { node: 3, id: "e-3", name: "Atlas", x: 10.2, y: 0, radius: 9, area: null } as unknown as Placed;
    expect(over(moment, 10, 0, [thing])).toMatchObject({ is: "node", node: 3 });
    const [x, y] = moment.camera.toWindow(10, 0);
    expect(over(moment, 10, 0, [], [{ x: x - 5, y: y - 5, width: 40, height: 14, hit: { is: "area", area: 1 } }])).toEqual({ is: "area", area: 1 });
  });

  it("is a link only close up, and the tie of two areas only from afar", () => {
    expect(over(momentAt(50), 20, -10)).toMatchObject({ is: "link", line: { link: 4 } });
    expect(over(momentAt(20), 20, -10)).toEqual({ is: "area", area: 0 });
    expect(over(momentAt(4), 57, 1)).toMatchObject({ is: "tie", line: { a: 0, b: 1 } });
    expect(over(momentAt(4, { depth: 3 }), 57, 1)).toBeNull();
    expect(over(momentAt(4), 57, 60)).toBeNull();
  });

  it("tells whether two are the same", () => {
    expect(isSameHit({ is: "area", area: 1 }, { is: "area", area: 1 })).toBe(true);
    expect(isSameHit({ is: "area", area: 1 }, { is: "area", area: 2 })).toBe(false);
    expect(isSameHit({ is: "area", area: 1 }, null)).toBe(false);
    expect(isSameHit(null, null)).toBe(true);
  });
});

describe("the distance to a line", () => {
  it("follows its bend, and only the part that is shown", () => {
    expect(distanceTo(50, 3, [0, 0], [100, 0], 0)).toBeCloseTo(3);
    expect(distanceTo(50, 10, [0, 0], [100, 0], 0.2)).toBeLessThan(0.5);
    expect(distanceTo(80, 0, [0, 0], [100, 0], 0, 0.5)).toBeCloseTo(30);
    expect(distanceTo(50, 90, [0, 0], [100, 0], 0)).toBe(Infinity);
  });
});
