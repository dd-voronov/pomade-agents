import { mkdtemp, mkdir, readFile, rm, symlink, writeFile, lstat, stat, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ModelWriteError, readModelConfig, writeModelConfig, type ModelChange } from "./model-config.ts";

let dir = "";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "model-config-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const SETTINGS = '{\n    "permissions": { "allow": [] },\n    "model": "opus"\n}\n';
const settingsOf = (): Promise<string> => readFile(join(dir, "settings.json"), "utf8");

describe("readModelConfig", () => {
  it("reads Claude Code's settings.json and Codex's config.toml", async () => {
    await writeFile(join(dir, "settings.json"), '{"model": "sonnet", "modelSettings": {"sonnet": {"effortLevel": "low"}}}');
    await writeFile(join(dir, "config.toml"), 'model = "gpt-5"\nmodel_reasoning_effort = "high"\n[x]\nmodel = "no"\n');
    expect(await readModelConfig("claude", dir)).toEqual({ provider: "claude", file: join(dir, "settings.json"), exists: true, problem: null, model: "sonnet", effort: "low", writable: true });
    expect(await readModelConfig("codex", dir)).toEqual({ provider: "codex", file: join(dir, "config.toml"), exists: true, problem: null, model: "gpt-5", effort: "high", writable: false });
  });

  it("a missing settings.json is writable and sets nothing", async () => {
    expect(await readModelConfig("claude", dir)).toMatchObject({ exists: false, problem: null, model: null, effort: null, writable: true });
  });

  it("a settings.json that is not a JSON object is reported and not writable", async () => {
    await writeFile(join(dir, "settings.json"), '{ "model": "opus", }');
    expect(await readModelConfig("claude", dir)).toMatchObject({ exists: true, problem: expect.stringMatching(/^it is not valid JSON/) as unknown, model: null, writable: false });
  });
});

