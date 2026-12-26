import { describe, expect, it } from "vitest";

import type { GraphMapSettings } from "../../../shared/graph-map.ts";
import { hideTheSame, settingsAfter } from "./map-settings.ts";

const NOW: GraphMapSettings = { look: "night", hidden: ["e-atlas"], hiddenKinds: ["tool"], user: false, orphans: false, off: null, problem: null };

describe("the settings after a pick", () => {
  it("hide and show single nodes and whole kinds, each once", () => {
    expect(settingsAfter(NOW, { hide: ["e-tuner", "e-atlas"] }, "e-nora").hidden).toEqual(["e-tuner", "e-atlas"]);
    expect(settingsAfter(NOW, { show: ["e-atlas"] }, "e-nora").hidden).toEqual([]);
    expect(settingsAfter(NOW, { hideKinds: ["app", "tool"] }, null).hiddenKinds).toEqual(["app", "tool"]);
    expect(settingsAfter(NOW, { showKinds: ["tool"] }, null).hiddenKinds).toEqual([]);
    expect(settingsAfter(NOW, { look: "ink", orphans: true }, null)).toEqual({ ...NOW, look: "ink", orphans: true });
  });
  it("know the user's own node by its switch, not by the list", () => {
    const shown = settingsAfter(NOW, { show: ["e-nora"] }, "e-nora");
    expect(shown).toMatchObject({ user: true, hidden: ["e-atlas"] });
    expect(settingsAfter(shown, { hide: ["e-nora"] }, "e-nora")).toMatchObject({ user: false, hidden: ["e-atlas"] });
  });
  it("hide the same in any order, whatever the look", () => {
    const two = { ...NOW, hidden: ["a", "b"] };
    expect(hideTheSame(two, { ...two, hidden: ["b", "a"], look: "ink", orphans: true })).toBe(true);
    expect(hideTheSame(two, { ...two, hidden: ["a"] })).toBe(false);
    expect(hideTheSame(two, { ...two, hidden: ["a", "c"] })).toBe(false);
    expect(hideTheSame(two, { ...two, user: true })).toBe(false);
  });
});
