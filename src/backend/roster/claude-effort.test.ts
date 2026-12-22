import { describe, expect, it } from "vitest";

import { LEVEL_MODELS } from "../../shared/model-choice.ts";
import { CLAUDE_ALIASES } from "../../shared/model-choices.ts";
import { claudeEffort, effortEntries } from "./claude-effort.ts";

const at = (effortLevel: string) => ({ effortLevel });

describe("claudeEffort", () => {
  it.each<[string, string | null, Record<string, unknown>, string | null]>([
    ["a top-level level is not read by the newest models", "opus", at("low"), null],
    ["the alias's entry", "opus", { modelSettings: { opus: at("low") } }, "low"],
    ["the full name's entry for the alias", "opus", { modelSettings: { "claude-opus-5-6": at("low") } }, "low"],
    ["the full name's entry wins", "opus", { modelSettings: { opus: at("low"), "claude-opus-5-6": at("high") } }, "high"],
    ["the full name's entry wins in the other order", "opus", { modelSettings: { "claude-opus-5-6": at("high"), opus: at("low") } }, "high"],
    ["another version's entry", "opus", { modelSettings: { "claude-opus-5-5": at("low") } }, null],
    ["a [1m] model, the alias's entry", "opus[1m]", { modelSettings: { opus: at("low") } }, "low"],
    ["the full name, the alias's entry", "claude-opus-5-6", { modelSettings: { opus: at("low") } }, "low"],
    ["an older version, the alias's entry", "claude-opus-5-5", { modelSettings: { opus: at("low") } }, null],
    ["an older model reads the top level", "claude-opus-4-8", at("low"), "low"],
    ["an older model's own entry comes before the top level", "claude-opus-4-8[1m]", { ...at("low"), modelSettings: { "claude-opus-4-8": at("high") } }, "high"],
    ["an entry named with [1m]", "claude-opus-4-8[1m]", { modelSettings: { "claude-opus-4-8[1m]": at("low") } }, "low"],
    ["an older model's entry with no level leaves the top level", "claude-opus-4-8", { ...at("low"), modelSettings: { "claude-opus-4-8": { autoCompactWindow: 200000 } } }, "low"],
    ["the full name's entry with no level leaves the alias's", "opus", { modelSettings: { opus: at("low"), "claude-opus-5-6": { autoCompactWindow: 200000 } } }, "low"],
    ["a release date makes no difference", "claude-haiku-4-5-20251001", { modelSettings: { "claude-haiku-4-5": at("low") } }, "low"],
    ["the first versions that keep their own", "claude-opus-5-5", at("low"), null],
    ["the version before them", "claude-fable-5-1", at("low"), "low"],
    ["a major version alone", "claude-opus-5", at("low"), "low"],
    ["the oldest names", "claude-3-7-sonnet-20250219", at("low"), "low"],
    ["a newer version than the app knows", "claude-opus-6", at("low"), null],
    ["a name that cannot be placed: its own entry", "my-gateway/model", { ...at("low"), modelSettings: { "my-gateway/model": at("high") } }, "high"],
    ["a name that cannot be placed: not the top level", "my-gateway/model", at("low"), null],
    ["no default model", null, { ...at("low"), modelSettings: { opus: at("low") } }, null],
    ["a level Claude Code does not take", "opus", { modelSettings: { opus: at("max") } }, null],
    ["entries that are not objects", "opus", { modelSettings: { opus: "low" } }, null],
    ["modelSettings that is not an object", "opus", { modelSettings: ["low"] }, null],
    ["a name every object has", "constructor", { modelSettings: {} }, null],
    ["the alias moved to a version the file has an entry for", "opus", { modelSettings: { opus: at("low"), "claude-opus-5-6": at("medium"), "claude-opus-5-10": at("high") } }, "high"],
    ["then the version it stood for has its own entry alone", "claude-opus-5-6", { modelSettings: { opus: at("low"), "claude-opus-5-10": at("high") } }, null],
  ])("%s", (_name, model, settings, level) => {
    expect(claudeEffort(settings, model)).toBe(level);
  });

  it("each alias shares its entry with the full name it stands for", () => {
    for (const alias of LEVEL_MODELS) {
      expect(claudeEffort({ modelSettings: { [CLAUDE_ALIASES[alias]]: at("low") } }, alias)).toBe("low");
      expect(claudeEffort({ modelSettings: { [alias]: at("low") } }, CLAUDE_ALIASES[alias])).toBe("low");
    }
  });
});

describe("effortEntries", () => {
  it("names the entries that count, the winning one first, and the key of a new one", () => {
    expect(effortEntries({}, "opus[1m]")).toEqual({ counting: [], newKey: "opus" });
    expect(effortEntries({ modelSettings: { "opus[1m]": {}, opus: {}, sonnet: {}, "claude-opus-5-6": {} } }, "opus")).toEqual({ counting: ["claude-opus-5-6", "opus", "opus[1m]"], newKey: "opus" });
  });
});
