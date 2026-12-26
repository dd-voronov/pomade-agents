// Where Live now meets the status (ARCHITECTURE §2.4, §2.8), through the built backend and the fake Pomade:
// a crash and its dismissal change no status; closing the dead tab a crash left makes the session Finished
// and ends its row, as closing the tab of a waiting one does; a status the user sets on a crashed session
// ends its row too, and resumed it is Active at its next turn.

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { AgentTabExitedPayload } from "pomade-kit/protocol";

import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { SESSIONS_GET_METHOD, SESSIONS_OPEN_METHOD, SESSIONS_SET_STATUS_METHOD, type Session, type SessionsGetResult } from "../src/shared/sessions.ts";
import { expect, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const id = (n: number): string => `7f7f7f7f-0000-4000-8000-00000000000${n}`;
const [DISMISSED, DEAD, WAITING, RESUMED] = [id(1), id(2), id(3), id(4)];
const ALL = [DISMISSED, DEAD, WAITING, RESUMED];
const tabOf = (sessionId: string): string => `tab-${ALL.indexOf(sessionId) + 1}`;

const now = (): string => new Date().toISOString();
const sessionOf = async (pomade: FakePomade, sessionId: string): Promise<Session | null> =>
  ((await pomade.fake.callApi(SESSIONS_GET_METHOD, { id: sessionId }).catch(() => null)) as unknown as SessionsGetResult | null)?.session ?? null;
/** The session's status, why the app moved it, and whether its crash stands. */
const state = async (pomade: FakePomade, sessionId: string): Promise<unknown[]> => {
  const session = await sessionOf(pomade, sessionId);
  return [session?.record?.status, session?.move?.why ?? null, typeof session?.crashedAt === "string"];
};
const exited = (pomade: FakePomade, sessionId: string, reason: AgentTabExitedPayload["reason"]): void =>
  pomade.fake.emitEvent("agentTab.exited", { tabId: tabOf(sessionId), projectId: "alpha", agentId: "claude", sessionId, reason });

/** Four Active sessions in tabs, once the first run is over. */
async function start(pomade: FakePomade, sandbox: Sandbox, message: () => string): Promise<string> {
  pomade.fake.ready();
  await expect.poll(() => readFile(join(sandbox.workspace, "Apps", "pomade-agents", "settings.yaml"), "utf8").catch(() => ""), { message: message() }).toContain("finishedSince");
  const alpha = projectFolder(sandbox, "alpha");
  for (const [i, s] of ALL.entries()) await claudeSession(sandbox, s, prompt(`Quiz question ${i + 1}`, now(), alpha) + answer({ model: "claude-opus-5-5", input: 1000, at: now(), cwd: alpha }));
  await expect.poll(() => Promise.all(ALL.map((s) => state(pomade, s))), { message: message() }).toEqual(ALL.map(() => ["active", null, false]));
  return alpha;
}

test.use({
  pomadeSeed: {
    files: { "Projects/alpha/README.md": "" },
    agentTabs: ALL.map((sessionId) => ({ tabId: tabOf(sessionId), projectId: "alpha", agentId: "claude", sessionId, state: "idle" as const, seen: true })),
    sessions: ALL.map((sessionId) => ({ agentId: "claude", sessionId })),
  },
});

test("a crash and its dismissal leave the status; closing the dead tab it left, or the tab of a waiting session, makes the session Finished with no row", async ({ page, openShell, pomade, sandbox, backend }) => {
  await start(pomade, sandbox, backend.output);
  const { panel } = await openShell(page);
  const crashed = (s: string) => panel.locator(`[data-testid="live-row"][data-crashed="${s}"]`);
  const inTab = (s: string) => panel.locator(`[data-testid="live-row"][data-tab="${tabOf(s)}"]`);

  // Its shell lives on: the tab is no agent's any more.
  exited(pomade, DISMISSED, "crash");
  pomade.fake.closeAgentTab(tabOf(DISMISSED));
  await expect(crashed(DISMISSED)).toBeVisible();
  expect(await state(pomade, DISMISSED)).toEqual(["active", null, true]);
  await crashed(DISMISSED).locator("..").getByTestId("live-dismiss").click();
  await expect(crashed(DISMISSED)).toHaveCount(0);
  expect(await state(pomade, DISMISSED)).toEqual(["active", null, false]);

  // Its shell died with it: the tab stays, dead, until the user closes it.
  exited(pomade, DEAD, "crash");
  pomade.fake.updateAgentTab(tabOf(DEAD), { state: "exited" });
  await expect(crashed(DEAD)).toBeVisible();
  expect(await state(pomade, DEAD)).toEqual(["active", null, true]);
  await expect.poll(() => pomade.fake.badges).toEqual({ agents: { count: 1, urgent: true } });
  pomade.fake.closeAgentTab(tabOf(DEAD));
  await expect.poll(() => state(pomade, DEAD), { message: backend.output() }).toEqual(["finished", "tab-closed", false]);
  await expect(crashed(DEAD)).toHaveCount(0);

  pomade.fake.updateAgentTab(tabOf(WAITING), { seen: false });
  await expect(inTab(WAITING).getByTestId("live-row-state")).toHaveText("Waiting");
  await expect.poll(() => pomade.fake.badges).toMatchObject({ agents: { count: 1, waiting: true } });
  exited(pomade, WAITING, "tab-closed");
  pomade.fake.closeAgentTab(tabOf(WAITING));
  await expect.poll(() => state(pomade, WAITING), { message: backend.output() }).toEqual(["finished", "tab-closed", false]);
  await expect(panel.getByTestId("live-row")).toHaveCount(1);
  await expect(inTab(RESUMED)).toBeVisible();
  await expect.poll(() => pomade.fake.badges).toEqual({});
  // Neither status moved later.
  expect(await state(pomade, DISMISSED)).toEqual(["active", null, false]);
});

test("a status set on a crashed session ends its row; it stays so when the session is resumed, and is Active at its next turn", async ({ page, openShell, pomade, sandbox, backend }) => {
  const alpha = await start(pomade, sandbox, backend.output);
  const { panel } = await openShell(page);
  exited(pomade, RESUMED, "crash");
  pomade.fake.closeAgentTab(tabOf(RESUMED));
  const crashed = panel.locator(`[data-testid="live-row"][data-crashed="${RESUMED}"]`);
  await expect(crashed).toBeVisible();
  await pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [RESUMED], status: "finished" });
  expect(await state(pomade, RESUMED)).toEqual(["finished", null, false]);
  await expect(crashed).toHaveCount(0);

  await pomade.fake.callApi(SESSIONS_OPEN_METHOD, { id: RESUMED });
  await expect.poll(async () => (await sessionOf(pomade, RESUMED))?.live, { message: backend.output() }).toBe("idle");
  expect(await state(pomade, RESUMED)).toEqual(["finished", null, false]);

  await claudeSession(sandbox, RESUMED, prompt("Go on", now(), alpha));
  await expect.poll(() => state(pomade, RESUMED), { message: backend.output() }).toEqual(["active", "new-turn", false]);
});
