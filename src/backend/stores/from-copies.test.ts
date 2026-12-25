// Sessions whose originals are gone, read from the app's copies: the same row and the same numbers, whichever of the two
// is there, across restarts, and after the files are put back.

import { appendFile, mkdir, mkdtemp, readFile, realpath, rename, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionProvider, SessionSummary } from "../../shared/sessions.ts";
import { archivePath } from "../copies/copy-file.ts";
import { openCopyStore, type CopyStore } from "../copies/copy-store.ts";
import { originalsOf } from "../copies/originals.ts";
import { startSessionStore, type SessionStore } from "./session-store.ts";
import { fixture } from "./test-helpers.ts";
import { calendarIn, usageByDay } from "./timeline.ts";

const SOON = { timeout: 4000, interval: 25 };
const go = new AbortController().signal;

const ID = "0c072000-0000-4000-8000-000000000001";
const OTHER = "0c072000-0000-4000-8000-000000000002";
const CODEX = "019a7c3e-5b2d-7f10-8c4e-000000000072";
const HELPER = "019a7c3e-5b2d-7f10-8c4e-000000000073";
const DAY_1 = "2026-11-10T09:00:00.000Z";
const DAY_2 = "2026-11-12T09:00:00.000Z";
const DAY_3 = "2026-11-14T09:00:00.000Z";

const line = (record: unknown): string => `${JSON.stringify(record)}\n`;
/** A turn of so many dollars on Opus 5.6: $20 per million output tokens. */
const turn = (id: string, dollars: number, at: string, text = "Done."): string =>
  line({ type: "assistant", timestamp: at, message: { id, model: "claude-opus-5-6", content: [{ type: "text", text }], usage: { input_tokens: 0, output_tokens: dollars * 50_000 } } });
const prompt = (text: string, at: string): string => line({ type: "user", message: { role: "user", content: text }, origin: { kind: "human" }, timestamp: at, cwd: "/work/quizlab" });
const total = (usd: number, id = ID): string => line({ type: "cost-state", sessionId: id, startTime: 1, totalCostUSD: usd, hasUnknownModelCost: false, modelUsage: {} });

