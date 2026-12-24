import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openRecordStore, type RecordStore } from "../records/record-store.ts";
import { expandFolder, readSessionKeys, shownFolder } from "./session-keys.ts";
import { startSessionSettings, type SessionSettingsStore } from "./session-settings.ts";

const SOON = { timeout: 4000, interval: 20 };
const CLAUDE = "0c073000-0000-4000-8000-000000000011.jsonl";
const CODEX = "rollout-2026-12-01T10-00-00-019a7c3e-5b2d-7f10-8c4e-000000000011.jsonl";

let root: string;
let home: string;
let workspace: string;
let dataDir: string;
let copies: string;
let records: RecordStore;
let settings: SessionSettingsStore;

const file = (): string => join(dataDir, "settings.yaml");
const put = async (path: string, content = "{}\n"): Promise<void> => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
};
const open = async (): Promise<SessionSettingsStore> => {
  records = await openRecordStore({ dataDir, now: () => new Date(), log: () => undefined });
  settings = startSessionSettings({
    store: records,
    off: "No workspace.",
    places: { home, workspace },
    agentFolders: () => Promise.resolve([join(home, ".claude/projects"), join(home, ".codex/sessions"), join(workspace, "Agents/libra/projects")]),
    copies,
    settingsPath: "Apps/pomade-agents/settings.yaml",
  });
  return settings;
};
const close = async (): Promise<void> => {
  settings.stop();
  await records.stop();
};

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-session-settings-")));
  home = join(root, "home");
  workspace = join(root, "ws");
  dataDir = join(workspace, "Apps/pomade-agents");
  copies = join(dataDir, "transcripts");
  await put(join(home, ".claude/projects/-w", CLAUDE));
  await mkdir(dataDir, { recursive: true });
});

afterEach(async () => {
  await close();
  await rm(root, { recursive: true, force: true });
});

describe("the archive's switch", () => {
  it.each<[string, string | null]>([
    ["there is no file", null],
    ["the file is empty", ""],
    ["the file does not name it", "watch: all\n"],
    ["it is empty", "archive:\n"],
    ["it says false", "archive: false\n"],
    ["it says yes, which is a word in YAML", "archive: yes\n"],
    ["it is the word true in quotes", 'archive: "true"\n'],
    ["it is a number", "archive: 1\n"],
    ["it is a mapping", "archive: { on: true }\n"],
    ["the file is no YAML", "archive: true\n  x: [\n"],
    ["the file is a list", "- archive: true\n"],
    ["another key of this page is broken", "archive: true\nwatch: some\n"],
    ["a time of the app's is broken", "archive: true\nadoptedAt: soon\n"],
  ])("is off when %s", async (_what, text) => {
    if (text !== null) await writeFile(file(), text);
    expect((await open()).archive()).toBe(false);
  });

  it("is on when the file says true, and off again the moment the file breaks or goes", async () => {
    await writeFile(file(), "archive: true\nwatch: workspace\n");
    await open();
    expect(settings.archive()).toBe(true);
    await writeFile(file(), "archive: true\nwatch: workspace\n - x");
    await vi.waitFor(() => expect(settings.off()).toContain("cannot be used"), SOON);
    // What is watched stays: a slip of a hand edit moves no session.
    expect([settings.archive(), settings.watch()]).toEqual([false, "workspace"]);
    await expect(settings.setArchive(true)).rejects.toThrow("cannot be used");
    expect(await readFile(file(), "utf8")).toContain(" - x");
    await writeFile(file(), "archive: true\n");
    await vi.waitFor(() => expect(settings.archive()).toBe(true), SOON);
    await rm(file());
    await vi.waitFor(() => expect(settings.archive()).toBe(false), SOON);
  });

  it("is off without app data", async () => {
    await open();
    const none = startSessionSettings({ store: null, off: "No workspace.", places: { home, workspace: null }, agentFolders: () => Promise.resolve([]), copies: null, settingsPath: null });
    expect([none.archive(), none.off()]).toEqual([false, "No workspace."]);
    await expect(none.setArchive(true)).rejects.toThrow("No workspace.");
  });
});

