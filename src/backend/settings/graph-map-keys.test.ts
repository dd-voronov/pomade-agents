import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openRecordStore, type RecordStore } from "../records/record-store.ts";
import { createGraphMapSetting, readGraphMapKeys, withGraphMapKeys } from "./graph-map-keys.ts";

const FIRST = { problem: null, look: "auto", hidden: [], hiddenKinds: [], user: false, orphans: false };

describe("the keys in the file's text", () => {
  it("are the usual ones while there are none", () => {
    for (const text of [null, "", "other: 1\n"]) expect(readGraphMapKeys(text)).toEqual(FIRST);
  });
  it("are read, each for itself: one that cannot be used is told and counts as absent", () => {
    expect(readGraphMapKeys("mapLook: ink\nmapHidden: [a, b, a]\nmapHiddenKinds: [tool]\nmapUser: true\nmapOrphans: true\n")).toEqual({ problem: null, look: "ink", hidden: ["a", "b"], hiddenKinds: ["tool"], user: true, orphans: true });
    expect(readGraphMapKeys("mapLook: blue\nmapHidden: a\nmapHiddenKinds: [tool]\nmapUser: yes please\n")).toEqual({
      ...FIRST,
      hiddenKinds: ["tool"],
      problem: "its mapLook is not auto, night or ink; its mapHidden is not a list of ids; its mapUser is not true or false",
    });
    expect(readGraphMapKeys("mapLook: [").problem).toContain("not valid YAML");
    expect(readGraphMapKeys("- a").problem).toBe("it is not a mapping of keys to values");
  });
  it("change in place: the user's comments and other keys stay", () => {
    const text = "# mine\nother: 1\nmapHidden:\n  - node-js # it is everywhere\n  - tool-2\n# the look\nmapLook: ink\n";
    const next = withGraphMapKeys(text, { hide: ["tool-3", "node-js"], show: ["tool-2"], look: "night", hideKinds: ["app"] });
    expect(next).toBe("# mine\nother: 1\nmapHidden:\n  - node-js # it is everywhere\n  - tool-3\n# the look\nmapLook: night\nmapHiddenKinds:\n  - app\n");
    expect(readGraphMapKeys(withGraphMapKeys(next, { show: ["node-js", "tool-3"], showKinds: ["app"], user: true }))).toEqual({ ...FIRST, look: "night", user: true });
    expect(withGraphMapKeys(null, { look: "ink" })).toBe("mapLook: ink\n");
    expect(readGraphMapKeys(withGraphMapKeys("mapHidden: 3\n", { hide: ["a"] })).hidden).toEqual(["a"]);
  });
});

describe("the settings", () => {
  let dataDir: string;
  let store: RecordStore;
  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "graph-map-keys-"));
    store = await openRecordStore({ dataDir, now: () => new Date(), log: () => undefined });
  });
  afterEach(async () => {
    await store.stop();
    await rm(dataDir, { recursive: true, force: true });
  });
  const file = (): string => join(dataDir, "settings.yaml");

  it("are written, follow the file changed by hand, and tell of a change once", async () => {
    const setting = createGraphMapSetting({ store, off: "", settingsPath: "Apps/x/settings.yaml" });
    const changed = vi.fn();
    const stop = setting.onChange(changed);
    expect(await setting.set({ hide: ["node-js"], look: "ink" })).toMatchObject({ off: null, look: "ink", hidden: ["node-js"] });
    expect(changed).toHaveBeenCalledTimes(1);
    await setting.set({ look: "ink" });
    expect(changed).toHaveBeenCalledTimes(1);
    await writeFile(file(), `${await readFile(file(), "utf8")}mapHiddenKinds: [project]\nmapOrphans: 5\n`);
    await vi.waitFor(() => expect(setting.read()).toMatchObject({ hiddenKinds: ["project"], problem: "Apps/x/settings.yaml: its mapOrphans is not true or false, so the usual is taken" }), 5000);
    expect(changed).toHaveBeenCalledTimes(2);
    stop();
  });

  it("are not written over a file that cannot be used, nor without one", async () => {
    await writeFile(file(), "a: [");
    const setting = createGraphMapSetting({ store, off: "", settingsPath: null });
    await vi.waitFor(() => expect(setting.read().off).toContain("cannot be used"), 5000);
    await expect(setting.set({ look: "ink" })).rejects.toMatchObject({ code: "not-ready" });
    expect(await readFile(file(), "utf8")).toBe("a: [");
    const none = createGraphMapSetting({ store: null, off: "No workspace.", settingsPath: null });
    expect(none.read()).toEqual({ ...FIRST, off: "No workspace." });
    await expect(none.set({ look: "ink" })).rejects.toMatchObject({ code: "not-ready" });
  });
});
