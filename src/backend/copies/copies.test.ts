import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { appendFile, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, truncate, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { snapshotFolder } from "../../../harness/sandbox.ts";
import type { SessionProvider, SessionSummary } from "../../shared/sessions.ts";
import { summaryOf } from "../stores/test-helpers.ts";
import { archivePath, temporaryName } from "./copy-file.ts";
import { createBringBack } from "./bring-back.ts";
import { openCopyStore, type CopyStore } from "./copy-store.ts";
import { startCopying, type Copying, type CopyingOptions } from "./copying.ts";
import { parseCsv, takeIn } from "./harvester.ts";
import { originalsOf } from "./originals.ts";

const ID = "0c069000-0000-4000-8000-000000000001";
const OTHER = "0c069000-0000-4000-8000-000000000002";
const CODEX = "019a7c3e-5b2d-7f10-8c4e-000000000069";
const go = new AbortController().signal;

let root: string;
let claude: string;
let project: string;
/** The folder the agents' folders are in, and the built-in Claude Code's in it. */
let sessions: string;
let folder: string;
let copies: CopyStore;
let logged: string[];
/** The process id of a process that has ended. */
let ended: number;

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), "pa-copies-"));
  claude = join(root, "home/.claude/projects");
  project = join(claude, "-work-quizlab");
  sessions = join(root, "sessions");
  folder = join(sessions, "claude");
  await mkdir(project, { recursive: true });
  logged = [];
  copies = openCopyStore({ folder: sessions, now: () => new Date(), log: (line) => logged.push(line) });
  const child = promisify(execFile)(process.execPath, ["-e", ""]);
  ended = child.child.pid ?? 0;
  await child;
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const line = (text: string): string => `${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`;
const transcriptOf = (id: string): string => join(project, `${id}.jsonl`);

async function put(path: string, content: string | Buffer): Promise<string> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  return path;
}

/** A Claude Code session with a sub-agent, its facts, a nested one, and a long tool result. */
async function session(id = ID): Promise<string> {
  await put(transcriptOf(id), line("Build the quiz import") + line("Now its tests"));
  await put(join(project, id, "subagents/agent-a1.jsonl"), line("Look for the parser"));
  await put(join(project, id, "subagents/agent-a1.meta.json"), "{}");
  await put(join(project, id, "subagents/workflows", "w".repeat(110), "agent-b2.jsonl"), line("Ein größerer Schritt"));
  await put(join(project, id, "tool-results/résumé.txt"), "");
  await put(join(project, id, "tool-results/photo.bin"), randomBytes(700_001));
  return transcriptOf(id);
}

const write = async (transcript: string, id = ID, provider: SessionProvider = "claude-code", subAgents: string[] = []) => {
  const originals = await originalsOf({ id, provider, agent: provider === "codex" ? "codex" : "claude", transcript }, subAgents);
  if (originals === null) throw new Error("no original");
  return copies.write(originals, "latest", go);
};

const contents = async (id = ID): Promise<Record<string, string>> => {
  const read: Record<string, string> = {};
  await copies.read(id, async (file, content) => {
    const hash = createHash("sha256");
    for await (const chunk of content) hash.update(chunk);
    read[file.path] = hash.digest("hex");
  });
  return Object.fromEntries(Object.entries(read).sort(([a], [b]) => a.localeCompare(b)));
};
const inFolder = async (): Promise<string[]> => (await readdir(folder)).sort();
const mode = async (path: string): Promise<string> => ((await stat(path)).mode & 0o777).toString(8);

