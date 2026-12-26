import { describe, expect, it } from "vitest";

import { FIRST_MODELS } from "../../shared/analysis-models.ts";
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

  it.each([
    [null, 4, {}, null],
    ["analysisAgents: 2\nanalysisModels:\n  lead: opus\n  extract: haiku\n", 2, { lead: "opus", extract: "haiku" }, null],
    ["analysisModels:\n  extract: gpt\n  review: sonnet\n", 4, { review: "sonnet" }, "its analysisModels.extract is none of sonnet, opus, haiku"],
    ["analysisModels:\n  reading: opus\n", 4, {}, "its analysisModels names reading, which is none of lead, extract, review, merge, language, suggest"],
    ["analysisModels: opus\nanalysisAgents: 0\n", 4, {}, "its analysisAgents is not a whole number from 1 to 10; its analysisModels is not a mapping of steps to models"],
    ["analysisModels:\n", 4, {}, null],
  ] as const)("reads the agents and their models of %j", (text, agents, models, problem) => {
    expect(readAnalysisKeys(text)).toMatchObject({ agents, models: { ...FIRST_MODELS, ...models }, problem });
  });

  it("writes only what is set, the rest of the file kept", () => {
    expect(withAnalysisKeys("# mine\nwatch: workspace # here\n", { sessionsPerRun: 5 })).toBe("# mine\nwatch: workspace # here\nanalysisSessions: 5\n");
    expect(withAnalysisKeys("analysisSessions: 5 # few\n", { aim: "effort" })).toBe("analysisSessions: 5 # few\nworkAim: effort\n");
    expect(withAnalysisKeys(null, { aim: "effort" })).toBe("workAim: effort\n");
    expect(withAnalysisKeys("analysisModels:\n  lead: opus # careful\n", { models: { extract: "opus" }, agents: 2 })).toBe("analysisModels:\n  lead: opus # careful\n  extract: opus\nanalysisAgents: 2\n");
    expect(withAnalysisKeys("analysisModels: opus\n", { models: { lead: "opus" } })).toBe("analysisModels:\n  lead: opus\n");
  });

  it("cannot be set without a workspace, and says so", async () => {
    const settings = createAnalysisSettings({ store: null, off: "No workspace.", settingsPath: null });
    expect(settings.read()).toEqual({ sessionsPerRun: 10, aim: "speed", agents: 4, models: FIRST_MODELS, off: "No workspace." });
    await expect(settings.set({ aim: "tokens" })).rejects.toMatchObject({ code: "not-ready" });
  });
});
