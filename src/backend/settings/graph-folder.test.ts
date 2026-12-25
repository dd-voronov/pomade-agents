import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_GRAPH_FOLDER, isGraphSettings, isSetGraphFolderResult } from "../../shared/graph-settings.ts";
import { openKnowledgeGraph, type KnowledgeGraph } from "../analysis/graph/graph.ts";
import { putGraph } from "../analysis/graph/test-rig.ts";
import { openRecordStore, type RecordStore } from "../records/record-store.ts";
import { createGraphFolder, readGraphFolder, withGraphFolder, type GraphFolderSetting } from "./graph-folder.ts";

let root: string;
let workspace: string;
let dataDir: string;
let records: RecordStore;
let graph: KnowledgeGraph;
let setting: GraphFolderSetting;

const file = (): string => join(dataDir, "settings.yaml");
/** Write the settings by hand until it is seen: macOS may not tell of a write right after the watching began. */
const byHand = (text: string, seen: () => void | Promise<void>): Promise<void> =>
  vi.waitFor(
    async () => {
      await writeFile(file(), text);
      await new Promise((resolve) => setTimeout(resolve, 200));
      await seen();
    },
    { timeout: 4000, interval: 20 },
  );
const make = (store: RecordStore | null): GraphFolderSetting =>
  createGraphFolder({ store, off: "No workspace.", places: { home: join(root, "home"), workspace }, dataDir, settingsPath: "Apps/pomade-agents/settings.yaml", stateOf: (folder) => graph.stateOf(folder) });

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-graph-folder-")));
  workspace = join(root, "ws");
  dataDir = join(workspace, "Apps/pomade-agents");
  await mkdir(dataDir, { recursive: true });
  records = await openRecordStore({ dataDir, now: () => new Date(), log: () => undefined });
  setting = make(records);
  graph = openKnowledgeGraph({ folder: () => setting.folder(), workspace, stateDir: join(root, "state") });
});
afterEach(async () => {
  graph.stop();
  await records.stop();
  await rm(root, { recursive: true, force: true });
});

describe("the graph's folder", () => {
  it("is the usual one while none is named, and a graph there is counted", async () => {
    // Not the folder of a graph the user may have already.
    expect(DEFAULT_GRAPH_FOLDER).toBe("Knowledge/02-Graphs/Test");
    const usual = join(workspace, DEFAULT_GRAPH_FOLDER);
    expect(await setting.read()).toEqual({ off: null, folder: { path: usual, shown: DEFAULT_GRAPH_FOLDER }, usual: true, state: "new", problem: null, signals: 0, entities: 0, links: 0 });
    await putGraph(usual);
    const now = await setting.read();
    expect(now).toMatchObject({ state: "ready", signals: 4, entities: 3, links: 10 });
    expect(isGraphSettings(now)).toBe(true);
  });

  it("is set to a graph or an empty folder, and back, the rest of the file kept", async () => {
    await records.rewriteSettings(() => "# mine\nwatch: workspace\n");
    await putGraph(join(root, "home/graph"));
    const set = await setting.set(" ~/graph/ ");
    expect(isSetGraphFolderResult(set)).toBe(true);
    expect(set).toMatchObject({ ok: true, settings: { folder: { path: join(root, "home/graph"), shown: "~/graph" }, usual: false, state: "ready" } });
    expect(await readFile(file(), "utf8")).toBe("# mine\nwatch: workspace\ngraphFolder: ~/graph\n");
    expect(await graph.state()).toMatchObject({ state: "ready", counts: { signals: 4 } });
    expect(await setting.set("Try")).toMatchObject({ ok: true, settings: { folder: { shown: "Try" }, state: "new" } });
    expect(await readdir(workspace)).toEqual(["Apps"]);
    expect(await setting.set(null)).toMatchObject({ ok: true, settings: { usual: true } });
    expect(await readFile(file(), "utf8")).toBe("# mine\nwatch: workspace\n");
  });

  it("refuses with the reason, and writes nothing", async () => {
    await putGraph(join(workspace, "Half"));
    await rm(join(workspace, "Half/edges.jsonl"));
    for (const [typed, reason] of [
      ["Half", /It has no edges\.jsonl/],
      ["Apps", /There is no graph in it, and it is not empty/],
      ["Apps/pomade-agents/graph", /It is where the app keeps its own data/],
      [join(root, "disk/graph"), /There is no folder/],
      ["a\nb", /not the path of a folder/],
    ] as const) {
      const set = await setting.set(typed);
      expect(set, typed).toEqual({ ok: false, reason: expect.stringMatching(reason) as string });
      expect(isSetGraphFolderResult(set)).toBe(true);
    }
    expect(await setting.set(null)).toMatchObject({ ok: true });
    expect(await readdir(dataDir)).not.toContain("settings.yaml");
  });

  it("is none, never the usual one, while the file cannot be read or names no folder", async () => {
    await putGraph(join(workspace, DEFAULT_GRAPH_FOLDER));
    for (const [text, problem] of [["graphFolder: [a]\n", /its graphFolder is not the path of a folder/], ["graphFolder: a\n b: {\n", /not valid YAML/]] as const) {
      await byHand(text, () => expect(records.settingsText()).toBe(text));
      const now = await setting.read();
      expect(now).toMatchObject({ off: expect.stringMatching(problem) as string, folder: null, state: "refused", problem: expect.stringMatching(/^Apps\/pomade-agents\/settings\.yaml cannot be used/) as string, signals: 0 });
      await expect(graph.write({ pieces: [] })).rejects.toThrow(problem);
      await expect(setting.set("Try")).rejects.toMatchObject({ code: "not-ready" });
      expect(await readFile(file(), "utf8")).toBe(text);
    }
    await byHand("graphFolder: Apps/pomade-agents\n", async () => expect(await setting.read()).toMatchObject({ off: null, state: "refused", problem: "Apps/pomade-agents: It is where the app keeps its own data." }));
  });

  it("cannot be named without a workspace", async () => {
    const none = make(null);
    expect(await none.read()).toMatchObject({ off: "No workspace.", folder: null, state: "refused", problem: "No workspace." });
    await expect(none.set("Try")).rejects.toMatchObject({ code: "not-ready" });
  });

  it("is read from the text and written into it", () => {
    expect([null, "", "watch: all\n", "graphFolder:\n", "graphFolder: x y\n"].map(readGraphFolder)).toEqual([null, null, null, null, "x y"].map((value) => ({ ok: true, value })));
    for (const text of ["- a\n", "graphFolder: 5\n", "graphFolder: ' '\n"]) expect(readGraphFolder(text).ok, text).toBe(false);
    expect(withGraphFolder(null, "a: b")).toBe('graphFolder: "a: b"\n');
  });
});
