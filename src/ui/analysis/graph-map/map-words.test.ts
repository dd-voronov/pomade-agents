import { describe, expect, it } from "vitest";

import type { GraphMapSettings, MapHidden, MapKind, MapSpot } from "../../../shared/graph-map.ts";
import { absentText, foundText, hiddenCount, hiddenNow, kindsText, relText, shareText } from "./map-words.ts";

const SETTINGS: GraphMapSettings = { look: "night", hidden: ["e-atlas"], hiddenKinds: ["tool"], user: false, orphans: false, off: null, problem: null };
const hidden = (id: string, kind: string): MapHidden => ({ id, name: id, kind, count: 3 }) as MapHidden;
const HIDDEN = [hidden("e-nora", "persona"), hidden("e-atlas", "project"), hidden("e-tuner", "app"), hidden("e-node", "tool")];
const KINDS = [{ kind: "tool", count: 31 }, { kind: "app", count: 4 }] as MapKind[];
const spot = (of: Partial<MapSpot>): MapSpot => ({ hiddenBy: null, orphan: false, place: [0, 0], ...of }) as MapSpot;

it("names kinds and links, unknown ones too", () => {
  expect([kindsText("org"), kindsText("recipe")]).toEqual(["Organizations", "Recipes"]);
  expect([relText("supersedes"), relText("supersedes", false), relText("led_to"), relText("led_to", false)]).toEqual(["replaces", "replaced by", "led to", "led to (from there)"]);
  expect([0.5, 0.38].map(shareText)).toEqual(["half", "38%"]);
});

it("lists what is still hidden, and counts a whole kind once", () => {
  expect(hiddenNow(HIDDEN, SETTINGS, "e-nora").map(({ id }) => id)).toEqual(["e-nora", "e-atlas"]);
  expect(hiddenNow(HIDDEN, { ...SETTINGS, user: true }, "e-nora").map(({ id }) => id)).toEqual(["e-atlas"]);
  // 31 tools, one of them hidden by itself too.
  expect(hiddenCount(HIDDEN, KINDS, SETTINGS)).toBe(3 + 31);
});

describe("a found one", () => {
  it("says why it is not on the map", () => {
    expect(absentText(spot({}), "tool", false)).toBeNull();
    expect(absentText(spot({ hiddenBy: "kind", place: null }), "tool", false)).toBe("Hidden from the map with all tools");
    expect(absentText(spot({ hiddenBy: "node", place: null }), "tool", false)).toBe("Hidden from the map");
    expect(absentText(spot({ orphan: true }), null, false)).toContain("orphans are not shown");
    expect(absentText(spot({ orphan: true }), null, true)).toBeNull();
    expect(absentText(spot({ place: null }), "tool", false)).toContain("no place");
  });
  it("has its area or its pieces beside it", () => {
    expect(foundText(null, 0, spot({}), "Atlas")).toBe("Atlas");
    expect(foundText("app", 236, spot({}), null)).toBe("236 pieces");
    expect(foundText("app", 236, spot({ hiddenBy: "kind" }), null)).toBe("Hidden");
  });
});
