// A folder per agent, one copy per session: where copies go, how they move, how two become one, and that nothing is lost on the way,
// whoever is killed and whoever else is at work.

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { appendFile, link, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { snapshotFolder } from "../../../harness/sandbox.ts";
import { OTHER_FOLDER, folderNameOf } from "./agent-folders.ts";
import { archivePath, prepareStore } from "./copy-file.ts";
import { openCopyStore, type CopyStore, type Take } from "./copy-store.ts";
import { originalsOf } from "./originals.ts";

const ID = "0c078000-0000-4000-8000-000000000001";
const OTHER = "0c078000-0000-4000-8000-000000000002";
const go = new AbortController().signal;

let root: string;
let sessions: string;
let project: string;
let copies: CopyStore;
let logged: string[];
let ended: number;

const open = (folder = sessions): CopyStore => openCopyStore({ folder, now: () => new Date(), log: (text) => logged.push(text) });

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), "pa-agent-folders-"));
  sessions = join(root, "ws/Apps/pomade-agents/sessions");
  project = join(root, "home/.claude/projects/-work-quizlab");
  await mkdir(project, { recursive: true });
  logged = [];
  copies = open();
  const child = promisify(execFile)(process.execPath, ["-e", ""]);
  ended = child.child.pid ?? 0;
  await child;
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const line = (text: string): string => `${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`;
const transcriptOf = (id = ID): string => join(project, `${id}.jsonl`);
const put = async (path: string, content: string): Promise<string> => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  return path;
};
const helper = (name: string, id = ID): string => join(project, id, "subagents", `agent-${name}.jsonl`);
const session = async (id = ID): Promise<void> => {
  await put(transcriptOf(id), line("Build the quiz import"));
  await put(helper("a1", id), line("Look for the parser"));
};

const writeInto = async (store: CopyStore, agent: string | null, id = ID, take: Take = "latest") => {
  const originals = await originalsOf({ id, provider: "claude-code", agent: agent ?? "", transcript: transcriptOf(id) }, []);
  if (originals === null) throw new Error("no original");
  return store.write({ ...originals, agent }, take, go);
};
const write = (agent: string | null, id = ID) => writeInto(copies, agent, id);

/** Every file in the agents' folders but `.gitignore`. */
const inFolders = async (): Promise<string[]> => Object.keys(await snapshotFolder(sessions)).filter((path) => !path.endsWith(".gitignore")).sort();
const one = (agent: string, id = ID): string[] => [`${agent}/${id}.json`, `${agent}/${id}.tar.gz`];
/** What the session's copy holds, by file name. */
const holds = async (store = copies, id = ID): Promise<Record<string, string>> => {
  const read: Record<string, string> = {};
  await store.read(id, async (file, content) => {
    const pieces: Buffer[] = [];
    for await (const piece of content) pieces.push(piece);
    read[basename(file.path)] = Buffer.concat(pieces).toString("utf8");
  });
  return read;
};
/** A copy of the session as it is on disk now, in `agent`'s folder, whatever other copies there are. */
const second = async (agent: string): Promise<void> => {
  const elsewhere = join(root, `apart-${agent}`);
  await writeInto(open(elsewhere), agent);
  await prepareStore(join(sessions, agent));
  for (const name of [`${ID}.json`, `${ID}.tar.gz`]) await rename(join(elsewhere, agent, name), join(sessions, agent, name));
};

