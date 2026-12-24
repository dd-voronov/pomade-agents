// The app's own copies of the transcripts (T-069), made by the built backend: every session of every store
// soon after the start, each with its sub-agents, private and out of git; again when the session
// changed; whole after a backend killed in the middle of one; and put back, once the originals are gone,
// byte for byte. The originals never change.

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFile, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { BUILT_BACKEND } from "../harness/app.ts";
import { spawnBackend } from "../harness/backend-process.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import { fixtureSnapshots, type Sandbox } from "../harness/sandbox.ts";
import { openCopyStore, type CopyStore } from "../src/backend/copies/copy-store.ts";
import { SESSIONS_LIST_METHOD, isSessionsAnswer } from "../src/shared/sessions.ts";
import { expect, test } from "./fixtures.ts";
import { answer, claudeSession, prompt } from "./transcripts.ts";

const BUILTIN = "5b0e8f52-3c1d-4a7e-9f21-6d8c0b4a7e13";
const FOLDER_AGENT = "c41f7e2a-9b3d-4e60-8d15-3a7b9c2e1f04";
const CODEX = "019a7c3e-5b2d-7f10-8c4e-1d2f3a4b5c6d";
const HELPER = "019a7c3e-5b2d-7f10-8c4e-1d2f3a4b5c6e";
const LARGE = "0c069000-0000-4000-8000-0000000000e2";
const AT = "2026-11-12T10:00:00.000Z";

const folderOf = (sandbox: Sandbox): string => join(sandbox.workspace, "Apps", "pomade-agents", "transcripts");
const storeOf = (sandbox: Sandbox): CopyStore => openCopyStore({ folder: folderOf(sandbox), now: () => new Date(), log: () => {} });
const temporary = async (sandbox: Sandbox): Promise<string[]> => (await readdir(folderOf(sandbox)).catch(() => [])).filter((name) => name.endsWith(".tmp"));

/** The size of a session's transcript in its copy; `null`: no copy. */
const copiedSize = async (sandbox: Sandbox, id: string): Promise<number | null> => (await storeOf(sandbox).get(id))?.files[0]?.size ?? null;

const listed = async (pomade: FakePomade): Promise<string[]> => {
  const reply = await pomade.fake.callApi(SESSIONS_LIST_METHOD).catch(() => null);
  return isSessionsAnswer(reply) && !reply.indexing ? reply.sessions.map((s) => s.id).sort() : [];
};

/** The sessions read from their copies, their originals gone. */
const fromCopies = async (pomade: FakePomade): Promise<string[]> => {
  const reply = await pomade.fake.callApi(SESSIONS_LIST_METHOD).catch(() => null);
  return isSessionsAnswer(reply) ? reply.sessions.flatMap((s) => (s.summary.fromCopy ? [s.id] : [])).sort() : [];
};

/** The built-in Claude session has a sub-agent and a long tool result, the Codex one a sub-agent of the day after. */
async function seed(sandbox: Sandbox): Promise<void> {
  const own = join(sandbox.home, ".claude/projects/-fixture-workspace-Projects-alpha", BUILTIN);
  await mkdir(join(own, "subagents"), { recursive: true });
  await mkdir(join(own, "tool-results"));
  await writeFile(join(own, "subagents/agent-a1.jsonl"), answer({ model: "claude-opus-5-6", input: 10, at: AT, cwd: "/work/alpha" }));
  await writeFile(join(own, "subagents/agent-a1.meta.json"), "{}");
  await writeFile(join(own, "tool-results/listing.txt"), "a\nb\n");
  const day = join(sandbox.home, ".codex/sessions/2026/11/13");
  await mkdir(day, { recursive: true });
  const meta = { timestamp: AT, type: "session_meta", payload: { id: HELPER, cwd: "/work/alpha", source: { subagent: { thread_spawn: { parent_thread_id: CODEX, depth: 1 } } } } };
  await writeFile(join(day, `rollout-2026-11-13T00-01-00-${HELPER}.jsonl`), `${JSON.stringify(meta)}\n`);
}

