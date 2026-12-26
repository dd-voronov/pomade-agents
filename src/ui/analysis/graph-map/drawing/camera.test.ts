import { beforeEach, describe, expect, it } from "vitest";

import { Camera, LARGEST_SCALE, arc } from "./camera.ts";

const BOUNDS = { left: -50, top: -20, right: 50, bottom: 20 };
let camera: Camera;
beforeEach(() => {
  camera = new Camera();
  camera.resize(1000, 700);
  camera.setBounds(BOUNDS, true);
});
/** Until it rests, 60 pictures a second. */
function rest(from = 0): number {
  let now = from;
  for (let i = 0; i < 1000 && camera.step(now, 1 / 60); i++) now += 1000 / 60;
  return now;
}

describe("the camera", () => {
  it("shows the whole map with room around it", () => {
    const [left, top] = camera.toWindow(BOUNDS.left, BOUNDS.top);
    const [right, bottom] = camera.toWindow(BOUNDS.right, BOUNDS.bottom);
    expect([left, right]).toEqual([30, 970]);
    expect(top).toBeGreaterThan(20);
    expect(bottom).toBeLessThan(680);
    expect(camera.depth).toBeCloseTo(0);
  });

  it("goes from the window to the map and back", () => {
    camera.zoomBy(3, { x: 200, y: 100 }, false);
    const { x, y } = camera.toMap(321, 456);
    expect(camera.toWindow(x, y)[0]).toBeCloseTo(321);
    expect(camera.toWindow(x, y)[1]).toBeCloseTo(456);
  });

  it("zooms around a point, which stays under the pointer, softly too", () => {
    const at = { x: 250, y: 600 };
    const under = camera.toMap(at.x, at.y);
    camera.zoomBy(4, at);
    camera.zoomBy(2, at);
    rest();
    expect(camera.depth).toBeCloseTo(3);
    expect(camera.toMap(at.x, at.y).x).toBeCloseTo(under.x);
    expect(camera.toMap(at.x, at.y).y).toBeCloseTo(under.y);
  });

  it("stays between a little less than the whole map and what is close enough to read", () => {
    camera.zoomBy(1e9, undefined, false);
    expect(camera.scale).toBe(LARGEST_SCALE);
    camera.zoomBy(1e-9, undefined, false);
    expect(camera.scale).toBeCloseTo(camera.fit * 0.6);
  });

  it("flies to the middle of what no card covers, out and in again on a long way", () => {
    camera.flyTo({ x: -40, y: 0, scale: 60 }, null);
    camera.covered = { right: 356, bottom: 0 };
    camera.flyTo({ x: 40, y: 5, scale: 60 }, 0);
    let widest = Infinity;
    for (let now = 0; camera.step(now, 1 / 60); now += 16) widest = Math.min(widest, camera.scale);
    expect(widest).toBeLessThan(30);
    expect(camera.toWindow(40, 5)[0]).toBeCloseTo((1000 - 356) / 2);
    expect(camera.toWindow(40, 5)[1]).toBeCloseTo(350);
    expect(camera.scale).toBeCloseTo(60);
  });

  it("is there at once when it is told to keep still", () => {
    camera.still = true;
    camera.flyTo({ x: 10, y: 5, scale: 60 }, 0);
    expect([camera.x, camera.y, camera.scale]).toEqual([10, 5, 60]);
    camera.slide({ x: 900, y: 0 });
    expect(camera.step(0, 1 / 60)).toBe(false);
  });

  it("slides on after a drag, the way it was pulled, and comes to rest", () => {
    camera.slide({ x: 600, y: 0 });
    const before = camera.x;
    rest();
    expect(camera.x).toBeLessThan(before);
    expect(camera.step(0, 1 / 60)).toBe(false);
  });

  it("shows the whole map in another window when it did before, and else stays where it is", () => {
    camera.resize(500, 700);
    expect(camera.isHome).toBe(true);
    camera.flyTo({ x: 7, y: 3, scale: 50 }, null);
    camera.resize(800, 600);
    expect([camera.x, camera.y, camera.scale]).toEqual([7, 3, 50]);
  });

  it("has a scale in a window with no room at all", () => {
    camera.resize(20, 20);
    expect(camera.fit).toBeGreaterThan(0);
  });
});

describe("the way there", () => {
  it.each([
    ["far", { x: 90, y: -30, scale: 40 }],
    ["in place, nearer", { x: 0, y: 0, scale: 200 }],
    ["in place, out", { x: 0, y: 0, scale: 2 }],
  ])("begins and ends where it should: %s", (_, to) => {
    const from = { x: 0, y: 0, scale: 10 };
    const { at, length } = arc(from, to, 700);
    expect(length).toBeGreaterThan(0);
    for (const [t, view] of [[0, from], [1, to]] as const) {
      expect(at(t).x).toBeCloseTo(view.x);
      expect(at(t).y).toBeCloseTo(view.y);
      expect(at(t).scale).toBeCloseTo(view.scale);
    }
  });
});