describe("what is written", () => {
  it("keeps the file's other keys and comments, and tells the listeners once it can be read back", async () => {
    await writeFile(file(), "# mine\nskillFolders:\n  - Knowledge/_skills # shared\n");
    await open();
    let told = 0;
    settings.onChange(() => (told += 1));
    await settings.setWatch("workspace");
    await settings.setArchive(true);
    expect(await readFile(file(), "utf8")).toBe("# mine\nskillFolders:\n  - Knowledge/_skills # shared\nwatch: workspace\narchive: true\n");
    expect([settings.watch(), settings.archive(), told]).toEqual(["workspace", true, 2]);
  });

  it("refuses entries it cannot read", () => {
    for (const text of ["transcriptFolders: x\n", "transcriptFolders: [x]\n", "transcriptFolders: [{ path: a }]\n", "transcriptFolders: [{ path: a, provider: gemini }]\n"]) expect(readSessionKeys(text).ok).toBe(false);
  });

  it("names folders by the workspace and the home, and reads them back", () => {
    const places = { home: "/Users/me", workspace: "/Users/me/ws" };
    for (const [path, shown] of [["/Users/me/ws/old", "old"], ["/Users/me/old", "~/old"], ["/Volumes/Old Mac/projects", "/Volumes/Old Mac/projects"]] as const) {
      expect(shownFolder(path, places)).toBe(shown);
      expect(expandFolder(shown, places)).toBe(path);
    }
    expect(expandFolder(" ~/old/ ", places)).toBe("/Users/me/old");
    expect(expandFolder("old/../other", places)).toBe("/Users/me/ws/other");
    expect(expandFolder("~", places)).toBe("/Users/me");
    expect(expandFolder(" ", places)).toBeNull();
    expect(expandFolder("old", { home: null, workspace: null })).toBeNull();
  });
});

describe("adding a folder of transcripts", () => {
  it("takes one of Claude Code's or Codex's by what is in it, wherever it is, and takes it off again", async () => {
    await put(join(home, "old-laptop/projects/-work", CLAUDE));
    await put(join(root, "disk/sessions/2026/12/01", CODEX));
    await put(join(workspace, "Imports/flat", CODEX));
    await open();
    await expect(settings.addFolder("~/old-laptop/projects")).resolves.toEqual({ ok: true, path: join(home, "old-laptop/projects") });
    await expect(settings.addFolder(`${root}/disk/sessions/`)).resolves.toMatchObject({ ok: true });
    await expect(settings.addFolder("Imports/flat")).resolves.toMatchObject({ ok: true });
    expect(settings.folders()).toEqual([
      { path: join(home, "old-laptop/projects"), provider: "claude-code" },
      { path: join(root, "disk/sessions"), provider: "codex" },
      { path: join(workspace, "Imports/flat"), provider: "codex" },
    ]);
    expect(await readFile(file(), "utf8")).toContain("path: ~/old-laptop/projects\n");
    // An unplugged disk stays on the list.
    await rm(join(root, "disk"), { recursive: true });
    await expect(settings.removeFolder(join(home, "old-laptop/projects"))).resolves.toBe(true);
    await expect(settings.removeFolder(join(home, "old-laptop/projects"))).resolves.toBe(false);
    expect(settings.folders()).toHaveLength(2);
  });

  it("refuses with a plain reason, and writes nothing", async () => {
    await put(join(root, "a-file"));
    await put(join(root, "empty/readme.md"));
    await put(join(root, "fake/-w", CLAUDE), "not json");
    await put(join(root, "both/-w", CLAUDE));
    await put(join(root, "both", CODEX));
    await put(join(root, "claude-dir/projects/-w", CLAUDE));
    await put(join(root, "locked/-w", CLAUDE));
    await put(join(root, "mine/projects/-w", CLAUDE));
    await put(join(copies, "x/-w", CLAUDE));
    await symlink(join(home, ".claude/projects"), join(root, "link"));
    await chmod(join(root, "locked"), 0o000);
    await open();
    await settings.addFolder(join(root, "mine/projects"));
    const before = await readFile(file(), "utf8");
    try {
      for (const [folder, reason] of [
        ["", "It is not the path of a folder."],
        [join(root, "nowhere"), "There is no such folder."],
        [join(root, "a-file"), "It is not a folder."],
        [join(root, "a-file/below"), "There is no such folder."],
        [join(root, "locked"), "The app may not read it."],
        [join(root, "empty"), "There are no transcripts of Claude Code or Codex in it."],
        [join(root, "fake"), "There are no transcripts of Claude Code or Codex in it."],
        [join(root, "both"), "It holds transcripts of both Claude Code and Codex: add the folder of each."],
        [join(root, "claude-dir"), "Its transcripts are in its folder projects: add that one."],
        [join(home, ".claude/projects"), "It is read already, as ~/.claude/projects."],
        [join(root, "link"), "It is read already, as ~/.claude/projects."],
        [join(home, ".claude/projects/-w"), "It is inside ~/.claude/projects, which is read already."],
        [join(home, ".claude"), "It holds ~/.claude/projects, which is read already."],
        [join(root, "mine/projects"), `It is read already, as ${root}/mine/projects.`],
        [join(root, "mine"), `It holds ${root}/mine/projects, which is read already.`],
        [copies, "It is where the app keeps its own copies."],
        [join(copies, "x"), "It is where the app keeps its own copies."],
        [dataDir, "It holds the app’s own copies of transcripts."],
      ] as const) {
        await expect(settings.addFolder(folder), folder).resolves.toEqual({ ok: false, reason });
      }
    } finally {
      await chmod(join(root, "locked"), 0o700);
    }
    expect(await readFile(file(), "utf8")).toBe(before);
  });
});