describe("a session's copy", () => {
  it("holds every file of the session, and says so without being unpacked", async () => {
    const source = await session();
    expect(await write(source)).toBe("copied");
    const originals = await snapshotFolder(claude);
    expect(await contents()).toEqual(originals);
    const copy = await copies.get(ID);
    expect(copy).toMatchObject({ id: ID, provider: "claude-code", source, sourceThere: true, agentFolder: "claude", archive: { size: (await stat(archivePath(folder, ID))).size } });
    expect(copy?.files.map(({ path, sha256 }) => [path, sha256]).sort()).toEqual(Object.entries(originals).sort());
    expect(copy?.files[0]).toMatchObject({ path: `-work-quizlab/${ID}.jsonl`, size: (await stat(source)).size, mtimeMs: (await stat(source)).mtimeMs });
    expect(Date.parse(copy?.copiedAt ?? "")).toBeGreaterThan(Date.now() - 60_000);
    expect(await copies.list()).toEqual([copy]);
    expect(await inFolder()).toEqual([".gitignore", `${ID}.json`, `${ID}.tar.gz`]);
  });

  it("unpacks with tar", async () => {
    await write(await session());
    const out = join(root, "out");
    await mkdir(out);
    await promisify(execFile)("tar", ["-xzf", archivePath(folder, ID), "-C", out]);
    const { "copy.json": about, ...files } = await snapshotFolder(out);
    expect(about).toBeDefined();
    // The disk may give accented names back in another normal form.
    const composed = (all: Record<string, string>) => Object.fromEntries(Object.entries(all).map(([path, hash]) => [path.normalize("NFC"), hash]));
    expect(composed(files)).toEqual(composed(await snapshotFolder(claude)));
  });

  it("is private and out of git", async () => {
    await mkdir(folder, { recursive: true, mode: 0o755 });
    await write(await session());
    expect(await mode(folder)).toBe("700");
    for (const name of await inFolder()) expect(await mode(join(folder, name))).toBe("600");
    expect(await readFile(join(folder, ".gitignore"), "utf8")).toBe("*\n");
  });

  it("is written again, whole, only when the session changed", async () => {
    const source = await session();
    await write(source);
    const before = await stat(archivePath(folder, ID));
    expect(await write(source)).toBe("unchanged");
    expect((await stat(archivePath(folder, ID))).ino).toBe(before.ino);
    await appendFile(source, line("One more"));
    await put(join(project, ID, "subagents/agent-c3.jsonl"), line("Another"));
    expect(await write(source)).toBe("copied");
    expect(await contents()).toEqual(await snapshotFolder(claude));
  });

  it("copies up to what was there when it began, while the transcript goes on", async () => {
    const source = await session();
    const originals = await originalsOf({ id: ID, provider: "claude-code", agent: "claude", transcript: source }, []);
    const { size } = await stat(source);
    await appendFile(source, line("Written meanwhile"));
    if (originals === null) throw new Error("no original");
    expect(await copies.write(originals, "latest", go)).toBe("copied");
    expect((await copies.get(ID))?.files[0]?.size).toBe(size);
    expect(await write(source)).toBe("copied");
    expect(await contents()).toEqual(await snapshotFolder(claude));
  });

  it("keeps a transcript that shrank and files that are gone, beside what is new", async () => {
    const source = await session();
    await write(source);
    const before = await contents();
    await truncate(source, 10);
    expect(await write(source)).toBe("kept");
    await rm(join(project, ID, "subagents"), { recursive: true });
    expect(await write(source)).toBe("kept");
    expect(await contents()).toEqual(before);
    await put(join(project, ID, "tool-results/new.txt"), "new");
    expect(await write(source)).toBe("copied");
    const after = await contents();
    expect(after).toMatchObject(before);
    expect(Object.keys(after)).toHaveLength(Object.keys(before).length + 1);
    expect((await copies.get(ID))?.files[0]?.path).toBe(`-work-quizlab/${ID}.jsonl`);
  });

  it("stays when the original is gone, and says it is", async () => {
    const source = await session();
    await write(source);
    await rm(source);
    expect(await originalsOf({ id: ID, provider: "claude-code", agent: "claude", transcript: source }, [])).toBeNull();
    expect(await copies.get(ID)).toMatchObject({ source, sourceThere: false });
  });

  it("follows a session that moved to another folder, never to a shorter transcript", async () => {
    const source = await session();
    await write(source);
    const before = await contents();
    await rename(project, join(claude, "-work-moved"));
    const moved = join(claude, "-work-moved", `${ID}.jsonl`);
    await rm(join(claude, "-work-moved", ID, "subagents"), { recursive: true });
    await truncate(moved, 5);
    expect(await write(moved)).toBe("kept");
    expect((await copies.get(ID))?.source).toBe(source);
    await writeFile(moved, line("Build the quiz import") + line("Now its tests") + line("Moved"));
    expect(await write(moved)).toBe("copied");
    expect((await copies.get(ID))?.source).toBe(moved);
    expect(Object.keys(await contents())).toEqual(Object.keys(before).map((path) => path.replace("quizlab", "moved")));
  });

  it("holds the rollouts of a Codex session's sub-agents", async () => {
    const rollouts = join(root, "home/.codex/sessions");
    const source = await put(join(rollouts, `2026/11/12/rollout-2026-11-12T11-00-00-${CODEX}.jsonl`), line("Sort the cards"));
    const helper = await put(join(rollouts, "2026/11/13/rollout-2026-11-13T00-01-00-019a7c3e-5b2d-7f10-8c4e-00000000006a.jsonl"), line("Look"));
    await write(source, CODEX, "codex", [helper]);
    expect(await contents(CODEX)).toEqual(await snapshotFolder(rollouts));
    await rm(join(rollouts, "2026"), { recursive: true });
    expect((await copies.putBack(CODEX)).written.sort()).toEqual([source, helper]);
  });
});