describe("writeModelConfig", () => {
  it("changes only the keys given, the rest of the file byte for byte", async () => {
    await writeFile(join(dir, "settings.json"), SETTINGS);
    expect(await writeModelConfig("claude", dir, { effort: "high" })).toMatchObject({ model: "opus", effort: "high" });
    const entry = '    "modelSettings": {\n        "opus": {\n            "effortLevel": "high"\n        }\n    }\n}\n';
    expect(await settingsOf()).toBe(`{\n    "permissions": { "allow": [] },\n    "model": "opus",\n${entry}`);
    expect(await writeModelConfig("claude", dir, { model: null })).toMatchObject({ model: null, effort: null });
    expect(await settingsOf()).toBe(`{\n    "permissions": { "allow": [] },\n${entry}`);
  });

  it("creates a missing file with just the keys set, and writes nothing to remove a key from none", async () => {
    await writeModelConfig("claude", dir, { model: null });
    await expect(lstat(join(dir, "settings.json"))).rejects.toMatchObject({ code: "ENOENT" });
    await writeModelConfig("claude", dir, { model: "haiku" });
    expect(await settingsOf()).toBe('{\n  "model": "haiku"\n}\n');
  });

  it("never writes over a file that is not a JSON object", async () => {
    await writeFile(join(dir, "settings.json"), "[1]\n");
    await expect(writeModelConfig("claude", dir, { effort: "low" })).rejects.toMatchObject({ kind: "unusable" });
    expect(await settingsOf()).toBe("[1]\n");
  });

  it("refuses Codex", async () => {
    await expect(writeModelConfig("codex", dir, { model: "x" })).rejects.toBeInstanceOf(ModelWriteError);
  });

  it("writes through a symlinked settings.json, which stays a symlink, and keeps the file's mode", async () => {
    const real = join(dir, "dotfiles");
    await mkdir(real);
    await writeFile(join(real, "settings.json"), SETTINGS);
    await chmod(join(real, "settings.json"), 0o600);
    await symlink(join(real, "settings.json"), join(dir, "settings.json"));
    await writeModelConfig("claude", dir, { model: "sonnet" });
    expect((await lstat(join(dir, "settings.json"))).isSymbolicLink()).toBe(true);
    expect(await readFile(join(real, "settings.json"), "utf8")).toBe(SETTINGS.replace('"opus"', '"sonnet"'));
    expect((await stat(join(real, "settings.json"))).mode & 0o777).toBe(0o600);
  });

  it("runs writes to one file one after another, each from the file as it is then", async () => {
    await writeFile(join(dir, "settings.json"), SETTINGS);
    await Promise.all([writeModelConfig("claude", dir, { effort: "low" }), writeModelConfig("claude", dir, { model: "haiku" }), writeModelConfig("claude", dir, { effort: "xhigh" })]);
    expect(JSON.parse(await settingsOf())).toEqual({ permissions: { allow: [] }, model: "haiku", modelSettings: { opus: { effortLevel: "low" }, haiku: { effortLevel: "xhigh" } } });
  });

  const write = async (settings: unknown, change: ModelChange): Promise<unknown> => {
    await writeFile(join(dir, "settings.json"), JSON.stringify(settings));
    await writeModelConfig("claude", dir, change);
    return JSON.parse(await settingsOf());
  };

  it("an effort given with a model is the new model's, and the old one keeps its own", async () => {
    expect(await write({ model: "opus", modelSettings: { opus: { effortLevel: "low" } } }, { model: "sonnet", effort: "high" })).toEqual({
      model: "sonnet",
      modelSettings: { opus: { effortLevel: "low" }, sonnet: { effortLevel: "high" } },
    });
  });

  it("writes into the entry that wins, whatever its fields, and never the top-level key", async () => {
    const both = { model: "opus[1m]", effortLevel: "low", modelSettings: { opus: { effortLevel: "low" }, "claude-opus-5-6": { autoCompactWindow: 200000 } } };
    expect(await write(both, { effort: "high" })).toEqual({ ...both, modelSettings: { ...both.modelSettings, "claude-opus-5-6": { autoCompactWindow: 200000, effortLevel: "high" } } });
    expect(await write({ model: "claude-opus-4-8[1m]", effortLevel: "low" }, { effort: "high" })).toEqual({ model: "claude-opus-4-8[1m]", effortLevel: "low", modelSettings: { "claude-opus-4-8": { effortLevel: "high" } } });
  });

  it("null removes the level from every entry that counts, and no other", async () => {
    const settings = { model: "opus", effortLevel: "low", modelSettings: { opus: { effortLevel: "low" }, "claude-opus-5-6": { maxEffortLevel: "high", effortLevel: "low" }, sonnet: { effortLevel: "low" }, haiku: {} } };
    expect(await write(settings, { effort: null })).toEqual({ model: "opus", effortLevel: "low", modelSettings: { "claude-opus-5-6": { maxEffortLevel: "high" }, sonnet: { effortLevel: "low" }, haiku: {} } });
  });

  it("refuses an effort with no default model, and removes none", async () => {
    await writeFile(join(dir, "settings.json"), '{"modelSettings":{"opus":{"effortLevel":"low"}}}');
    await expect(writeModelConfig("claude", dir, { effort: "low" })).rejects.toMatchObject({ kind: "no-model" });
    await expect(writeModelConfig("claude", dir, { model: null, effort: "low" })).rejects.toMatchObject({ kind: "no-model" });
    await writeModelConfig("claude", dir, { effort: null });
    expect(await settingsOf()).toBe('{"modelSettings":{"opus":{"effortLevel":"low"}}}');
  });

  it.each([
    ['{"model":"opus","modelSettings":[]}', '"modelSettings" is not a JSON object'],
    ['{"model":"opus","modelSettings":null}', '"modelSettings" is not a JSON object'],
    ['{"model":"opus","modelSettings":{"opus":"high"}}', 'the entry "opus" of its "modelSettings" is not a JSON object'],
  ])("never writes an effort over %s; the model can still change", async (source, reason) => {
    await writeFile(join(dir, "settings.json"), source);
    for (const effort of ["low", null]) await expect(writeModelConfig("claude", dir, { effort })).rejects.toMatchObject({ kind: "unusable", message: expect.stringContaining(reason) as unknown });
    await expect(writeModelConfig("claude", dir, { model: "opus[1m]", effort: "low" })).rejects.toMatchObject({ kind: "unusable" });
    expect(await settingsOf()).toBe(source);
    await writeModelConfig("claude", dir, { model: "haiku" });
    expect(await settingsOf()).toBe(source.replace('"model":"opus"', '"model":"haiku"'));
  });
});
