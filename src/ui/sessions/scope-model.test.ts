import { describe, expect, it } from "vitest";

import { ALL_SESSIONS } from "../core/sessions-project.ts";
import { scopeLabel, scopeOptions } from "./scope-model.ts";

const projects = (many: number): { id: string; name: string }[] => Array.from({ length: many }, (_, i) => ({ id: `p${i + 1}`, name: `Project ${i + 1}` }));
const labels = (many: number, query: string): string[] => scopeOptions(projects(many), query).found.map(({ label }) => label);

describe("the choice of whose sessions to list", () => {
  it("has all projects, then each, then what is of none", () => {
    expect(scopeOptions(projects(1), "")).toEqual({
      searched: false,
      all: { id: ALL_SESSIONS, label: "All projects" },
      found: [
        { id: "p1", label: "Project 1" },
        { id: "__workspace__", label: "Workspace (no project)" },
      ],
    });
  });

  it("is searched when there are many", () => {
    expect([11, 12].map((many) => scopeOptions(projects(many), "").searched)).toEqual([false, true]);
    expect(labels(12, "work")).toEqual(["Workspace (no project)"]);
    expect(labels(12, "project 12")).toEqual(["Project 12"]);
    expect(labels(12, "nope")).toEqual([]);
    expect(scopeOptions(projects(12), "project").all).toBeNull();
  });

  it("is named, by the tab's own project before the projects are read", () => {
    const own = { id: "alpha", name: "Alpha" };
    const names = new Map([["alpha", "Alpha, renamed"]]);
    expect(scopeLabel("alpha", new Map(), own)).toBe("Alpha");
    expect(scopeLabel("alpha", names, own)).toBe("Alpha, renamed");
    expect(scopeLabel("gone", names, own)).toBe("gone");
    expect(scopeLabel(ALL_SESSIONS, names, own)).toBe("All projects");
    expect(scopeLabel("__workspace__", names, own)).toBe("Workspace (no project)");
  });
});