describe("a write that fails", () => {
  it("leaves the copy before it, and no temporary file", async () => {
    const source = await session();
    await write(source);
    const before = await snapshotFolder(folder);
    await appendFile(source, line("One more"));
    const originals = await originalsOf({ id: ID, provider: "claude-code", agent: "claude", transcript: source }, []);
    if (originals === null) throw new Error("no original");
    // It shrinks between the look at it and the read.
    await truncate(source, 10);
    await expect(copies.write(originals, "latest", go)).rejects.toThrow("became shorter while it was read");
    const ending = new AbortController();
    ending.abort();
    await writeFile(source, line("Longer than ever before").repeat(9));
    const again = await originalsOf({ id: ID, provider: "claude-code", agent: "claude", transcript: source }, []);
    if (again === null) throw new Error("no original");
    await expect(copies.write(again, "latest", ending.signal)).rejects.toThrow();
    expect(await snapshotFolder(folder)).toEqual(before);
  });

  it("does not count when it does not unpack to what was read", async () => {
    const source = await session();
    await write(source);
    const before = await snapshotFolder(folder);
    const originals = await originalsOf({ id: ID, provider: "claude-code", agent: "claude", transcript: source }, []);
    const [first, ...others] = originals?.files ?? [];
    if (originals === null || first === undefined) throw new Error("no original");
    const size = 20_000_000;
    // The bytes change after they were read, while they are being compressed.
    const content = async function* (): AsyncGenerator<Buffer> {
      const bytes = randomBytes(size);
      setImmediate(() => bytes.fill(0));
      yield await Promise.resolve(bytes);
    };
    await expect(copies.write({ ...originals, files: [{ ...first, size, content }, ...others] }, "latest", go)).rejects.toThrow("did not come out as it was read");
    expect(await snapshotFolder(folder)).toEqual(before);
  });

  it("removes what a process that ended left, not what a running one writes", async () => {
    const left = temporaryName().replace(String(process.pid), String(ended));
    const others = temporaryName();
    for (const name of [left, others]) await put(join(folder, name), "half");
    await write(await session());
    expect(await inFolder()).toEqual([".gitignore", ID + ".json", ID + ".tar.gz", others].sort());
  });

  it("makes the facts again from the archive when they are lost or of another one", async () => {
    const source = await session();
    await write(source);
    const facts = join(folder, `${ID}.json`);
    const [before, old] = [await copies.get(ID), await readFile(facts, "utf8")];
    await rm(facts);
    expect(await copies.get(ID)).toEqual(before);
    await appendFile(source, line("One more"));
    await write(source);
    await writeFile(facts, old);
    expect((await copies.get(ID))?.files[0]?.size).toBe((await stat(source)).size);
    expect(await write(source)).toBe("unchanged");
  });

  it("puts a damaged copy aside and makes a new one", async () => {
    const source = await session();
    await write(source);
    await session(OTHER);
    await write(transcriptOf(OTHER), OTHER);
    const archive = archivePath(folder, ID);
    await truncate(archive, 3000);
    expect((await copies.list()).map(({ id }) => id)).toEqual([OTHER]);
    expect(logged.join("\n")).toContain(`the copy of ${ID} is damaged`);
    await expect(copies.putBack(ID)).rejects.toThrow("is damaged");
    expect(await write(source)).toBe("copied");
    expect((await inFolder()).filter((name) => name.startsWith(`${ID}.tar.gz.damaged-`))).toHaveLength(1);
    expect((await copies.list()).map(({ id }) => id)).toEqual([ID, OTHER]);
  });
});

