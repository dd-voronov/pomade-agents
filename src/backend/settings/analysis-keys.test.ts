import { describe, expect, it } from "vitest";

import { createAnalysisSettings, readAnalysisKeys, withAnalysisKeys } from "./analysis-keys.ts";

describe("what a run takes by itself", () => {
  it.each([
    [null, 10, "speed", null],
    ["# nothing\n", 10, "speed", null],
    ["analysisSessions: 20\nworkAim: tokens\n", 20, "tokens", null],
    ["analysisSessions: all\n", "all", "speed", null],
    ["analysisSessions: 0\nworkAim: effort\n", 10, "effort", /analysisSessions is not a whole number from 1 to 100, or all/],
    ["workAim: money\n", 10, "speed", /workAim is none of speed, effort, tokens/],
    ["- a\n", 10, "speed", /not a mapping/],
    ["a: [\n", 10, "speed", /not valid YAML/],
  ] as const)("reads %j", (text, sessionsPerRun, aim, problem) => {
    const read = readAnalysisKeys(text);
    expect(read).toMatchObject({ sessionsPerRun, aim });
    if (problem === null) expect(read.problem).toBeNull();
    else expect(read.problem).toMatch(problem);
  });

  it("writes only what is set, the rest of the file kept", () => {
    expect(withAnalysisKeys("# mine\nwatch: workspace # here\n", { sessionsPerRun: 5 })).toBe("# mine\nwatch: workspace # here\nanalysisSessions: 5\n");
    expect(withAnalysisKeys("analysisSessions: 5 # few\n", { aim: "effort" })).toBe("analysisSessions: 5 # few\nworkAim: effort\n");
    expect(withAnalysisKeys(null, { aim: "effort" })).toBe("workAim: effort\n");
  });

  it("cannot be set without a workspace, and says so", async () => {
    const settings = createAnalysisSettings({ store: null, off: "No workspace.", settingsPath: null });
    expect(settings.read()).toEqual({ sessionsPerRun: 10, aim: "speed", off: "No workspace." });
    await expect(settings.set({ aim: "tokens" })).rejects.toMatchObject({ code: "not-ready" });
  });
});
