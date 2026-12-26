// The app's own copies of the transcripts (T-069), made by the built backend: every session of every store
// soon after the start, each with its sub-agents in its agent's folder beside the records, private and out of git; again when the session
// changed, and at once when it is set Done, kind Test aside; whole after a backend killed in the middle of one; and put back, once the originals are gone,
// byte for byte. The originals never change.

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import type { JsonValue } from "pomade-kit/protocol";

import { BUILT_BACKEND } from "../harness/app.ts";
import { spawnBackend } from "../harness/backend-process.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import { fixtureSnapshots, type Sandbox } from "../harness/sandbox.ts";
import { openCopyStore, type CopyStore } from "../src/backend/copies/copy-store.ts";
import { SESSIONS_GET_METHOD, SESSIONS_LIST_METHOD, SESSIONS_SET_KIND_METHOD, SESSIONS_SET_STATUS_METHOD, isSessionsAnswer } from "../src/shared/sessions.ts";
import { expect, test } from "./fixtures.ts";
import { answer, claudeSession, prompt } from "./transcripts.ts";

const BUILTIN = "5b0e8f52-3c1d-4a7e-9f21-6d8c0b4a7e13";
const FOLDER_AGENT = "c41f7e2a-9b3d-4e60-8d15-3a7b9c2e1f04";
const CODEX = "019a7c3e-5b2d-7f10-8c4e-1d2f3a4b5c6d";
const HELPER = "019a7c3e-5b2d-7f10-8c4e-1d2f3a4b5c6e";
const LARGE = "0c069000-0000-4000-8000-0000000000e2";
const AT = "2026-11-12T10:00:00.000Z";