describe("what is held", () => {
  it("is known without unpacking, but for a copy whose facts are lost", async () => {
    for (const id of [ID, OTHER]) await write(await session(id), id);
    expect((await copies.glance()).known.map(({ id }) => id)).toEqual([ID, OTHER]);
    await rm(join(folder, `${ID}.json`));
    const { known, unsure } = await copies.glance();
    expect([known.map(({ id }) => id), unsure]).toEqual([[OTHER], [ID]]);
    await copies.get(ID);
    expect((await copies.glance()).unsure).toEqual([]);
  });

  it("is told of when a copy was written, not when there was nothing to write", async () => {
    const heard: string[] = [];
    const off = copies.onWrite((id) => heard.push(id));
    const source = await session();
    for (let i = 0; i < 2; i += 1) await write(source);
    expect(heard).toEqual([ID]);
    off();
    await appendFile(source, line("One more"));
    await write(source);
    expect(heard).toEqual([ID]);
  });

  it("is read only as far as what is wanted of it", async () => {
    const source = await session();
    await write(source);
    const wanted = `-work-quizlab/${ID}.jsonl`;
    // The archive's end is gone: only a read past what is wanted meets that.
    await truncate(archivePath(folder, ID), (await stat(archivePath(folder, ID))).size - 100_000);
    const facts = JSON.parse(await readFile(join(folder, `${ID}.json`), "utf8")) as { archive: unknown };
    const { size, mtimeMs } = await stat(archivePath(folder, ID));
    await writeFile(join(folder, `${ID}.json`), JSON.stringify({ ...facts, archive: { size, mtimeMs } }));
    const seen: string[] = [];
    const read = async (only?: ReadonlySet<string>): Promise<boolean> =>
      copies.read(ID, async (file, content) => {
        let bytes = 0;
        for await (const chunk of content) bytes += chunk.length;
        seen.push(`${file.path} ${bytes}`);
      }, only);
    expect(await read(new Set([wanted]))).toBe(true);
    expect(seen).toEqual([`${wanted} ${(await stat(source)).size}`]);
    await expect(read()).rejects.toThrow("is damaged");
  });
});

describe("putting back", () => {
  it("does not make the next copy, which keeps the time the original was written", async () => {
    const source = await session();
    await utimes(source, new Date("2026-05-01"), new Date("2026-05-01"));
    await write(source);
    await rm(project, { recursive: true });
    await copies.putBack(ID);
    expect(await write(source)).toBe("unchanged");
    await put(join(project, ID, "subagents/agent-c3.jsonl"), line("Another"));
    expect(await write(source)).toBe("copied");
    expect((await copies.get(ID))?.files[0]?.mtimeMs).toBe(Date.parse("2026-05-01"));
    // The same size, but not the same.
    await writeFile(source, line("Build the quiz export") + line("Now its tests"));
    expect(await write(source)).toBe("copied");
    expect(await contents()).toEqual(await snapshotFolder(claude));
  });

  it("writes every file as it was, with the time of now", async () => {
    const source = await session();
    await utimes(source, new Date("2026-05-01"), new Date("2026-05-01"));
    const before = await snapshotFolder(claude);
    await write(source);
    await rm(project, { recursive: true });
    const began = Date.now() - 1000;
    const { written, there } = await copies.putBack(ID);
    expect(there).toEqual([]);
    expect(written).toHaveLength(Object.keys(before).length);
    expect(written.at(-1)).toBe(source);
    expect(await snapshotFolder(claude)).toEqual(before);
    for (const path of written) {
      expect((await stat(path)).mtimeMs).toBeGreaterThan(began);
      expect(await mode(path)).toBe("600");
    }
  });

  it("never writes over a file that is there", async () => {
    const source = await session();
    await write(source);
    await rm(join(project, ID, "subagents"), { recursive: true });
    await writeFile(source, "mine\n");
    const { written, there } = await copies.putBack(ID);
    expect(await readFile(source, "utf8")).toBe("mine\n");
    expect(there).toContain(source);
    expect(written).toHaveLength(3);
  });

  it("writes nothing when the copy is damaged, the agent's folder is gone or there is no copy", async () => {
    const source = await session();
    await write(source);
    await rm(project, { recursive: true });
    const facts = join(folder, `${ID}.json`);
    const sound = await readFile(facts, "utf8");
    // The last file's bytes are not what the facts say was copied.
    const last = (JSON.parse(sound) as { files: { sha256: string }[] }).files.at(-1)?.sha256 ?? "";
    await writeFile(facts, sound.replace(last, "0".repeat(64)));
    await expect(copies.putBack(ID)).rejects.toThrow("is not what was copied");
    expect(await snapshotFolder(claude)).toEqual({});
    await writeFile(facts, sound);
    await rm(join(root, "home/.claude"), { recursive: true });
    await expect(copies.putBack(ID)).rejects.toThrow("where the session was, is gone");
    await expect(copies.putBack(OTHER)).rejects.toThrow("there is no copy");
    expect(await copies.read(OTHER, () => Promise.resolve())).toBe(false);
  });
});