test.describe("copies of the transcripts", () => {
  test.use({ seed: { into: seed } });

  test("every session is copied soon after the start, private and out of git, and again when it changed", async ({ sandbox, pomade, backend }) => {
    const copies = storeOf(sandbox);
    await expect.poll(async () => (await copies.list()).map(({ id }) => id), { message: backend.output(), timeout: 15_000 }).toEqual([CODEX, BUILTIN, FOLDER_AGENT]);
    const list = await copies.list();
    expect(list.map(({ provider, sourceThere, files }) => [provider, sourceThere, files.length])).toEqual([
      ["codex", true, 2],
      ["claude-code", true, 4],
      ["claude-code", true, 1],
    ]);
    expect(list[0]?.files[1]?.path).toBe(`2026/11/13/rollout-2026-11-13T00-01-00-${HELPER}.jsonl`);
    await expect.poll(() => listed(pomade)).toEqual([CODEX, BUILTIN, FOLDER_AGENT]);

    expect((await stat(folderOf(sandbox))).mode & 0o777).toBe(0o700);
    for (const name of await readdir(folderOf(sandbox))) expect((await stat(join(folderOf(sandbox), name))).mode & 0o777, name).toBe(0o600);
    const git = promisify(execFile);
    await git("git", ["init", "-q", sandbox.workspaceReal]);
    const { stdout } = await git("git", ["-C", sandbox.workspaceReal, "status", "--porcelain", "-uall", "Apps/pomade-agents"]);
    expect(stdout).toContain("settings.yaml");
    expect(stdout).not.toContain("transcripts");

    const source = await claudeSession(sandbox, LARGE, prompt("Build the quiz import", AT));
    await backend.stop();
    const again = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade });
    try {
      await expect.poll(() => copiedSize(sandbox, LARGE), { message: again.output(), timeout: 15_000 }).toBe((await stat(source)).size);
      expect(await copies.get(BUILTIN)).toEqual(list[1]);
    } finally {
      await again.stop();
    }
  });

  test("a backend killed in the middle of a copy leaves the copy before it; the next one starts over", async ({ sandbox, pomade, backend }) => {
    // Bytes that do not compress, for a copy that takes a while.
    const text = (): string => `${JSON.stringify({ type: "progress", timestamp: AT, data: randomBytes(60_000_000).toString("base64") })}\n`;
    await expect.poll(() => copiedSize(sandbox, FOLDER_AGENT), { message: backend.output(), timeout: 15_000 }).not.toBeNull();
    await backend.stop();
    const source = await claudeSession(sandbox, LARGE, prompt("Draw the cards", AT));
    const first = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade });
    const before = (await stat(source)).size;
    await expect.poll(() => copiedSize(sandbox, LARGE), { message: first.output(), timeout: 15_000 }).toBe(before);
    await first.stop();

    await appendFile(source, text());
    const killed = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade });
    await expect.poll(() => temporary(sandbox), { message: killed.output(), timeout: 30_000, intervals: [5] }).toHaveLength(1);
    process.kill(killed.pid, "SIGKILL");
    await expect.poll(() => killed.running()).toBe(false);
    expect(await temporary(sandbox)).toHaveLength(1);
    expect(await copiedSize(sandbox, LARGE)).toBe(before);
    expect(await storeOf(sandbox).read(LARGE, () => Promise.resolve())).toBe(true);

    const next = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade });
    try {
      await expect.poll(() => copiedSize(sandbox, LARGE), { message: next.output(), timeout: 45_000 }).toBe((await stat(source)).size);
      expect(await temporary(sandbox)).toEqual([]);
    } finally {
      await next.stop();
    }
  });

  test("sessions whose originals are deleted are put back byte for byte, and listed all the while", async ({ sandbox, pomade, backend }) => {
    const copies = storeOf(sandbox);
    await expect.poll(async () => (await copies.list()).length, { message: backend.output(), timeout: 15_000 }).toBe(3);
    const before = await sandbox.snapshot(sandbox.home);
    // The app has changed nothing in the stores.
    expect(before).toMatchObject((await fixtureSnapshots()).home);
    await rm(join(sandbox.home, ".claude/projects/-fixture-workspace-Projects-alpha"), { recursive: true });
    await rm(join(sandbox.home, ".codex/sessions/2026"), { recursive: true });
    expect((await copies.list()).map(({ sourceThere }) => sourceThere)).toEqual([false, false, true]);

    await expect.poll(() => fromCopies(pomade)).toEqual([CODEX, BUILTIN]);
    expect(await listed(pomade)).toEqual([CODEX, BUILTIN, FOLDER_AGENT]);

    for (const id of [BUILTIN, CODEX]) await copies.putBack(id);
    expect(await sandbox.snapshot(sandbox.home)).toEqual(before);
    await expect.poll(() => fromCopies(pomade), { timeout: 10_000 }).toEqual([]);
    expect(await listed(pomade)).toEqual([CODEX, BUILTIN, FOLDER_AGENT]);
  });
});
