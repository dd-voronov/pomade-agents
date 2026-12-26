import { describe, expect, it } from "vitest";

import { folderText, graphName, holdsText, languageProjects, languageText, limitChoices, limitText } from "./settings-model.ts";

describe("sessions per run", () => {
  it("offers the usual numbers, all that wait, and another number the settings have", () => {
    expect(limitChoices(10)).toEqual([5, 10, 20, 40, "all"]);
    expect(limitChoices("all")).toEqual([5, 10, 20, 40, "all"]);
    expect(limitChoices(25)).toEqual([5, 10, 20, 25, 40, "all"]);
    expect([limitText(25), limitText("all")]).toEqual(["At most 25", "All that wait"]);
  });
});

describe("the graph's folder", () => {
  it.each([
    ["Notes/Test", "Test graph", "Notes/Test/"],
    ["~/graphs/Main/", "Main graph", "~/graphs/Main/"],
    ["Mine/letters", "Graph", "Mine/letters/"],
    ["/", "Graph", "/"],
  ])("%s", (shown, name, text) => {
    expect([graphName(shown), folderText(shown)]).toEqual([name, text]);
  });

  it("says how much is in it", () => {
    expect([0, 1, 1234].map((signals) => holdsText({ signals }))).toEqual(["Empty", "1 piece", "1,234 pieces"]);
  });
});

describe("language", () => {
  const names = ["Garden", "Atlas", "Choir", "Bakery", "Recipes", "Films", "Tools"];
  const projects = languageProjects(names.map((name) => ({ id: name.toLowerCase(), name })));
  const text = (...off: string[]): { head: string; under: string } => languageText(projects, new Set(off));

  it("has the projects by name, and the sessions without one last", () => {
    expect(projects.map(({ name }) => name)).toEqual(["Atlas", "Bakery", "Choir", "Films", "Garden", "Recipes", "Tools", "Workspace, no project"]);
  });

  it("names the shorter list, four names at most unless there are five", () => {
    expect(text()).toEqual({ head: "On for all projects", under: "A new project is on from its first session." });
    expect(text("garden", "__workspace__")).toEqual({ head: "On for all but 2", under: "Off: Garden, Workspace" });
    expect(text("atlas", "bakery", "choir", "films").under).toBe("Off: Atlas, Bakery, Choir, Films");
    expect(text("atlas", "bakery", "choir", "films", "garden")).toEqual({ head: "On for 3 only", under: "On: Recipes, Tools, Workspace" });
    expect(text(...projects.map(({ id }) => id)).head).toBe("Off for all projects");
    const many = languageProjects(Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, name: `P${i + 10}` })));
    expect(languageText(many, new Set(["p0", "p1", "p2", "p3", "p4"])).under).toBe("Off: P10, P11, P12, P13, P14");
    expect(languageText(many, new Set(["p0", "p1", "p2", "p3", "p4", "p5"])).under).toBe("Off: P10, P11, P12, P13 and 2 more");
  });

  it("does not count a project that is gone", () => {
    expect(text("sold-boat").head).toBe("On for all projects");
  });
});