describe("before a resume", () => {
  const bringBack = (known?: string) => createBringBack(copies, () => (known === undefined ? undefined : { ...summaryOf("claude-code", "", ID), transcript: known }), (l) => logged.push(l));

  it("puts the files back once, however often it is asked", async () => {
    const source = await session();
    const before = await snapshotFolder(claude);
    await write(source);
    await rm(project, { recursive: true });
    await Promise.all([bringBack(source)(ID), bringBack(source)(ID), bringBack()(ID)]);
    expect(await snapshotFolder(claude)).toEqual(before);
    expect(logged).toEqual([`transcripts: ${ID} put back, 6 files`]);
  });

  it("leaves a session alone whose transcript is there, where its copy says or elsewhere, and one without a copy", async () => {
    const source = await session();
    await write(source);
    await rm(join(project, ID), { recursive: true });
    await bringBack(source)(ID);
    const elsewhere = await put(join(claude, "-work-quiz", `${ID}.jsonl`), line("Moved"));
    await rm(source);
    const before = await snapshotFolder(claude);
    await bringBack(elsewhere)(ID);
    await bringBack()(OTHER);
    await createBringBack(null, () => undefined, () => undefined)(ID);
    expect(await snapshotFolder(claude)).toEqual(before);
  });

  it("says in plain words why it cannot", async () => {
    const source = await session();
    await write(source);
    await rm(project, { recursive: true });
    await promisify(execFile)("chmod", ["500", claude]);
    await expect(bringBack(source)(ID)).rejects.toMatchObject({ code: "io-error", message: expect.stringMatching(/^Its files could not be put back: the app may not write there — EACCES/) as string });
    await promisify(execFile)("chmod", ["700", claude]);
    await truncate(archivePath(folder, ID), 1000);
    await expect(bringBack(source)(ID)).rejects.toMatchObject({ message: expect.stringMatching(/^Its files could not be put back: their copy is damaged — /) as string });
    expect(await snapshotFolder(claude)).toEqual({});
    await write(await session(OTHER), OTHER);
    await rm(join(root, "home/.claude"), { recursive: true });
    await expect(bringBack(source)(OTHER)).rejects.toMatchObject({ message: expect.stringMatching(/^Its files could not be put back: the agent’s folder is gone — /) as string });
  });
});

describe("a session of a folder the user added", () => {
  it("is not resumed, and nothing is written into the folder", async () => {
    const source = await session();
    await write(source);
    await rm(project, { recursive: true });
    const summary = { ...summaryOf("claude-code", "", ID), transcript: source, fromCopy: true, addedFolder: claude };
    await expect(createBringBack(copies, () => summary, () => undefined)(ID)).rejects.toMatchObject({ code: "not-ready", message: expect.stringContaining("a folder you added") as string });
    expect(await snapshotFolder(claude)).toEqual({});
  });
});