describe("the folder of an agent", () => {
  it.each([
    ["claude", "claude"],
    ["claude-libra", "claude-libra"],
    ["Quiz_Coach.2", "Quiz_Coach.2"],
    [null, OTHER_FOLDER],
    ["", OTHER_FOLDER],
    [".", OTHER_FOLDER],
    ["..", OTHER_FOLDER],
    ["../../evil", OTHER_FOLDER],
    ["/etc", OTHER_FOLDER],
    ["a/b", OTHER_FOLDER],
    ["a\0b", OTHER_FOLDER],
    [".git", OTHER_FOLDER],
    ["quiz coach", OTHER_FOLDER],
    ["_other", OTHER_FOLDER],
    ["x".repeat(129), OTHER_FOLDER],
    // The folder would pass for a record.
    ["quiz.yaml", OTHER_FOLDER],
    ["quiz.YAML", OTHER_FOLDER],
  ])("of %j is %s", async (agent, name) => {
    expect(folderNameOf(agent)).toBe(name);
    await session();
    const outside = await snapshotFolder(root);
    await write(agent);
    expect(await inFolders()).toEqual(one(name));
    expect((await copies.get(ID))?.agentFolder).toBe(name);
    const now = Object.entries(await snapshotFolder(root)).filter(([path]) => !path.startsWith("ws/Apps/pomade-agents/sessions/"));
    expect(Object.fromEntries(now)).toEqual(outside);
  });

  it("is the user's alone and out of git, the folder it is in and the records are not", async () => {
    await session();
    await write("claude");
    await write("claude-libra", ID);
    await writeFile(join(sessions, `${ID}.yaml`), "id: x\n");
    const mode = async (path: string): Promise<number> => (await stat(path)).mode & 0o777;
    const plain = join(root, "plain");
    await mkdir(plain);
    expect(await mode(sessions)).toBe(await mode(plain));
    for (const agent of ["claude", "claude-libra"]) expect(await mode(join(sessions, agent))).toBe(0o700);
    for (const path of await inFolders()) if (path.includes("/")) expect(await mode(join(sessions, path)), path).toBe(0o600);
    const git = async (...args: string[]): Promise<string> => (await promisify(execFile)("git", ["-C", join(root, "ws"), ...args])).stdout;
    await git("init", "-q");
    expect(await git("status", "--porcelain", "-uall")).toBe(`?? Apps/pomade-agents/sessions/${ID}.yaml\n`);
  });

  it("is never a symlink's target or a file's place", async () => {
    await session();
    await mkdir(join(root, "outside"));
    await mkdir(sessions, { recursive: true });
    await symlink(join(root, "outside"), join(sessions, "claude"));
    await expect(write("claude")).rejects.toThrow("is not a folder");
    expect(await readdir(join(root, "outside"))).toEqual([]);
    await writeFile(join(sessions, "codex"), "");
    await expect(write("codex")).rejects.toThrow("is not a folder");
    expect(await copies.get(ID)).toBeNull();
  });

  it("is one for names that differ in case only", async () => {
    await session();
    await write("claude");
    await write("Claude");
    await copies.place(ID, "CLAUDE", go);
    expect(await inFolders()).toEqual(one("claude"));
    expect(await holds()).toMatchObject({ [`${ID}.jsonl`]: line("Build the quiz import") });
  });
});

describe("a session whose agent changes", () => {
  it("takes its copy along, whole, whether it changed since or its originals are gone", async () => {
    await session();
    await write("claude");
    const before = await holds();
    const heard: string[] = [];
    copies.onWrite((id) => heard.push(id));
    expect(await write("claude-libra")).toBe("unchanged");
    expect(await inFolders()).toEqual(one("claude-libra"));
    expect(await holds()).toEqual(before);

    await rm(project, { recursive: true });
    await copies.place(ID, "codex", go);
    expect(await inFolders()).toEqual(one("codex"));
    expect(await holds()).toEqual(before);
    // It holds what it held.
    expect(heard).toEqual([]);
    await copies.putBack(ID);
    expect(await inFolders()).toEqual(one("codex"));

    await appendFile(transcriptOf(), line("One more"));
    expect(await write("claude")).toBe("copied");
    expect(await inFolders()).toEqual(one("claude"));
    expect(Object.keys(await holds())).toEqual(Object.keys(before));
  });

  it("keeps the copy where it is while the agent is not known, and a session without one gets none", async () => {
    await session();
    await write("claude");
    await copies.place(ID, null, go);
    expect(await write(null)).toBe("unchanged");
    expect(await inFolders()).toEqual(one("claude"));
    await copies.place(OTHER, "claude", go);
    expect(await inFolders()).toEqual(one("claude"));
  });

  it("has its copy made without what a kill left of the way: at every step the next one finishes", async () => {
    await session();
    await write("claude");
    const before = await holds();
    const [from, to] = [join(sessions, "claude"), join(sessions, "codex")];
    await prepareStore(to);
    const steps: (() => Promise<unknown>)[] = [
      () => link(join(from, `${ID}.json`), join(to, `${ID}.json`)),
      () => link(archivePath(from, ID), archivePath(to, ID)),
      () => rename(archivePath(from, ID), join(from, `.pomade-agents-away.${ended}.0a0b0c.${ID}`)),
    ];
    for (let killed = 1; killed <= steps.length; killed += 1) {
      const sound = join(root, `sound-${killed}`);
      await rename(sessions, sound);
      await promisify(execFile)("cp", ["-Rp", sound, sessions]);
      for (const step of steps.slice(0, killed)) await step();
      // As it was left, the copy is there, once.
      const next = open();
      expect((await next.list()).map(({ id }) => id)).toEqual([ID]);
      expect(await holds(next)).toEqual(before);
      await next.place(ID, "codex", go);
      expect(await inFolders(), `killed after ${killed}`).toEqual(one("codex"));
      expect(await holds(next)).toEqual(before);
      await rm(sessions, { recursive: true });
      await rename(sound, sessions);
    }
  });

  it("gets back what a process that ended was taking away, when nothing else has it", async () => {
    await session();
    await write("claude");
    const from = join(sessions, "claude");
    await rename(archivePath(from, ID), join(from, `.pomade-agents-away.${ended}.0a0b0c.${ID}`));
    const next = open();
    await next.place(ID, "claude", go);
    expect(await inFolders()).toEqual(one("claude"));
  });
});

