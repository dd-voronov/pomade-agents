import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

import { openRecordStore, type RecordStore } from "../records/record-store.ts";
import { createLanguageProjects, readLanguageOff, type LanguageProjects } from "./language-projects.ts";

let dataDir: string;
let records: RecordStore;
let setting: LanguageProjects;
const file = (): string => join(dataDir, "settings.yaml");
const make = (store: RecordStore | null): LanguageProjects => createLanguageProjects({ store, off: "No workspace.", settingsPath: "Apps/pomade-agents/settings.yaml" });
const open = async (): Promise<void> => {
  records = await openRecordStore({ dataDir, now: () => new Date(), log: () => undefined });
  setting = make(records);
};
/** The app starts with this file. */
const put = async (text: string): Promise<void> => {
  await records.stop();
  await writeFile(file(), text);
  await open();
};

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "pa-language-"));
  await mkdir(dataDir, { recursive: true });
  await open();
});
afterEach(async () => {
  await records.stop();
  await rm(dataDir, { recursive: true, force: true });
});

it("is on for all until a project is switched off, sessions without one by the Workspace's id, the rest of the file kept", async () => {
  await put("# mine\nwatch: workspace\n");
  expect([setting.read(), setting.offFor("alpha"), setting.offFor(null)]).toEqual([{ off: null, switchedOff: [] }, null, null]);
  await setting.set(["alpha"], false);
  expect(await setting.set(["__workspace__"], false)).toEqual({ off: null, switchedOff: ["alpha", "__workspace__"] });
  expect(await readFile(file(), "utf8")).toBe("# mine\nwatch: workspace\nlanguageOff:\n  - alpha\n  - __workspace__\n");
  expect([setting.offFor("alpha"), setting.offFor(null), setting.offFor("beta")]).toEqual(["it is switched off for the project alpha (Settings)", "it is switched off for sessions without a project (Settings)", null]);
  await setting.set(["alpha"], true);
  await setting.set(["beta"], true);
  await setting.set(["__workspace__"], true);
  expect(await readFile(file(), "utf8")).toBe("# mine\nwatch: workspace\n");
});

it("changes several in one write, and changes that come together one after another", async () => {
  await put("watch: workspace\n");
  expect(await setting.set(["alpha", "beta", "gamma"], false)).toEqual({ off: null, switchedOff: ["alpha", "beta", "gamma"] });
  const [, , last] = await Promise.all([setting.set(["alpha", "beta"], true), setting.set(["beta", "delta"], false), setting.set(["delta"], true)]);
  expect(last).toEqual({ off: null, switchedOff: ["gamma", "beta"] });
  // One that cannot be written stops none after it.
  await writeFile(file(), "a: [\n");
  await expect(setting.set(["alpha"], false)).rejects.toThrow("cannot be used");
  await writeFile(file(), "languageOff: [gamma]\n");
  await expect.poll(() => setting.read()).toEqual({ off: null, switchedOff: ["gamma"] });
  expect(await setting.set(["alpha"], false)).toEqual({ off: null, switchedOff: ["gamma", "alpha"] });
});

it.each(["languageOff: alpha\n", "languageOff: [1]\n", "a: [\n"])("reads no session while the file cannot say which are off: %j", async (text) => {
  await put(text);
  expect(readLanguageOff(text).ok).toBe(false);
  expect(setting.offFor("beta")).toContain("Apps/pomade-agents/settings.yaml cannot be used");
  await expect(setting.set(["beta"], false)).rejects.toMatchObject({ code: "not-ready" });
  expect(await readFile(file(), "utf8")).toBe(text);
});

it("says why there is none without app data", async () => {
  expect(make(null).read()).toEqual({ off: "No workspace.", switchedOff: [] });
  await expect(make(null).set(["beta"], false)).rejects.toMatchObject({ code: "not-ready" });
});