describe("rounds", () => {
  let copying: Copying | null = null;
  /** Called with each line the rounds log. */
  let heard: (line: string) => void = () => {};
  afterEach(async () => {
    heard = () => {};
    await copying?.stop();
    copying = null;
  });

  const start = (transcripts: () => string[], options: Partial<CopyingOptions> = {}): Copying => {
    const summaries = (): SessionSummary[] => transcripts().map((transcript) => ({ ...summaryOf("claude-code", "", transcript.slice(-42, -6)), transcript }));
    copying = startCopying({
      sessions: { answer: () => ({ epoch: "e", revision: 1, full: true, summaries: summaries(), removed: [], indexing: false }), subAgentsOf: () => [], rootOf: () => null, filled: Promise.resolve() },
      copies,
      wanted: () => true,
      now: () => new Date(),
      log: (l) => {
        logged.push(l);
        heard(l);
      },
      ...options,
    });
    return copying;
  };

  /** The next line with this text: a round tells what it did when it is through, however long its files took. */
  const told = (text: string): Promise<void> =>
    new Promise((resolve) => {
      heard = (l) => {
        if (l.includes(text)) resolve();
      };
    });

  it("copies every session at the start and what changed when the next round is due", async () => {
    const source = await session();
    let clock = Date.parse("2026-11-12T10:00:00Z");
    const first = told("1 sessions copied");
    start(() => [source], { now: () => new Date(clock), lookMs: 5 });
    await first;
    await appendFile(source, line("One more"));
    clock += 59 * 60_000;
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect((await copies.get(ID))?.files[0]?.size).toBeLessThan((await stat(source)).size);
    const second = told("1 sessions copied");
    clock += 60_000;
    await second;
    expect((await copies.get(ID))?.files[0]?.size).toBe((await stat(source)).size);
  });

  it("gives no copy to a session the rule leaves out, and one at once to the one asked for", async () => {
    await session();
    await session(OTHER);
    let read = (): void => {};
    const filled = new Promise<void>((resolve) => (read = resolve));
    const through = told("1 sessions copied");
    const made = start(() => [transcriptOf(ID), transcriptOf(OTHER)], { wanted: ({ id }) => id !== OTHER });
    expect(await made.copyNow(OTHER)).toBe("not-wanted");
    await through;
    expect(await made.copyNow(ID)).toBe("unchanged");
    expect(await made.copyNow(CODEX)).toBe("no-original");
    await made.stop();
    expect(await copies.get(OTHER)).toBeNull();

    // `copyNow` does not wait for the round.
    const early = startCopying({
      sessions: { answer: () => ({ epoch: "e", revision: 1, full: true, summaries: [{ ...summaryOf("claude-code", "", OTHER), transcript: transcriptOf(OTHER) }], removed: [], indexing: true }), subAgentsOf: () => [], rootOf: () => null, filled },
      copies,
      wanted: () => true,
      now: () => new Date(),
      log: () => {},
    });
    expect(await early.copyNow(OTHER)).toBe("copied");
    await early.stop();
    read();
  });

  it("takes a copy to the folder of the session's agent, though nothing is left to copy or no copy is due", async () => {
    let agent = "claude-libra";
    for (const id of [ID, OTHER]) await write(await session(id), id);
    await rm(transcriptOf(ID));
    const summaries = (): SessionSummary[] => [ID, OTHER].map((id) => ({ ...summaryOf("claude-code", "", id), agent, transcript: transcriptOf(id) }));
    const made = start(() => [], {
      sessions: { answer: () => ({ epoch: "e", revision: 1, full: true, summaries: summaries(), removed: [], indexing: false }), subAgentsOf: () => [], rootOf: () => null, filled: Promise.resolve() },
      wanted: ({ id }) => id !== OTHER,
    });
    const folders = async (): Promise<string[]> => (await copies.list()).map((copy) => copy.agentFolder);
    await vi.waitFor(async () => expect(await folders()).toEqual(["claude-libra", "claude-libra"]));
    agent = "quiz coach";
    expect([await made.copyNow(ID), await made.copyNow(OTHER)]).toEqual(["no-original", "not-wanted"]);
    expect(await folders()).toEqual(["_other", "_other"]);
  });

  it("goes on past a session that cannot be copied, and says so once", async () => {
    await session();
    await session(OTHER);
    const broken = join(project, OTHER, "subagents/agent-a1.jsonl");
    await promisify(execFile)("chmod", ["000", broken]);
    const through = told("1 sessions could not be copied");
    start(() => [transcriptOf(OTHER), transcriptOf(ID)]);
    await through;
    expect((await copies.list()).map(({ id }) => id)).toEqual([ID]);
  });

  it("stops in the middle of a copy and leaves the one before it", async () => {
    const source = await session();
    await write(source);
    const before = await snapshotFolder(folder);
    await appendFile(source, randomBytes(20_000_000));
    const made = start(() => [source]);
    await vi.waitFor(async () => expect((await inFolder()).some((name) => name.endsWith(".tmp"))).toBe(true), { interval: 1 });
    await made.stop();
    expect(await snapshotFolder(folder)).toEqual(before);
  });
});