describe("a session with copies in two agents' folders", () => {
  /** One in `claude` with a sub-agent the other lacks, and a later one in `codex` with a longer transcript and a sub-agent of its own. */
  const two = async (): Promise<void> => {
    await session();
    await write("claude");
    await rm(helper("a1"));
    await put(helper("b2"), line("Check the cards"));
    await appendFile(transcriptOf(), line("One more"));
    await second("codex");
    expect(await inFolders()).toEqual([...one("claude"), ...one("codex")]);
  };
  const both = {
    [`${ID}.jsonl`]: line("Build the quiz import") + line("One more"),
    "agent-a1.jsonl": line("Look for the parser"),
    "agent-b2.jsonl": line("Check the cards"),
  };

  it("is listed and read once, from the one with the longer transcript, and nothing is written for that", async () => {
    await two();
    const before = await snapshotFolder(sessions);
    expect((await copies.list()).map(({ id, agentFolder }) => [id, agentFolder])).toEqual([[ID, "codex"]]);
    const { known, unsure } = await copies.glance();
    expect([known.map(({ files }) => files.length), unsure]).toEqual([[2], []]);
    expect(Object.keys(await holds())).toEqual([`${ID}.jsonl`, "agent-b2.jsonl"]);
    expect(await snapshotFolder(sessions)).toEqual(before);
  });

  it.each(["claude", "codex", "claude-libra"])("ends up with one that holds all of both, in the folder of %s", async (agent) => {
    await two();
    const heard: string[] = [];
    copies.onWrite((id) => heard.push(id));
    await copies.place(ID, agent, go);
    expect(await inFolders()).toEqual(one(agent));
    expect(await holds()).toEqual(both);
    expect(heard).toEqual([ID]);
  });

  it("does so before the next copy and before it is put back", async () => {
    await two();
    await write("claude");
    expect(await inFolders()).toEqual(one("claude"));
    expect(await holds()).toEqual(both);
    await second("codex");
    await rm(project, { recursive: true });
    await copies.putBack(ID);
    expect(await readFile(helper("a1"), "utf8")).toBe(both["agent-a1.jsonl"]);
  });

  it("keeps what cannot go into one, under a name of its own", async () => {
    await session();
    await put(join(project, ID, "tool-results/listing.txt"), "a\n");
    await write("claude");
    await writeFile(transcriptOf(), line("Another beginning, and a longer one"));
    await put(join(project, ID, "tool-results/listing.txt"), "b\n");
    await second("codex");
    const [ours, theirs] = [await readFile(archivePath(join(sessions, "claude"), ID)), line("Another beginning, and a longer one")];
    await copies.place(ID, "claude", go);
    const files = await inFolders();
    const aside = files.filter((path) => path.includes(".other-"));
    expect(aside).toHaveLength(1);
    expect(files.filter((path) => !aside.includes(path))).toEqual(one("claude"));
    expect(await readFile(join(sessions, aside[0] ?? ""))).toEqual(ours);
    expect(await holds()).toMatchObject({ [`${ID}.jsonl`]: theirs, "listing.txt": "b\n" });
    expect(logged.join("\n")).toContain("had two copies that differ");
    // It stays there, and is no copy.
    await copies.place(ID, "claude", go);
    expect(await inFolders()).toEqual(files);
    expect(await copies.list()).toHaveLength(1);
  });

  it("takes in one that was being taken away when another came into its place", async () => {
    await session();
    await write("claude");
    const place = archivePath(join(sessions, "claude"), ID);
    await rename(place, join(sessions, "claude", `.pomade-agents-away.${ended}.0a0b0c.${ID}`));
    await rm(join(project, ID), { recursive: true });
    await appendFile(transcriptOf(), line("One more"));
    const apart = join(root, "apart");
    await writeInto(open(apart), "claude");
    await rename(archivePath(join(apart, "claude"), ID), place);
    await open().place(ID, "claude", go);
    expect(await inFolders()).toEqual(one("claude"));
    expect(await holds()).toEqual({ [`${ID}.jsonl`]: line("Build the quiz import") + line("One more"), "agent-a1.jsonl": line("Look for the parser") });
  });

  it("goes by the sound one when the other is damaged, which is kept", async () => {
    await two();
    const damaged = archivePath(join(sessions, "codex"), ID);
    await writeFile(damaged, (await readFile(damaged)).subarray(0, 200));
    await copies.place(ID, "codex", go);
    const files = await inFolders();
    expect(files.filter((path) => path.includes(".damaged-"))).toHaveLength(1);
    expect(files.filter((path) => !path.includes(".damaged-"))).toEqual(one("codex"));
    expect(Object.keys(await holds())).toEqual([`${ID}.jsonl`, "agent-a1.jsonl"]);
  });
});

