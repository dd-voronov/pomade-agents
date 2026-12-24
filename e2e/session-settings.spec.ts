// The settings behind the sessions and the archive (T-073), through the built backend's API: which sessions are watched, the folders
// of transcripts the user adds, and the originals of old sessions leaving the agents' folders and coming back with a resume.

import { mkdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { JsonValue } from "pomade-kit/protocol";

import type { FakePomade } from "../harness/fake-pomade.ts";
import { snapshotFolder, type Sandbox } from "../harness/sandbox.ts";
import {
  SESSION_SETTINGS_CHANGED_EVENT,
  SETTINGS_ADD_TRANSCRIPT_FOLDER_METHOD,
  SETTINGS_REMOVE_TRANSCRIPT_FOLDER_METHOD,
  SETTINGS_SESSIONS_METHOD,
  SETTINGS_SET_ARCHIVE_METHOD,
  SETTINGS_SET_WATCH_METHOD,
  isAddTranscriptFolderResult,
  isSessionSettings,
  type SessionSettings,
} from "../src/shared/session-settings.ts";
import { SESSIONS_LIST_METHOD, SESSIONS_OPEN_METHOD, isSessionsAnswer } from "../src/shared/sessions.ts";
import { expect, test } from "./fixtures.ts";
import { answer, projectFolder, prompt } from "./transcripts.ts";

const DAY = 24 * 60 * 60_000;
const JOB = "0c073000-0000-4000-8000-0000000000e1";
const YOURS = "0c073000-0000-4000-8000-0000000000e2";
const ADDED = "0c073000-0000-4000-8000-0000000000e3";
const ago = (days: number): string => new Date(Date.now() - days * DAY).toISOString();

async function call(pomade: FakePomade, method: string, params?: JsonValue): Promise<SessionSettings> {
  const reply = await pomade.fake.callApi(method, params);
  if (!isSessionSettings(reply)) throw new Error(`not session settings: ${JSON.stringify(reply)}`);
  return reply;
}
const read = (pomade: FakePomade): Promise<SessionSettings | null> => call(pomade, SETTINGS_SESSIONS_METHOD).catch(() => null);
const listed = async (pomade: FakePomade): Promise<string[]> => {
  const reply = await pomade.fake.callApi(SESSIONS_LIST_METHOD).catch(() => null);
  return isSessionsAnswer(reply) && !reply.indexing ? reply.sessions.map((s) => s.id) : [];
};

async function put(path: string, content: string, at: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  await utimes(path, new Date(at), new Date(at));
}

const own = (sandbox: Sandbox): string => join(sandbox.home, ".claude/projects/-e2e");

/** Two sessions Done five days ago, one a Runner job's and one of the user's own, and a folder of an old Mac. */
async function seed(sandbox: Sandbox): Promise<void> {
  const cwd = projectFolder(sandbox, "alpha");
  const at = ago(5);
  for (const id of [JOB, YOURS]) {
    await put(join(own(sandbox), `${id}.jsonl`), prompt("Review the night's PRs", at, cwd) + answer({ model: "claude-opus-5-6", input: 100, at, cwd }), at);
    await put(join(own(sandbox), id, "subagents/agent-a1.jsonl"), answer({ model: "claude-opus-5-6", input: 100, at, cwd }), at);
    const byRunner = id === JOB ? "startedByRunner:\n  job: Nightly review\n" : "";
    await put(join(sandbox.workspace, "Apps/pomade-agents/sessions", `${id}.yaml`), `id: ${id}\nprovider: claude-code\nagent: claude\nstatus: done\nmoved:\n  to: done\n  at: ${at}\n${byRunner}`, at);
  }
  await put(join(sandbox.workspace, "Apps/pomade-agents/settings.yaml"), `adoptedAt: ${ago(30)}\nfinishedSince: ${ago(30)}\n`, at);
  await put(join(sandbox.root, "old-mac/projects/-work", `${ADDED}.jsonl`), prompt("Plan the quiz", at, "/work/quiz") + answer({ model: "claude-opus-5-6", input: 100, at, cwd: "/work/quiz" }), at);
}

test.describe("the settings behind the sessions", () => {
  test.use({ seed: { into: seed }, pomadeSeed: { files: { "Projects/alpha/README.md": "" }, sessions: [{ agentId: "claude", sessionId: JOB, cwd: "Projects/alpha" }] } });

  test("a folder of an old Mac is added, watched or not, and taken off again; every number follows", async ({ sandbox, pomade, backend }) => {
    await expect.poll(async () => (await read(pomade))?.indexing, { message: backend.output(), timeout: 15_000 }).toBe(false);
    const changed: JsonValue[] = [];
    pomade.fake.subscribeAs("pomade", SESSION_SETTINGS_CHANGED_EVENT, changed);
    const before = await call(pomade, SETTINGS_SESSIONS_METHOD);
    expect(before).toMatchObject({ off: null, watch: "all", archive: { on: false, afterDays: 3, oldEnough: 1, archived: 0, freedBytes: 0, left: [], waiting: null } });
    expect(before.folders.map(({ shown, provider, source, agents, found, sessions }) => [shown, provider, source, agents, found, sessions])).toEqual([
      ["~/.claude/projects", "claude-code", "agent", 1, true, 3],
      ["Agents/*/projects", "claude-code", "agent", expect.any(Number), true, 1],
      ["~/.codex/sessions", "codex", "agent", 1, true, 1],
    ]);
    const folder = join(sandbox.root, "old-mac/projects");

    const refused = await pomade.fake.callApi(SETTINGS_ADD_TRANSCRIPT_FOLDER_METHOD, { folder: join(sandbox.root, "old-mac") });
    expect(refused).toEqual({ ok: false, reason: "Its transcripts are in its folder projects: add that one." });
    const added = await pomade.fake.callApi(SETTINGS_ADD_TRANSCRIPT_FOLDER_METHOD, { folder });
    expect(isAddTranscriptFolderResult(added) && added.ok && added.path).toBe(folder);
    await expect.poll(() => listed(pomade), { message: backend.output() }).toContain(ADDED);
    expect((await call(pomade, SETTINGS_SESSIONS_METHOD)).folders.at(-1)).toEqual({ path: folder, shown: folder, provider: "claude-code", source: "added", agents: 0, found: true, sessions: 1 });
    await expect(pomade.fake.callApi(SESSIONS_OPEN_METHOD, { id: ADDED })).rejects.toThrow(/cannot be resumed|outside the workspace/);

    const { sessions } = await call(pomade, SETTINGS_SET_WATCH_METHOD, { watch: "workspace" });
    expect(sessions.all - sessions.workspace).toBeGreaterThan(0);
    const inWorkspace = await listed(pomade);
    expect(inWorkspace).not.toContain(ADDED);
    expect(inWorkspace).toHaveLength(sessions.workspace);
    await call(pomade, SETTINGS_SET_WATCH_METHOD, { watch: "all" });
    expect(await listed(pomade)).toHaveLength(sessions.all);

    const after = await call(pomade, SETTINGS_REMOVE_TRANSCRIPT_FOLDER_METHOD, { path: folder });
    expect(after.folders).toHaveLength(3);
    await expect.poll(() => listed(pomade)).not.toContain(ADDED);
    expect(Object.keys(await snapshotFolder(folder))).toEqual([`-work/${ADDED}.jsonl`]);
    await expect.poll(() => changed.length).toBeGreaterThanOrEqual(4);
  });

  test("the archive, once turned on, takes the old job's originals away and nothing else, and a resume brings them back", async ({ sandbox, pomade, backend }) => {
    // Pomade is connected for a minute before the archive starts.
    test.setTimeout(150_000);
    pomade.fake.ready();
    await expect.poll(async () => (await read(pomade))?.archive.oldEnough, { message: backend.output(), timeout: 15_000 }).toBe(1);
    const before = await snapshotFolder(sandbox.home);
    const mine = Object.keys(before).filter((path) => path.includes(JOB));
    expect(mine).toHaveLength(2);
    const bytes = (await Promise.all(mine.map((path) => stat(join(sandbox.home, path))))).reduce((sum, { size }) => sum + size, 0);

    const on = await call(pomade, SETTINGS_SET_ARCHIVE_METHOD, { on: true });
    expect(on.archive).toMatchObject({ on: true, oldEnough: 1, archived: 0 });
    expect(await readFile(join(sandbox.workspace, "Apps/pomade-agents/settings.yaml"), "utf8")).toContain("archive: true");
    await expect.poll(async () => (await read(pomade))?.archive, { message: backend.output(), timeout: 90_000 }).toEqual({ on: true, afterDays: 3, oldEnough: 0, archived: 1, freedBytes: bytes, left: [], waiting: null });
    expect(await snapshotFolder(sandbox.home)).toEqual(Object.fromEntries(Object.entries(before).filter(([path]) => !mine.includes(path))));
    expect(await listed(pomade)).toContain(JOB);
    expect(backend.output()).toContain(`archive: ${JOB} archived: 2 files, ${bytes} bytes removed from its agent's folder`);

    await pomade.fake.callApi(SESSIONS_OPEN_METHOD, { id: JOB });
    expect(await snapshotFolder(sandbox.home)).toEqual(before);
    await expect.poll(async () => (await read(pomade))?.archive).toMatchObject({ archived: 0, freedBytes: 0 });
  });
});