describe("sessions whose originals are gone", () => {
  let dir: string;
  let home: string;
  let workspace: string;
  let copies: CopyStore;
  let store: SessionStore | null = null;
  let logged: string[];
  /** The sessions whose copies were unpacked, one for each time. */
  let unpacked: string[];

  const projects = (): string => join(home, ".claude", "projects");
  const fileOf = (id = ID, project = "-work-quizlab"): string => join(projects(), project, `${id}.jsonl`);
  const subOf = (name: string, id = ID): string => join(projects(), "-work-quizlab", id, "subagents", `agent-${name}.jsonl`);
  const rollout = (id: string): string => join(home, ".codex", "sessions", "2026", "11", "12", `rollout-2026-11-12T10-00-00-${id}.jsonl`);

  async function put(path: string, content: string | Buffer, writtenAt?: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
    if (writtenAt !== undefined) await utimes(path, new Date(writtenAt), new Date(writtenAt));
  }

  /** The folders the user added, and who follows them. */
  let added: { path: string; provider: SessionProvider }[] = [];
  let addedChanged = (): void => undefined;
  const setAdded = (...folders: string[]): void => {
    added = folders.map((path) => ({ path, provider: "claude-code" }));
    addedChanged();
  };

  async function start(): Promise<SessionStore> {
    store = await startSessionStore({
      added: {
        folders: () => added,
        onChange: (listener) => {
          addedChanged = listener;
          return () => undefined;
        },
      },
      home,
      workspace,
      stateDir: join(dir, "state"),
      agents: { agentOf: (root) => root.folderAgent, otherFolders: () => [], onChange: () => () => undefined },
      copies: {
        ...copies,
        read: (id, onFile, only) => {
          unpacked.push(id);
          return copies.read(id, onFile, only);
        },
      },
      log: (text) => logged.push(text),
    });
    await store.filled;
    return store;
  }
  const restart = async ({ cold = false } = {}): Promise<SessionStore> => {
    await store?.stop();
    if (cold) await rm(join(dir, "state"), { recursive: true, force: true });
    unpacked = [];
    return start();
  };

  async function copy(s: SessionStore, id: string): Promise<string> {
    const summary = s.answer().summaries.find((x) => x.id === id);
    const originals = summary === undefined ? null : await originalsOf(summary, s.subAgentsOf(summary.transcript), s.rootOf(summary.transcript));
    return originals === null ? "gone" : copies.write(originals, "latest", go);
  }

  const summaryOf = (s: SessionStore, id = ID): SessionSummary | undefined => {
    const all = s.answer().summaries.filter((x) => x.id === id);
    expect(all.length).toBeLessThan(2);
    return all[0];
  };
  const daysOf = (s: SessionStore, id = ID) => usageByDay(s.spendingOf(summaryOf(s, id)?.transcript ?? "") ?? { turns: {}, beyond: {} }, calendarIn("UTC"));
  /** All a session shows but where it is read from. */
  const shown = (s: SessionStore, id = ID) => ({ summary: { ...summaryOf(s, id), fromCopy: null }, days: daysOf(s, id) });
  const isFromCopy = (s: SessionStore, id = ID) => summaryOf(s, id)?.fromCopy;

  /** $1 of its own, a sub-agent's $5, Claude Code's total of $6.40 as it was closed on the 12th, and a sub-agent that went on two days later for $0.25. */
  async function session(): Promise<void> {
    await put(subOf("a"), turn("a1", 5, DAY_1));
    await put(subOf("b"), turn("b1", 0.25, DAY_3));
    await put(join(dirname(subOf("a")), "agent-a.meta.json"), "{}");
    await put(join(projects(), "-work-quizlab", ID, "tool-results", "listing.txt"), "a\nb\n");
    await put(fileOf(), prompt("Build the quiz import", DAY_1) + turn("m1", 1, DAY_1, "The import works.") + prompt("Thanks", DAY_2) + total(6.4), DAY_2);
  }
  const forget = (): Promise<void> => rm(join(projects(), "-work-quizlab"), { recursive: true, force: true });

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "pa-from-copies-")));
    home = join(dir, "home");
    workspace = join(dir, "ws");
    logged = [];
    unpacked = [];
    added = [];
    copies = openCopyStore({ folder: join(dir, "sessions"), now: () => new Date(), log: (text) => logged.push(text) });
    await mkdir(projects(), { recursive: true });
    await session();
  });

  afterEach(async () => {
    await store?.stop();
    store = null;
    await rm(dir, { recursive: true, force: true });
  });

  it("of a folder the user added stay while it is gone, over a restart too, leave with it when it is taken off, and come back with it", async () => {
    const folder = join(dir, "disk", "projects");
    const at = join(folder, "-work-old", `${OTHER}.jsonl`);
    await put(at, prompt("Plan the old quiz", DAY_1) + turn("o1", 2, DAY_1), DAY_1);
    const s = await start();
    expect(summaryOf(s, OTHER)).toBeUndefined();
    setAdded(folder);
    await vi.waitFor(() => expect(summaryOf(s, OTHER)).toMatchObject({ agent: "claude", addedFolder: folder, fromCopy: false, costUsd: 2 }), SOON);
    const before = shown(s, OTHER);
    expect(await copy(s, OTHER)).toBe("copied");

    await rename(join(dir, "disk"), join(dir, "unplugged"));
    await vi.waitFor(() => expect(isFromCopy(s, OTHER)).toBe(true), SOON);
    expect(shown(s, OTHER)).toEqual(before);
    let again = await restart({ cold: true });
    expect(shown(again, OTHER)).toEqual(before);

    setAdded();
    await vi.waitFor(() => expect(summaryOf(again, OTHER)).toBeUndefined(), SOON);
    again = await restart();
    expect(summaryOf(again, OTHER)).toBeUndefined();
    expect(await copies.get(OTHER)).not.toBeNull();

    setAdded(folder);
    await vi.waitFor(() => expect(shown(again, OTHER)).toEqual(before), SOON);
    await rename(join(dir, "unplugged"), join(dir, "disk"));
    await vi.waitFor(() => expect(isFromCopy(again, OTHER)).toBe(false), SOON);
    expect(shown(again, OTHER)).toEqual(before);
  });

  it("stay the agent's own when a folder the user added has a transcript of the same session", async () => {
    const folder = join(dir, "backup");
    await start().then((s) => copy(s, ID));
    await put(join(folder, "-work-quizlab", `${ID}.jsonl`), `${await readFile(fileOf(), "utf8")}${turn("later", 1, DAY_3)}`, DAY_3);
    setAdded(folder);
    const s = await restart();
    await vi.waitFor(() => expect(s.answer().summaries.filter(({ id }) => id === ID)).toHaveLength(2), SOON);
    const inAdded = s.answer().summaries.find(({ id, addedFolder }) => id === ID && addedFolder !== null);
    const originals = inAdded === undefined ? null : await originalsOf(inAdded, [], s.rootOf(inAdded.transcript));
    if (originals === null) throw new Error("not found");
    expect(await copies.write(originals, "latest", go)).toBe("kept");
    // Its own gone, the copy still stands for it.
    await forget();
    await vi.waitFor(() => expect(s.answer().summaries.find(({ id, addedFolder }) => id === ID && addedFolder === null)).toMatchObject({ fromCopy: true }), SOON);
  });

  it("show when another process wrote the copy", async () => {
    await put(fileOf(OTHER), prompt("Plan the old quiz", DAY_1) + turn("o1", 2, DAY_1), DAY_1);
    const unfollow = await copies.follow(20);
    const s = await start();
    const elsewhere = openCopyStore({ folder: join(dir, "sessions"), now: () => new Date(), log: () => undefined });
    const summary = summaryOf(s, OTHER);
    const originals = summary === undefined ? null : await originalsOf(summary, []);
    if (originals === null) throw new Error("not found");
    await rm(fileOf(OTHER));
    await vi.waitFor(() => expect(summaryOf(s, OTHER)).toBeUndefined(), SOON);
    await put(fileOf(OTHER), prompt("Plan the old quiz", DAY_1) + turn("o1", 2, DAY_1), DAY_1);
    await elsewhere.write(originals, "latest", go);
    await rm(fileOf(OTHER));
    await vi.waitFor(() => expect(summaryOf(s, OTHER)).toMatchObject({ fromCopy: true, firstMessage: { text: "Plan the old quiz" } }), SOON);
    unfollow();
  });

  it("stay as they were while the files go, with their sub-agents' spending, and without being unpacked", async () => {
    const s = await start();
    const before = shown(s);
    expect(before.summary).toMatchObject({ costUsd: 6.65, subAgents: { costUsd: 5.25 }, firstMessage: { text: "Build the quiz import" }, lastAnswer: { text: "The import works." } });
    await copy(s, ID);
    const since = s.answer();
    const seen: unknown[] = [];
    s.onChange(() => seen.push(shown(s), s.answer(since).removed));
    await forget();
    await vi.waitFor(() => expect(isFromCopy(s)).toBe(true), SOON);
    await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0), SOON);
    for (const one of seen) expect([before, []]).toContainEqual(one);
    expect(shown(s)).toEqual(before);
    expect(unpacked).toEqual([]);
  });

  it("leave the list when there is no copy", async () => {
    const s = await start();
    await forget();
    await vi.waitFor(() => expect(summaryOf(s)).toBeUndefined(), SOON);
  });

  it("are read from their copies on a start, and are not unpacked again on the next", async () => {
    await put(rollout(CODEX), fixture("codex-session.jsonl").toString("utf8").replaceAll("019a7c3e-5b2d-7f10-8c4e-1d2f3a4b5c6d", CODEX));
    await put(rollout(HELPER), line({ timestamp: DAY_2, type: "session_meta", payload: { id: HELPER, cwd: "/work/alpha", source: { subagent: { thread_spawn: { parent_thread_id: CODEX, depth: 1 } } } } }));
    let s = await start();
    const [claude, codex] = [shown(s), shown(s, CODEX)];
    for (const id of [ID, CODEX]) expect(await copy(s, id)).toBe("copied");
    await forget();
    await rm(join(home, ".codex"), { recursive: true });

    s = await restart({ cold: true });
    expect([shown(s), shown(s, CODEX)]).toEqual([claude, codex]);
    expect([isFromCopy(s), isFromCopy(s, CODEX)]).toEqual([true, true]);
    expect(summaryOf(s, CODEX)?.agent).toBe("codex");
    expect([...unpacked].sort()).toEqual([ID, ID, CODEX].sort());
    expect(logged.join("\n")).toContain("2 of them from the app's copies");

    s = await restart();
    expect([shown(s), shown(s, CODEX)]).toEqual([claude, codex]);
    expect(unpacked).toEqual([]);
  });

  it("put back cost the same: at once, when read anew, and after the next copy", async () => {
    let s = await start();
    const before = shown(s);
    await copy(s, ID);
    await forget();
    await vi.waitFor(() => expect(isFromCopy(s)).toBe(true), SOON);
    await copies.putBack(ID);
    await vi.waitFor(() => expect(isFromCopy(s)).toBe(false), SOON);
    expect(shown(s)).toEqual(before);
    s = await restart({ cold: true });
    expect(shown(s)).toEqual(before);
    expect(await copy(s, ID)).toBe("unchanged");
    s = await restart({ cold: true });
    expect(shown(s)).toEqual(before);

    // It goes on, and is copied and lost again.
    await appendFile(fileOf(), prompt("One more thing", "2026-11-16T09:00:00.000Z") + turn("m2", 2, "2026-11-16T09:00:00.000Z"));
    await vi.waitFor(() => expect(summaryOf(s)?.lastMessage?.text).toBe("One more thing"), SOON);
    const after = shown(s);
    expect(await copy(s, ID)).toBe("copied");
    await forget();
    s = await restart({ cold: true });
    expect(shown(s)).toEqual(after);
  });

  it("show the original while it is there: in another folder, shorter, or without some of its sub-agents", async () => {
    let s = await start();
    const before = shown(s);
    await copy(s, ID);
    // The project was renamed: the files are in another folder than their copy says.
    await rename(join(projects(), "-work-quizlab"), join(projects(), "-work-quiz"));
    await vi.waitFor(() => expect(summaryOf(s)).toMatchObject({ transcript: fileOf(ID, "-work-quiz"), fromCopy: false, costUsd: 6.65 }), SOON);
    s = await restart({ cold: true });
    expect(summaryOf(s)).toMatchObject({ transcript: fileOf(ID, "-work-quiz"), fromCopy: false, costUsd: 6.65 });
    expect(unpacked).toEqual([]);

    // A sub-agent's file alone is gone: what it spent still counts, once.
    await rename(join(projects(), "-work-quiz"), join(projects(), "-work-quizlab"));
    await vi.waitFor(() => expect(shown(s)).toEqual(before), SOON);
    await rm(subOf("a"));
    await vi.waitFor(() => expect(shown(s)).toEqual(before), SOON);
    s = await restart({ cold: true });
    expect(shown(s)).toEqual(before);
    expect(isFromCopy(s)).toBe(false);

    await forget();
    await vi.waitFor(() => expect(isFromCopy(s)).toBe(true), SOON);
    await put(fileOf(), prompt("Build the quiz import", DAY_1));
    await vi.waitFor(() => expect(summaryOf(s)).toMatchObject({ fromCopy: false, lastAnswer: null }), SOON);
  });

  it("show what the copy holds, when the original went on after it was made", async () => {
    const s = await start();
    const before = shown(s);
    await copy(s, ID);
    await appendFile(fileOf(), prompt("Lost with the file", DAY_3));
    await vi.waitFor(() => expect(summaryOf(s)?.lastMessage?.text).toBe("Lost with the file"), SOON);
    await forget();
    await vi.waitFor(() => expect(isFromCopy(s)).toBe(true), SOON);
    expect(shown(s)).toEqual(before);
    expect(unpacked).toEqual([ID]);
  });

  it("come in when a copy of one is made while the app runs, and when its agent's folder is gone", async () => {
    const agent = join(workspace, "Agents", "quiz-coach");
    const transcript = join(agent, "projects", "-work-quizlab", `${OTHER}.jsonl`);
    await put(join(agent, "CLAUDE.md"), "# quiz-coach\n");
    await put(transcript, prompt("Plan the week", DAY_1) + turn("w1", 2, DAY_1));
    const originals = await originalsOf({ id: OTHER, provider: "claude-code", agent: "quiz-coach", transcript }, []);
    if (originals === null) throw new Error("no original");
    const files = originals.files.map((file) => ({ ...file, content: () => (async function* () { yield await Promise.resolve(content); })() }));
    const content = await readFile(transcript);
    await rm(agent, { recursive: true });
    let s = await start();
    expect(summaryOf(s, OTHER)).toBeUndefined();
    await copies.write({ ...originals, files }, "missing", go);
    await vi.waitFor(() => expect(summaryOf(s, OTHER)).toMatchObject({ agent: "quiz-coach", fromCopy: true, costUsd: 2, lastMessage: { text: "Plan the week" } }), SOON);

    // Its folder is an agent's again, then is not: the session stays, once.
    await put(join(agent, "CLAUDE.md"), "# quiz-coach\n");
    await copies.putBack(OTHER);
    await vi.waitFor(() => expect(isFromCopy(s, OTHER)).toBe(false), { timeout: 6000, interval: 50 });
    await rm(join(agent, "CLAUDE.md"));
    await vi.waitFor(() => expect(isFromCopy(s, OTHER)).toBe(true), { timeout: 6000, interval: 50 });
    s = await restart();
    expect(isFromCopy(s, OTHER)).toBe(true);
  }, 20_000);

  it("whose copy is damaged are left out and logged; the others show", async () => {
    let s = await start();
    await put(fileOf(OTHER), prompt("Plan the week", DAY_1));
    await vi.waitFor(() => expect(summaryOf(s, OTHER)).toBeDefined(), SOON);
    for (const id of [ID, OTHER]) await copy(s, id);
    await forget();
    const archive = await readFile(archivePath(join(copies.folder, "claude"), ID));
    await writeFile(archivePath(join(copies.folder, "claude"), ID), archive.fill(0, Math.floor(archive.length / 2)));
    s = await restart({ cold: true });
    expect(summaryOf(s)).toBeUndefined();
    expect(summaryOf(s, OTHER)).toMatchObject({ fromCopy: true });
    expect(logged.some((text) => text.includes(`could not read the copy of ${ID}: the copy of ${ID} `))).toBe(true);
  });
});
