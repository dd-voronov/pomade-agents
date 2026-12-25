// With only the workspace's sessions watched, a session from elsewhere is copied like any other, over the built backend (T-079):
// soon after the start and at once at Done, with nobody told of it and nothing of it in any read. Its original deleted, it is back with
// name, cost and messages once every session is watched, after a restart too, and a resume finds its files. A Test one gets no copy.

import { appendFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { JsonValue } from "pomade-kit/protocol";

import { BUILT_BACKEND } from "../harness/app.ts";
import { spawnBackend } from "../harness/backend-process.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { openCopyStore } from "../src/backend/copies/copy-store.ts";
import { ROSTER_LAUNCH_SPEC_METHOD } from "../src/shared/roster.ts";
import { SESSION_SETTINGS_CHANGED_EVENT, SETTINGS_SESSIONS_METHOD, SETTINGS_SET_WATCH_METHOD, type WatchChoice } from "../src/shared/session-settings.ts";
import { SESSIONS_CHANGED_EVENT, SESSIONS_GET_METHOD, SESSIONS_LAST_MESSAGE_METHOD, SESSIONS_LIST_METHOD, isSessionsAnswer, isSessionsGetResult, type Session, type SessionsAnswer } from "../src/shared/sessions.ts";
import { expect, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const OUT = "0c079000-0000-4000-8000-0000000000e1";
const TEST = "0c079000-0000-4000-8000-0000000000e2";
/** In the workspace. */
const IN = "0c079000-0000-4000-8000-0000000000e3";
const AT = "2026-11-12T10:00:00.000Z";
/** Neither in the workspace nor in a temporary folder, as the sandbox itself is; it need not exist. */
const ELSEWHERE = "/work/quiz";

const dataOf = (sandbox: Sandbox): string => join(sandbox.workspace, "Apps", "pomade-agents");
const recordOf = (sandbox: Sandbox, id: string): string => join(dataOf(sandbox), "sessions", `${id}.yaml`);
const transcriptOf = (sandbox: Sandbox, id: string): string => join(sandbox.home, ".claude", "projects", "-e2e", `${id}.jsonl`);
const subAgentOf = (sandbox: Sandbox): string => join(sandbox.home, ".claude", "projects", "-e2e", OUT, "subagents", "agent-a.jsonl");

/** The size of a session's transcript in its copy; `null`: no copy. */
const copiedSize = async (sandbox: Sandbox, id: string): Promise<number | null> =>
  (await openCopyStore({ folder: join(dataOf(sandbox), "sessions"), now: () => new Date(), log: () => {} }).get(id))?.files[0]?.size ?? null;

const list = async (pomade: FakePomade): Promise<SessionsAnswer | null> => {
  const reply = await pomade.fake.callApi(SESSIONS_LIST_METHOD).catch(() => null);
  return isSessionsAnswer(reply) && !reply.indexing ? reply : null;
};
const listedIds = async (pomade: FakePomade): Promise<string[] | undefined> => (await list(pomade))?.sessions.map(({ id }) => id);
const sessionOf = async (pomade: FakePomade): Promise<Session | null> => {
  const reply = await pomade.fake.callApi(SESSIONS_GET_METHOD, { id: OUT }).catch(() => null);
  return isSessionsGetResult(reply) ? reply.session : null;
};
const setWatch = (pomade: FakePomade, watch: WatchChoice): Promise<JsonValue> => pomade.fake.callApi(SETTINGS_SET_WATCH_METHOD, { watch });
const setDone = async (sandbox: Sandbox, id: string): Promise<void> =>
  writeFile(recordOf(sandbox, id), (await readFile(recordOf(sandbox, id), "utf8")).replace("status: active", "status: done"));

test.use({
  seed: {
    async into(sandbox) {
      // $1 of its own and $5 of a sub-agent's.
      await claudeSession(sandbox, OUT, prompt("Draw the cards", AT, ELSEWHERE) + answer({ model: "claude-opus-5-6", input: 10, output: 50_000, at: AT, cwd: ELSEWHERE, text: "The cards are drawn." }));
      await mkdir(dirname(subAgentOf(sandbox)), { recursive: true });
      await writeFile(subAgentOf(sandbox), answer({ model: "claude-opus-5-6", input: 10, output: 250_000, at: AT, cwd: ELSEWHERE }));
      await claudeSession(sandbox, TEST, prompt("Try it", AT, "/private/tmp/quizlab"));
      await claudeSession(sandbox, IN, prompt("Plan the week", AT, projectFolder(sandbox, "alpha")));
      await mkdir(join(dataOf(sandbox), "sessions"), { recursive: true });
      await writeFile(join(dataOf(sandbox), "settings.yaml"), `adoptedAt: ${AT}\nfinishedSince: ${AT}\nwatch: workspace\n`);
      for (const id of [OUT, TEST]) {
        await writeFile(recordOf(sandbox, id), `id: ${id}\nprovider: claude-code\nagent: claude\n${id === OUT ? "name: Quiz cards\n" : ""}status: active\nmoved:\n  to: active\n  at: ${AT}\n`);
      }
    },
  },
});

test("a session that is not watched is copied, with nobody told, and outlives its original; a Test one is not", async ({ sandbox, pomade, backend }) => {
  await expect.poll(() => copiedSize(sandbox, OUT), { message: backend.output(), timeout: 15_000 }).toBe((await stat(transcriptOf(sandbox, OUT))).size);
  await expect.poll(() => backend.output()).toMatch(/transcripts: \d+ sessions copied in/);
  // The start is over: the workspace's session has its record, and nothing changes any more.
  await expect.poll(async () => (await list(pomade))?.sessions.map(({ id, record }) => [id, record !== null])).toEqual([[IN, true]]);
  await expect.poll(async () => {
    const before = (await list(pomade))?.revision;
    await new Promise((resolve) => setTimeout(resolve, 500));
    return (await list(pomade))?.revision === before;
  }).toBe(true);

  const told: JsonValue[] = [];
  for (const event of [SESSIONS_CHANGED_EVENT, SESSION_SETTINGS_CHANGED_EVENT]) pomade.fake.subscribeAs("pomade", event, told);
  const before = await list(pomade);
  const numbers = await pomade.fake.callApi(SETTINGS_SESSIONS_METHOD);

  // The next round is an hour away: only becoming Done copies what is new.
  await appendFile(transcriptOf(sandbox, OUT), answer({ model: "claude-opus-5-6", input: 10, output: 0, at: AT, cwd: ELSEWHERE, text: "And the backs too." }));
  for (const id of [TEST, OUT]) await setDone(sandbox, id);
  const original = await readFile(transcriptOf(sandbox, OUT));
  await expect.poll(() => copiedSize(sandbox, OUT), { message: backend.output() }).toBe(original.length);
  expect(await copiedSize(sandbox, TEST)).toBeNull();

  await rm(transcriptOf(sandbox, OUT));
  await rm(dirname(dirname(subAgentOf(sandbox))), { recursive: true });
  // Time for the backend to see it and to tell of it, had it anything to tell.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  expect(told).toEqual([]);
  expect(await list(pomade)).toEqual(before);
  expect(await pomade.fake.callApi(SETTINGS_SESSIONS_METHOD)).toEqual(numbers);
  expect(await sessionOf(pomade)).toBeNull();
  await expect(pomade.fake.callApi(SESSIONS_LAST_MESSAGE_METHOD, { id: OUT })).rejects.toThrow();

  const back = async (output: () => string): Promise<void> => {
    await setWatch(pomade, "all");
    await expect.poll(() => listedIds(pomade), { message: output() }).toContain(OUT);
    await expect.poll(async () => (await sessionOf(pomade))?.summary.costUsd?.toFixed(2), { message: output() }).toBe("6.00");
    expect(await sessionOf(pomade)).toMatchObject({ record: { name: "Quiz cards", status: "done" }, summary: { fromCopy: true, subAgents: { costUsd: expect.closeTo(5, 2) as unknown } } });
    expect(JSON.stringify(await pomade.fake.callApi(SESSIONS_LAST_MESSAGE_METHOD, { id: OUT }))).toContain("And the backs too.");
  };
  await back(backend.output);
  await setWatch(pomade, "workspace");
  expect(await listedIds(pomade)).toEqual([IN]);

  await backend.stop();
  const again = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade });
  try {
    await expect.poll(() => listedIds(pomade), { message: again.output(), timeout: 15_000 }).toEqual([IN]);
    await back(again.output);
    expect(await pomade.fake.callApi(ROSTER_LAUNCH_SPEC_METHOD, { agent: "claude", mode: "normal", resume: OUT })).toMatchObject({ args: ["--resume", OUT] });
    expect(await readFile(transcriptOf(sandbox, OUT))).toEqual(original);
    expect((await stat(subAgentOf(sandbox))).isFile()).toBe(true);
    await expect.poll(async () => (await sessionOf(pomade))?.summary.fromCopy).toBe(false);
    expect(await copiedSize(sandbox, TEST)).toBeNull();
  } finally {
    await again.stop();
  }
});
