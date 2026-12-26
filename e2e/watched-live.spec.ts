// With only the workspace's sessions watched (ARCHITECTURE §2.2), what Pomade holds or waits for is there wherever it
// started: a crashed session from another folder keeps its row in Live now until it is dismissed, over a closed tab, and a Runner run
// in another folder gets its session, whose end moves its status and is told to other apps although it leaves the list with it.

import { mkdir, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";

import { WORKSPACE_PROJECT_ID, type JsonValue } from "pomade-kit/protocol";

import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { RUN_FINISHED_EVENT, RUN_STARTED_EVENT, type AgentRunStarted } from "../src/shared/runner-events.ts";
import { SESSION_CLOSED_EVENT } from "../src/shared/session-events.ts";
import { SETTINGS_SET_WATCH_METHOD } from "../src/shared/session-settings.ts";
import { SESSIONS_DISMISS_CRASH_METHOD, SESSIONS_LIST_METHOD, isSessionsAnswer, type Session } from "../src/shared/sessions.ts";
import { sessionsRoute } from "../src/ui/core/routes.ts";
import { expect, openWindow, test, type Shell } from "./fixtures.ts";
import { answer, claudeSession, prompt } from "./transcripts.ts";

const CRASHED = "0c073000-0000-4000-8000-0000000000f1";
const QUIET = "0c073000-0000-4000-8000-0000000000f2";
const RUN = "0c073000-0000-4000-8000-0000000000f3";
const OUTSIDE = [CRASHED, QUIET, RUN];

const at = (seconds: number): string => new Date(Date.now() + seconds * 1000).toISOString();

async function elsewhere(sandbox: Sandbox): Promise<string> {
  const folder = join(sandbox.root, "elsewhere");
  await mkdir(folder, { recursive: true });
  return realpath(folder);
}

/** The sessions from the other folder that are listed. */
async function listed(pomade: FakePomade): Promise<Session[] | null> {
  const reply = await pomade.fake.callApi(SESSIONS_LIST_METHOD).catch(() => null);
  return isSessionsAnswer(reply) && !reply.indexing && reply.sessions.every((s) => s.record !== null) ? reply.sessions.filter(({ id }) => OUTSIDE.includes(id)) : null;
}
const listedIds = async (pomade: FakePomade): Promise<string[] | undefined> => (await listed(pomade))?.map(({ id }) => id).sort();

test.use({
  seed: {
    async into(sandbox) {
      const cwd = await elsewhere(sandbox);
      for (const [id, text] of [[CRASHED, "Sort the photos"], [QUIET, "Rename the scans"]] as const) await claudeSession(sandbox, id, prompt(text, at(-600), cwd) + answer({ model: "claude-opus-5-6", input: 100, at: at(-590), cwd }));
    },
  },
  pomadeSeed: { agentTabs: [{ tabId: "tab-crash", projectId: "alpha", agentId: "claude", sessionId: CRASHED, state: "idle" }] },
});

test("a crash in another folder keeps its row and its session until it is dismissed", async ({ page, pomade, backend }) => {
  await expect.poll(() => listedIds(pomade), { message: backend.output(), timeout: 15_000 }).toEqual([CRASHED, QUIET]);
  await pomade.fake.callApi(SETTINGS_SET_WATCH_METHOD, { watch: "workspace" });
  expect(await listedIds(pomade)).toEqual([CRASHED]);
  const { panel } = await openWindow(page, pomade);
  await expect(panel.getByTestId("live-row"), backend.output()).toHaveCount(1);

  pomade.fake.emitEvent("agentTab.exited", { tabId: "tab-crash", projectId: "alpha", agentId: "claude", sessionId: CRASHED, reason: "crash" });
  pomade.fake.closeAgentTab("tab-crash");
  const row = panel.locator(`[data-testid="live-row"][data-crashed="${CRASHED}"]`);
  await expect(row.getByTestId("live-row-name")).toHaveText("Sort the photos");
  await expect(panel.getByTestId("live-row")).toHaveCount(1);
  expect((await listed(pomade))?.map(({ id, crashedAt }) => [id, typeof crashedAt])).toEqual([[CRASHED, "string"]]);

  expect(await pomade.fake.callApi(SESSIONS_DISMISS_CRASH_METHOD, { id: CRASHED })).toEqual({ sessions: [] });
  await expect(panel.getByTestId("live-row")).toHaveCount(0);
  expect(await listedIds(pomade)).toEqual([]);
  // No row comes with the sessions that are back.
  await pomade.fake.callApi(SETTINGS_SET_WATCH_METHOD, { watch: "all" });
  expect(await listedIds(pomade)).toEqual([CRASHED, QUIET]);
  await expect(panel.getByTestId("live-row")).toHaveCount(0);
});

/** The crashed session's details in the Workspace's Sessions tab, only the workspace's sessions watched. */
async function openCrashed(pomade: FakePomade, shell: Shell, output: string) {
  await expect.poll(() => listedIds(pomade), { message: output, timeout: 15_000 }).toEqual([CRASHED, QUIET]);
  await pomade.fake.callApi(SETTINGS_SET_WATCH_METHOD, { watch: "workspace" });
  pomade.fake.emitEvent("agentTab.exited", { tabId: "tab-crash", projectId: "alpha", agentId: "claude", sessionId: CRASHED, reason: "crash" });
  pomade.fake.closeAgentTab("tab-crash");
  await expect.poll(async () => typeof (await listed(pomade))?.[0]?.crashedAt).toBe("string");
  pomade.fake.openAppTab({ projectId: WORKSPACE_PROJECT_ID, route: sessionsRoute(CRASHED) });
  const tab = shell.tabFrame(WORKSPACE_PROJECT_ID);
  await expect(tab.getByTestId("detail-panel")).toHaveAttribute("data-session-id", CRASHED);
  return tab;
}

test("a dismissed crash that was all a session was listed for takes its row and closes its panel, with no message", async ({ page, openShell, pomade, backend }) => {
  const tab = await openCrashed(pomade, await openShell(page), backend.output());
  await tab.getByTestId("detail-dismiss").click();
  await expect(tab.getByTestId("detail-panel")).toHaveCount(0);
  await expect(tab.locator(`[data-session-id="${CRASHED}"]`)).toHaveCount(0);
  // Now, not in the end: a message goes by itself.
  await expect(tab.getByTestId("toast")).toHaveCount(0, { timeout: 500 });
});

test("a status set on a session listed only for its crash takes it off the list, and offers no Undo", async ({ page, openShell, pomade, backend }) => {
  const tab = await openCrashed(pomade, await openShell(page), backend.output());
  await tab.getByTestId("status-done").click();
  await expect(tab.getByTestId("toast-text")).toHaveText("“Sort the photos” → Done");
  // Now, not in the end: the toast goes by itself, its Undo with it.
  await expect(tab.getByTestId("toast-undo")).toHaveCount(0, { timeout: 500 });
  await expect(tab.getByTestId("detail-panel")).toHaveCount(0);
  expect(await listedIds(pomade)).toEqual([]);
});

test("a run in another folder gets its session, and its end is followed and told", async ({ pomade, sandbox, backend }) => {
  await expect.poll(() => listedIds(pomade), { message: backend.output(), timeout: 15_000 }).toEqual([CRASHED, QUIET]);
  await pomade.fake.callApi(SETTINGS_SET_WATCH_METHOD, { watch: "workspace" });
  const closed: JsonValue[] = [];
  pomade.fake.subscribeAs("pomade-git", SESSION_CLOSED_EVENT, closed);
  const cwd = await elsewhere(sandbox);
  const run: AgentRunStarted = { job: "photos", name: "Photos", run: "run-1", kind: "agent", folder: cwd, project: null, trigger: "schedule", sessionId: null, agent: "claude", mode: "auto", cwd, startedByRunner: true, startedAt: at(0) };
  pomade.fake.emitEvent(RUN_STARTED_EVENT, run as unknown as JsonValue);
  await claudeSession(sandbox, RUN, prompt("Sort the new photos", at(1), cwd));
  await expect.poll(async () => (await listed(pomade))?.find(({ id }) => id === RUN)?.record?.startedByRunner, { message: backend.output() }).toEqual({ job: "Photos" });

  pomade.fake.emitEvent(RUN_FINISHED_EVENT, { ...run, result: "done", exitCode: 0 } as unknown as JsonValue);
  await expect.poll(() => closed, { message: backend.output() }).toMatchObject([{ sessionId: RUN, reason: "run-finished", job: "Photos" }]);
  await expect.poll(() => listedIds(pomade)).toEqual([CRASHED]);
  // Finished, not Done: a run in a temporary folder is a Test, no Job.
  await expect.poll(() => readFile(join(sandbox.workspace, "Apps/pomade-agents/sessions", `${RUN}.yaml`), "utf8"), { message: backend.output() }).toContain("moved:\n  to: finished\n  why: run-ended\n");
});