const folderOf = (sandbox: Sandbox): string => join(sandbox.workspace, "Apps", "pomade-agents", "sessions");
/** The folders with copies: the agents' of the three seeded sessions. */
const AGENTS = ["claude", "claude-libra", "codex"];
const storeOf = (sandbox: Sandbox): CopyStore => openCopyStore({ folder: folderOf(sandbox), now: () => new Date(), log: () => {} });
const temporary = async (sandbox: Sandbox): Promise<string[]> => (await readdir(folderOf(sandbox), { recursive: true }).catch(() => [])).filter((name) => name.startsWith("claude/") && name.endsWith(".tmp"));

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
    expect(list.map(({ provider, agentFolder, sourceThere, files }) => [provider, agentFolder, sourceThere, files.length])).toEqual([
      ["codex", "codex", true, 2],
      ["claude-code", "claude", true, 4],
      ["claude-code", "claude-libra", true, 1],
    ]);
    expect(list[0]?.files[1]?.path).toBe(`2026/11/13/rollout-2026-11-13T00-01-00-${HELPER}.jsonl`);
    await expect.poll(() => listed(pomade)).toEqual([CODEX, BUILTIN, FOLDER_AGENT]);

    const modeOf = async (...path: string[]): Promise<number> => (await stat(join(folderOf(sandbox), ...path))).mode & 0o777;
    expect((await readdir(folderOf(sandbox))).sort()).toEqual([...AGENTS, ...[CODEX, BUILTIN, FOLDER_AGENT].map((id) => `${id}.yaml`)].sort());
    expect(await modeOf()).toBe((await stat(join(folderOf(sandbox), "..", "agents"))).mode & 0o777);
    for (const agent of AGENTS) {
      expect(await modeOf(agent), agent).toBe(0o700);
      for (const name of await readdir(join(folderOf(sandbox), agent))) expect(await modeOf(agent, name), name).toBe(0o600);
    }
    const git = promisify(execFile);
    await git("git", ["init", "-q", sandbox.workspaceReal]);
    const { stdout } = await git("git", ["-C", sandbox.workspaceReal, "status", "--porcelain", "-uall", "Apps/pomade-agents"]);
    expect(stdout).toContain("settings.yaml");
    expect(stdout.split("\n").filter((path) => path.includes("/sessions/")).sort()).toEqual([CODEX, BUILTIN, FOLDER_AGENT].map((id) => `?? Apps/pomade-agents/sessions/${id}.yaml`).sort());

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

  test("a session set Done is copied at once, a Test one gets no copy, by hand or found, and a copy that fails leaves the status", async ({ sandbox, pomade, backend }) => {
    await expect.poll(async () => (await storeOf(sandbox).list()).length, { message: backend.output(), timeout: 15_000 }).toBe(3);
    const call = (method: string, params: JsonValue): Promise<JsonValue> => pomade.fake.callApi(method, params);
    const [FOUND, BY_HAND] = ["0d0d0d0d-0000-4000-8000-000000000001", "0d0d0d0d-0000-4000-8000-000000000002"];
    const later = (): string => new Date().toISOString();
    // The next round is an hour away: only becoming Done copies these.
    const source = await claudeSession(sandbox, LARGE, prompt("Build the quiz import", later()));
    await claudeSession(sandbox, FOUND, prompt("Try it", later(), "/private/tmp/quizlab"));
    await claudeSession(sandbox, BY_HAND, prompt("Try it too", later()));
    const setDone = (id: string): Promise<boolean> => call(SESSIONS_SET_STATUS_METHOD, { ids: [id], status: "done" }).then(() => true, () => false);
    await expect.poll(() => call(SESSIONS_SET_KIND_METHOD, { ids: [BY_HAND], kind: "test" }).then(() => true, () => false)).toBe(true);
    for (const id of [FOUND, BY_HAND, LARGE]) await expect.poll(() => setDone(id)).toBe(true);
    await expect.poll(() => copiedSize(sandbox, LARGE), { message: backend.output() }).toBe((await stat(source)).size);
    expect((await storeOf(sandbox).list()).map(({ id }) => id)).toHaveLength(4);
    expect([await copiedSize(sandbox, FOUND), await copiedSize(sandbox, BY_HAND)]).toEqual([null, null]);

    // The folder cannot be written: the status stands.
    await call(SESSIONS_SET_KIND_METHOD, { ids: [BY_HAND], kind: null });
    await call(SESSIONS_SET_STATUS_METHOD, { ids: [BY_HAND], status: "active" });
    const folder = join(folderOf(sandbox), "claude");
    const aside = join(sandbox.root, "aside");
    await rename(folder, aside);
    await writeFile(folder, "");
    try {
      expect(await setDone(BY_HAND)).toBe(true);
      await expect.poll(() => backend.output()).toContain(`${BY_HAND} is Done but could not be copied`);
      expect(await call(SESSIONS_GET_METHOD, { id: BY_HAND })).toMatchObject({ session: { record: { status: "done" } } });
    } finally {
      await rm(folder);
      await rename(aside, folder);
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

  test("a session whose agent changes takes its copy along, its original gone or not", async ({ sandbox, pomade, backend }) => {
    const copies = storeOf(sandbox);
    const folders = async (): Promise<string[]> => (await copies.list()).map(({ agentFolder }) => agentFolder);
    await expect.poll(folders, { message: backend.output(), timeout: 15_000 }).toEqual(["codex", "claude", "claude-libra"]);
    const before = await sandbox.snapshot(join(folderOf(sandbox), "claude-libra"));
    await backend.stop();
    // The agent goes by another id, and its folder is as it was; `librarian` comes to be the one whose profile names it.
    const agents = join(folderOf(sandbox), "..", "agents");
    await mkdir(join(agents, "librarian"));
    const profile = await readFile(join(agents, "claude-libra", "agent.yaml"), "utf8");
    await rm(join(agents, "claude-libra"), { recursive: true });
    await writeFile(join(agents, "librarian", "agent.yaml"), profile.replace(/^id: .*$/m, "id: librarian"));
    await rm(join(sandbox.workspace, "Agents/claude-libra/projects"), { recursive: true });
    const again = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade });
    try {
      await expect.poll(folders, { message: again.output(), timeout: 15_000 }).toEqual(["codex", "claude", "librarian"]);
      expect(await sandbox.snapshot(join(folderOf(sandbox), "librarian"))).toEqual(before);
      expect(await readdir(join(folderOf(sandbox), "claude-libra"))).toEqual([".gitignore"]);
      await expect.poll(() => pomade.fake.callApi(SESSIONS_GET_METHOD, { id: FOLDER_AGENT }).catch(() => null)).toMatchObject({ session: { summary: { agent: "librarian", fromCopy: true }, record: { agent: "librarian" } } });
    } finally {
      await again.stop();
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