describe("a copy that another process has to do with", () => {
  it("is made again from what is there by then, not written over", async () => {
    await session();
    await write("claude");
    await appendFile(transcriptOf(), line("One more"));
    const originals = await originalsOf({ id: ID, provider: "claude-code", agent: "claude", transcript: transcriptOf() }, []);
    if (originals === null) throw new Error("no original");
    let meanwhile: (() => Promise<unknown>) | null = async () => {
      // The other one saw a sub-agent this one did not.
      await put(helper("c3"), line("Seen by one only"));
      await writeInto(open(), "codex");
      await rm(helper("c3"));
    };
    const files = originals.files.map((file) => ({
      ...file,
      content: async function* () {
        const act = meanwhile;
        meanwhile = null;
        await act?.();
        yield* file.content();
      },
    }));
    expect(await copies.write({ ...originals, files }, "latest", go)).toMatch(/copied|unchanged/);
    expect(await inFolders()).toEqual(one("claude"));
    expect(await holds()).toMatchObject({ [`${ID}.jsonl`]: line("Build the quiz import") + line("One more"), "agent-c3.jsonl": line("Seen by one only") });
  });

  it("is seen where it is written, in folders that are new too, once, and not when it only moves", async () => {
    const heard: string[] = [];
    await session();
    await session(OTHER);
    const unfollow = await copies.follow(10);
    copies.onWrite((id) => heard.push(id));
    const elsewhere = open();
    try {
      await writeInto(elsewhere, "claude");
      await vi.waitFor(() => expect(heard).toEqual([ID]));
      await writeInto(elsewhere, "quiz-coach", OTHER);
      await vi.waitFor(() => expect(heard).toEqual([ID, OTHER]));
      await elsewhere.place(ID, "claude-libra", go);
      await appendFile(transcriptOf(OTHER), line("One more"));
      await writeInto(elsewhere, "quiz-coach", OTHER);
      await vi.waitFor(() => expect(heard).toEqual([ID, OTHER, OTHER]));
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(heard).toEqual([ID, OTHER, OTHER]);
    } finally {
      unfollow();
    }
  });

  it("loses nothing while processes that do not agree on the agent write it, and are killed", { timeout: 60_000 }, async () => {
    await session();
    await put(join(project, ID, "tool-results/big.txt"), "The answers, at length. ".repeat(20_000));
    await write("claude");
    const before = await holds();
    // Only the copy has these from now on.
    await rm(join(project, ID), { recursive: true });

    const agents = ["claude", "codex", "claude-libra"];
    const script = join(import.meta.dirname, "killed-copying.ts");
    const running = new Set<ChildProcess>();
    let rounds = 0;
    const problems: string[] = [];
    const start = (agent: string): ChildProcess => {
      const child = spawn(process.execPath, [script, sessions, agent, transcriptOf()], { stdio: ["ignore", "pipe", "pipe"] });
      running.add(child);
      child.on("exit", () => running.delete(child));
      child.stdout.on("data", (dots: Buffer) => (rounds += dots.length));
      child.stderr.on("data", (text: Buffer) => problems.push(text.toString("utf8")));
      return child;
    };
    const kill = async (child: ChildProcess): Promise<void> => {
      child.kill("SIGKILL");
      await vi.waitFor(() => expect(running.has(child)).toBe(false));
    };
    try {
      for (let round = 0; round < 8; round += 1) {
        const children = agents.map(start);
        const enough = rounds + 6;
        await vi.waitFor(() => expect(rounds).toBeGreaterThan(enough), { timeout: 15_000, interval: 5 });
        await appendFile(transcriptOf(), line(`Round ${round}`));
        await new Promise((resolve) => setTimeout(resolve, 17 * round));
        for (const child of children) await kill(child);
        const next = open();
        await next.place(ID, null, go);
        const now = await holds(next);
        for (const [name, text] of Object.entries(before)) expect(now[name]?.startsWith(text), `${name} after round ${round}`).toBe(true);
      }
    } finally {
      for (const child of running) child.kill("SIGKILL");
    }
    expect(problems).toEqual([]);
    const last = open();
    await writeInto(last, "claude");
    expect((await inFolders()).filter((path) => !path.includes(".other-"))).toEqual(one("claude"));
    expect(await holds(last)).toEqual({ ...before, [`${ID}.jsonl`]: await readFile(transcriptOf(), "utf8") });
  });
});
