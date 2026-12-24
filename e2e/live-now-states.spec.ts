// What Live now tells apart (ARCHITECTURE §2.8): a turn that ended unseen is Waiting, amber, until Pomade says
// the tab was looked at; a session whose agent crashed keeps its row, Needs you, until it is resumed or
// dismissed, over a restart of the backend too, while `/exit`, a closed tab and Pomade's quit leave none;
// the badge is red for Needs you and only without it amber for Waiting. What git reads stays `idle`.
// Screenshots of each state, in a wide and a narrow panel, land in e2e/artifacts/.

import { mkdirSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import type { Page } from "@playwright/test";
import type { AgentTabExitedPayload } from "pomade-kit/protocol";

import { BUILT_BACKEND } from "../harness/app.ts";
import { spawnBackend } from "../harness/backend-process.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { LIVE_NOW_LIST_METHOD, type LiveNowAnswer } from "../src/shared/live-now.ts";
import { SESSIONS_GET_METHOD, SESSIONS_RENAME_METHOD, type SessionsGetResult } from "../src/shared/sessions.ts";
import { apiServed, expect, openWindow, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const ARTIFACTS = fileURLToPath(new URL("./artifacts", import.meta.url));
mkdirSync(ARTIFACTS, { recursive: true });

const id = (n: number): string => `7e7e7e7e-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [RULES, BEDS, PLANTS, TILES, NAMES] = [id(1), id(2), id(3), id(4), id(5)] as const;
const SESSIONS: [string, string, string][] = [
  [RULES, "alpha", "Explain the scoring rules"],
  [BEDS, "beta", "Draw the beds to scale"],
  [PLANTS, "beta", "Sort the plant list by season"],
  [TILES, "beta", "Map tiles stay grey offline"],
  [NAMES, "beta", "Suggest names for the new garden"],
];

async function seedSessions(sandbox: Sandbox): Promise<void> {
  for (const [session, project, text] of SESSIONS) {
    const cwd = projectFolder(sandbox, project);
    await claudeSession(sandbox, session, prompt(text, "2026-11-16T09:00:00.000Z", cwd) + answer({ model: "claude-opus-5-5", input: 20_000, at: "2026-11-16T09:01:00.000Z", cwd }));
  }
}

const tabOf = (session: string): string => `tab-${SESSIONS.findIndex(([one]) => one === session) + 1}`;

/** The agent in the session's tab ends, as Pomade tells it: the end, then the tab leaves the list. */
function end(pomade: FakePomade, session: string, reason: AgentTabExitedPayload["reason"]): void {
  const projectId = SESSIONS.find(([one]) => one === session)?.[1] ?? "";
  pomade.fake.emitEvent("agentTab.exited", { tabId: tabOf(session), projectId, agentId: "claude", sessionId: session, reason });
  pomade.fake.closeAgentTab(tabOf(session));
}

const sessionOf = async (pomade: FakePomade, session: string): Promise<SessionsGetResult["session"]> =>
  ((await pomade.fake.callApi(SESSIONS_GET_METHOD, { id: session })) as unknown as SessionsGetResult).session;

/** The screen, then the same with the panel at the least width Pomade allows. */
async function shoot(page: Page, name: string): Promise<void> {
  const frame = page.getByTestId("panel-frame-agents");
  await page.screenshot({ path: `${ARTIFACTS}/${name}.png`, animations: "disabled" });
  await frame.evaluate((el) => {
    el.style.width = "160px";
  });
  await page.screenshot({ path: `${ARTIFACTS}/${name}-narrow.png`, animations: "disabled" });
  await frame.evaluate((el) => {
    el.style.width = "";
  });
}

const TABS = SESSIONS.map(([session, projectId], i) => ({
  tabId: `tab-${i + 1}`,
  projectId,
  agentId: "claude",
  sessionId: session,
  state: session === RULES ? ("working" as const) : ("idle" as const),
  seen: true,
}));

test.use({ seed: { into: seedSessions }, pomadeSeed: { files: { "Projects/beta/README.md": "" }, agentTabs: TABS, sessions: SESSIONS.map(([sessionId]) => ({ agentId: "claude", sessionId })) } });

test("a turn that ended unseen is Waiting, amber, on the row, the header and the badge, until it is seen; git still reads idle", async ({ page, openShell, pomade, backend, sandbox }) => {
  await apiServed(pomade, backend.output);
  const { panel, tabFrame } = await openShell(page);
  const row = (session: string) => panel.locator(`[data-testid="live-row"][data-tab="${tabOf(session)}"]`);
  await expect(panel.getByTestId("live-now-count"), backend.output()).toHaveText("5 running");
  expect(pomade.fake.badges).toEqual({});
  await shoot(page, "live-now-calm");

  // A turn ends: the state first, then that nobody saw it.
  const folder = await realpath(projectFolder(sandbox, "beta"));
  pomade.fake.updateAgentTab(tabOf(PLANTS), { state: "working", cwd: folder });
  pomade.fake.updateAgentTab(tabOf(PLANTS), { state: "idle" });
  pomade.fake.updateAgentTab(tabOf(PLANTS), { seen: false });
  await expect(row(PLANTS).getByTestId("live-row-state")).toHaveText("Waiting");
  await expect(row(PLANTS).getByTestId("live-mark")).toHaveCSS("background-color", "rgb(217, 138, 31)");
  await expect(row(PLANTS)).toHaveAttribute("title", /^Waiting since \d\d:\d\d — switches project and focuses the tab$/);
  await expect(panel.getByTestId("live-now-count")).toHaveText("1 waiting");
  await expect.poll(() => pomade.fake.badges).toMatchObject({ agents: { count: 1, waiting: true } });
  await shoot(page, "live-now-waiting");

  // Red wins the badge, and the rows stand Needs you → Waiting → Working → Idle.
  pomade.fake.updateAgentTab(tabOf(TILES), { state: "needs-you" });
  pomade.fake.updateAgentTab(tabOf(NAMES), { state: "working" });
  await expect(panel.locator('[data-testid="live-group"][data-project="beta"]').getByTestId("live-row-state")).toHaveText(["Needs you", "Waiting", "Working", "Idle"]);
  await expect(panel.getByTestId("live-now-count")).toHaveText("1 needs you · 1 waiting");
  await expect.poll(() => pomade.fake.badges).toEqual({ agents: { count: 1, urgent: true } });

  expect(await sessionOf(pomade, PLANTS)).toMatchObject({ live: "idle", waiting: true });
  await expect
    .poll(() => pomade.fake.callApi("sessions.liveIn", { folder }))
    .toEqual({ live: true, sessions: [{ sessionId: PLANTS, agent: "claude", cwd: folder, source: "tab", job: null, state: "idle" }] });

  // The Sessions tab says the same of it.
  pomade.fake.setActiveProject("beta");
  await panel.getByTestId("open-sessions").click();
  const listed = tabFrame("beta").locator(`[data-testid="session-row"][data-session-id="${PLANTS}"]`);
  await expect(listed.getByTestId("live-mark")).toHaveAttribute("data-state", "waiting");
  await page.screenshot({ path: `${ARTIFACTS}/live-now-and-sessions.png`, animations: "disabled" });
  await listed.click();
  await expect(tabFrame("beta").getByTestId("detail-live")).toHaveText(/^Waiting· since \d\d:\d\d$/);

  // The user goes to the tab.
  await row(PLANTS).click();
  await expect(row(PLANTS).getByTestId("live-row-state")).toHaveText("Idle");
  await expect(panel.getByTestId("live-now-count")).toHaveText("1 needs you");
});

test("a crashed session keeps its row, Needs you, through a restart until it is resumed or dismissed; no other end leaves one", async ({ page, pomade, sandbox }) => {
  await seedSessions(sandbox);
  const start = () => spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade });
  let backend = start();
  try {
    await expect.poll(() => pomade.fake.callApi(SESSIONS_RENAME_METHOD, { id: BEDS, name: "Beds" }).then(() => true, () => false), { message: backend.output() }).toBe(true);
    const { panel } = await openWindow(page, pomade);
    await expect(panel.getByTestId("live-row"), backend.output()).toHaveCount(5);

    end(pomade, BEDS, "crash");
    end(pomade, TILES, "crash");
    end(pomade, NAMES, "exit");
    end(pomade, RULES, "tab-closed");
    end(pomade, PLANTS, "quit");
    const crashed = (session: string) => panel.locator(`[data-testid="live-row"][data-crashed="${session}"]`);
    await expect(panel.getByTestId("live-row")).toHaveCount(2);
    await expect(crashed(BEDS).getByTestId("live-row-name")).toHaveText("Beds");
    await expect(crashed(BEDS).getByTestId("live-row-state")).toHaveText("Needs you");
    await expect(crashed(BEDS).getByTestId("live-row-agent")).toHaveText("crashed · Claude");
    await expect(crashed(BEDS)).toHaveAttribute("title", /^Needs you since \d\d:\d\d, when its agent crashed — resumes it in a new tab$/);
    await expect(panel.getByTestId("live-now-count")).toHaveText("2 need you");
    await expect.poll(() => pomade.fake.badges).toEqual({ agents: { count: 2, urgent: true } });
    await shoot(page, "live-now-crashed");

    // Dismissed: gone from the list, its status as it was.
    const { record } = await sessionOf(pomade, TILES);
    await crashed(TILES).locator("..").getByTestId("live-dismiss").click();
    await expect(crashed(TILES)).toHaveCount(0);
    expect(await sessionOf(pomade, TILES)).toMatchObject({ crashedAt: null, record: { status: record?.status } });

    // Only the crash nobody looked at is there after a restart.
    expect(await backend.stop()).toMatchObject({ code: 0, killed: false });
    backend = start();
    await expect.poll(() => sessionOf(pomade, BEDS).then((s) => typeof s.crashedAt, () => null), { message: backend.output() }).toBe("string");
    // The panel shows the rows it had until this backend has its own.
    const listed = async (): Promise<number> => ((await pomade.fake.callApi(LIVE_NOW_LIST_METHOD).catch(() => null)) as LiveNowAnswer | null)?.needsYou ?? 0;
    await expect.poll(listed, { message: backend.output() }).toBe(1);
    await expect(panel.getByTestId("live-now-count")).toHaveText("1 needs you");
    await expect(panel.getByTestId("live-row")).toHaveCount(1);

    // A click resumes it: the tab's row takes over.
    await crashed(BEDS).click();
    await expect.poll(() => pomade.fake.openedAgentTabs).toMatchObject([{ sessionId: BEDS, projectId: "beta" }]);
    await expect(panel.locator('[data-testid="live-row"][data-tab]').getByTestId("live-row-state")).toHaveText(["Idle"]);
    await expect(crashed(BEDS)).toHaveCount(0);
    await expect.poll(() => pomade.fake.badges).toEqual({});
  } finally {
    await backend.stop();
  }
});

test.describe("every state at once", () => {
  test.use({ deviceScaleFactor: 2 });

  test("stands in its own shape and word, a crash's × under the time", async ({ page, openShell, pomade, backend }) => {
    await apiServed(pomade, backend.output);
    const { panel } = await openShell(page);
    await expect(panel.getByTestId("live-row"), backend.output()).toHaveCount(5);
    end(pomade, BEDS, "crash");
    pomade.fake.updateAgentTab(tabOf(PLANTS), { seen: false });
    pomade.fake.updateAgentTab(tabOf(TILES), { state: "needs-you" });
    await expect(panel.getByTestId("live-now-count")).toHaveText("2 need you · 1 waiting");
    await expect(panel.getByTestId("live-row")).toHaveCount(5);
    const when = await panel.locator(`[data-crashed="${BEDS}"]`).getByTestId("live-row-since").boundingBox();
    const dismiss = await panel.getByTestId("live-dismiss").boundingBox();
    expect(dismiss?.y).toBeGreaterThanOrEqual((when?.y ?? 0) + (when?.height ?? 0));
    await shoot(page, "live-now-all");
  });
});

test.describe("with a Pomade that finds no session to resume", () => {
  test.use({ pomadeSeed: { agentTabs: TABS } });

  test("a crashed session that cannot be resumed says why, and stays", async ({ page, openShell, pomade, backend }) => {
    await apiServed(pomade, backend.output);
    const { panel } = await openShell(page);
    await expect(panel.getByTestId("live-row"), backend.output()).toHaveCount(5);
    end(pomade, BEDS, "crash");
    const row = panel.locator(`[data-testid="live-row"][data-crashed="${BEDS}"]`);
    await expect(row).toBeVisible();
    await row.click();
    await expect(panel.getByTestId("live-now-failed")).toContainText("The session was not opened.");
    await expect(row).toBeVisible();
  });
});