describe("taking in from the Harvester", () => {
  const COLUMNS = ["provider", "agent", "project", "session_id", "segment", "kind", "path", "size", "mtime", "secret_flags", "stored_raw"];
  let store: string;
  let rows: string[][];

  const harvested = async (id: string, path: string, text: string, more: { kind?: string; segments?: string[]; provider?: string; agent?: string } = {}): Promise<string> => {
    const raw = `claude-default/-work-quizlab/${id}.jsonl.gz`;
    await put(join(store, raw), gzipSync(text));
    for (const segment of more.segments ?? [""])
      rows.push([more.provider ?? "claude", more.agent ?? "claude-default", "-work-quizlab", id, segment, more.kind ?? "main", path, String(Buffer.byteLength(text)), "1778000000.250000", '2:jwt,"x"', raw]);
    return join(store, raw);
  };
  const manifest = async (): Promise<void> => {
    const quoted = (value: string): string => (/[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
    await put(join(store, "manifest.csv"), [COLUMNS, ...rows].map((row) => row.map(quoted).join(",") + "\r\n").join(""));
  };

  beforeEach(() => {
    store = join(root, "harvester");
    rows = [];
  });

  it("makes copies of the sessions asked for, sub-agents included, which can be put back; the store stays as it is", async () => {
    await harvested(ID, transcriptOf(ID), line("From August"), { segments: ["#01", "#02"] });
    await harvested("agent-a1", join(project, ID, "subagents/agent-a1.jsonl"), line("Look"), { kind: "subagent" });
    await harvested("agent-z9", join(project, OTHER, "subagents/agent-z9.jsonl"), line("Of another"), { kind: "subagent" });
    await harvested(OTHER, transcriptOf(OTHER), line("Not asked for"));
    const rollout = join(root, `home/.codex/sessions/2026/08/12/rollout-2026-08-12T11-00-00-${CODEX}.jsonl`);
    await harvested(CODEX, rollout, line("Sort"), { provider: "codex" });
    await manifest();
    const before = await snapshotFolder(store);

    expect(await takeIn(copies, store, [ID, CODEX, "nobody"], go)).toEqual([
      { id: ID, outcome: "taken", left: [] },
      { id: CODEX, outcome: "taken", left: [] },
      { id: "nobody", outcome: "not-found", left: [] },
    ]);
    expect((await copies.list()).map(({ id, source, sourceThere, files }) => [id, source, sourceThere, files.length])).toEqual([
      [CODEX, rollout, false, 1],
      [ID, transcriptOf(ID), false, 2],
    ]);
    expect((await copies.get(ID))?.files[0]?.mtimeMs).toBe(1778000000250);
    await copies.putBack(ID);
    expect(await readFile(transcriptOf(ID), "utf8")).toBe(line("From August"));
    expect(await readFile(join(project, ID, "subagents/agent-a1.jsonl"), "utf8")).toBe(line("Look"));
    expect(await snapshotFolder(store)).toEqual(before);
    expect((await takeIn(copies, store, [ID], go))[0]?.outcome).toBe("nothing-new");
  });

  it("puts each copy into the folder of the session's agent: its record's, else that of the transcript's place, else the manifest's", async () => {
    const id = (n: number): string => `0c078000-0000-4000-8000-00000000000${n}`;
    const at = (n: number, projects: string): string => join(root, projects, "-work-quizlab", `${id(n)}.jsonl`);
    const record = (n: number, agent: string): Promise<string> => put(join(sessions, `${id(n)}.yaml`), `id: ${id(n)}\nprovider: claude-code\nagent: ${agent}\nstatus: done\n`);
    const cases: [string, string, string, string?][] = [
      ["home/.claude/projects", "claude-default", "claude"],
      ["ws/Agents/claude-libra/projects", "claude-libra", "claude-libra"],
      // The profile of the agent `librarian` names that folder.
      ["ws/Agents/claude-libra/projects", "claude-libra", "librarian", "librarian"],
      // The manifest says something else than the place.
      ["home/.claude/projects", "somebody", "claude"],
      ["backup/2025", "claude-default", "claude"],
      ["backup/2025", "claude-pm", "claude-pm"],
      ["backup/2025", "", "_other"],
      ["backup/2025", "../../evil", "_other"],
    ];
    for (const [n, [projects, agent, , recorded]] of cases.entries()) {
      await harvested(id(n), at(n, projects), line("From August"), { agent });
      if (recorded !== undefined) await record(n, recorded);
    }
    const rollout = join(root, `home/.codex/sessions/2026/08/12/rollout-2026-08-12T11-00-00-${CODEX}.jsonl`);
    await harvested(CODEX, rollout, line("Sort"), { provider: "codex", agent: "codex" });
    await manifest();
    const ids = [...cases.map((_, n) => id(n)), CODEX];
    expect((await takeIn(copies, store, ids, go)).map(({ outcome }) => outcome)).toEqual(ids.map(() => "taken"));
    expect(await Promise.all(ids.map(async (one) => (await copies.get(one))?.agentFolder))).toEqual([...cases.map(([, , folder]) => folder), "codex"]);
  });

  it("adds to a copy only what it lacks, and leaves it in its place", async () => {
    const source = await session();
    await write(source);
    const before = await contents();
    const old = join(claude, "-work-before");
    // As long as the copy's, but not the same: the copy's stays.
    await harvested(ID, join(old, `${ID}.jsonl`), (await readFile(source, "utf8")).toUpperCase());
    await harvested("agent-a1", join(old, ID, "subagents/agent-a1.jsonl"), "short\n", { kind: "subagent" });
    await harvested("agent-gone", join(old, ID, "subagents/agent-gone.jsonl"), line("Deleted since"), { kind: "subagent" });
    await manifest();
    expect((await takeIn(copies, store, [ID], go))[0]?.outcome).toBe("taken");
    const after = await contents();
    expect(after).toMatchObject(before);
    expect(Object.keys(after).filter((path) => !(path in before))).toEqual([`-work-quizlab/${ID}/subagents/agent-gone.jsonl`]);
    expect((await copies.get(ID))?.source).toBe(source);
  });

  it("refuses a stored transcript that is cut off or outside the store, and says which sub-agent's is left out", async () => {
    const own = await harvested(ID, transcriptOf(ID), line("From August").repeat(500));
    const helper = await harvested("agent-a1", join(project, ID, "subagents/agent-a1.jsonl"), line("Look"), { kind: "subagent" });
    await harvested(OTHER, transcriptOf(OTHER), line("Elsewhere"));
    (rows.at(-1) as string[])[10] = "../outside.jsonl.gz";
    await manifest();
    await truncate(helper, 20);
    const [taken, outside] = await takeIn(copies, store, [ID, OTHER], go);
    expect(taken).toMatchObject({ outcome: "taken", left: [{ path: `-work-quizlab/${ID}/subagents/agent-a1.jsonl` }] });
    expect(outside).toMatchObject({ outcome: "failed", problem: "the manifest names a file outside the store" });
    const before = await snapshotFolder(folder);
    await writeFile(own, gzipSync("short\n"));
    expect((await takeIn(copies, store, [ID], go))[0]).toMatchObject({ outcome: "failed", problem: expect.stringContaining("the manifest says") as string });
    expect(await snapshotFolder(folder)).toEqual(before);
    await expect(takeIn(copies, join(root, "nowhere"), [ID], go)).rejects.toThrow("cannot be read");
  });

  it("reads CSV as the Harvester writes it", () => {
    expect(parseCsv('a,b,c\r\n"1,""2""",,"x\ny"\r\n,,\r\n')).toEqual([["a", "b", "c"], ['1,"2"', "", "x\ny"], ["", "", ""]]);
    expect(parseCsv("a,b")).toEqual([["a", "b"]]);
    expect(() => parseCsv('a,"b"c\n')).toThrow("not valid CSV");
  });
});
