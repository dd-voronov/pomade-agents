// The records share their folder with the agents' folders of transcript copies: those are passed over, and writing copies
// makes the records' watch read nothing.

import { appendFile, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { openCopyStore } from "../copies/copy-store.ts";
import { originalsOf } from "../copies/originals.ts";
import { SESSIONS_FOLDER, openRecordStore, type RecordStore } from "./record-store.ts";

/** The records read and the folders of records listed. */
const looked = vi.hoisted((): string[] => []);
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  return {
    ...real,
    readFile: (path: string, ...rest: unknown[]) => {
      if (path.endsWith(".yaml")) looked.push(path);
      return (real.readFile as (...args: unknown[]) => Promise<unknown>)(path, ...rest);
    },
    readdir: (path: string, ...rest: unknown[]) => {
      // The copies list the folder with its entries' kinds, the records without.
      if (rest.length === 0 && path.endsWith(`/${SESSIONS_FOLDER}`)) looked.push(path);
      return (real.readdir as (...args: unknown[]) => Promise<unknown>)(path, ...rest);
    },
  };
});

const ID = "0c078000-0000-4000-8000-000000000011";
let root: string;
let records: RecordStore | null = null;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-beside-")));
});
afterEach(async () => {
  await records?.stop();
  records = null;
  await rm(root, { recursive: true, force: true });
});

it("passes over the agents' folders, at the start and while copies are written into them", async () => {
  const dataDir = join(root, "data");
  const sessions = join(dataDir, SESSIONS_FOLDER);
  const project = join(root, "home/.claude/projects/-work");
  await mkdir(project, { recursive: true });
  const transcript = join(project, `${ID}.jsonl`);
  await writeFile(transcript, "{}\n");
  const copies = openCopyStore({ folder: sessions, now: () => new Date(), log: () => undefined });
  const write = async (agent: string): Promise<void> => {
    await appendFile(transcript, "{}\n");
    const originals = await originalsOf({ id: ID, provider: "claude-code", agent, transcript }, []);
    if (originals === null) throw new Error("no original");
    expect(await copies.write(originals, "latest", new AbortController().signal)).toBe("copied");
  };
  await write("claude");
  await writeFile(join(sessions, "a.yaml"), "id: a\nprovider: codex\nagent: codex\nstatus: active\n");

  const logged: string[] = [];
  records = await openRecordStore({ dataDir, now: () => new Date(), log: (text) => logged.push(text) });
  expect(records.get("a")?.value?.agent).toBe("codex");
  expect(records.get(ID)).toBeUndefined();
  // What the watch still tells of the files above, and the second read of what was just read.
  await new Promise((resolve) => setTimeout(resolve, 1200));

  looked.length = 0;
  for (const agent of ["claude", "claude-libra", "codex", "claude-libra"]) await write(agent);
  await new Promise((resolve) => setTimeout(resolve, 900));
  expect(looked).toEqual([]);
  expect(logged).toEqual([]);

  // The watch is awake.
  await writeFile(join(sessions, "b.yaml"), "id: b\nprovider: codex\nagent: codex\nstatus: active\n");
  await vi.waitFor(() => expect(records?.get("b")?.value?.id).toBe("b"));
  expect(looked).not.toEqual([]);
});
