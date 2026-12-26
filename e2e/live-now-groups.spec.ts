// Live now and the sessions an agent provider reported (ARCHITECTURE §2.8, T-063), over the built backend
// with the kit's test provider. A session that works for a group stands in a section on top, titled with
// its role's label, with the group's name and how many of the sessions it started are working; one on a
// task or in a project has no row and is not in the badge. The rows and the badge follow a report that
// comes after its tab is live. A click opens the page the provider reported, and says so when it did not
// open; without a page it goes to the tab, or to the session when no tab strip holds the tab. A session its
// provider runs itself, in no tab, shows the same, until its provider says otherwise or stops.
// `LIVE_SHOTS=<folder>` also writes screenshots.

import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "@playwright/test";
import { createTestProvider, type FakeHostOptions } from "pomade-kit/fake-host";
import type { ProviderSession } from "pomade-kit/protocol";

import { SESSIONS_LIST_METHOD, isSessionsAnswer } from "../src/shared/sessions.ts";
import type { BackendProcess } from "../harness/backend-process.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import { apiServed, expect, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const SHOTS = process.env.LIVE_SHOTS;
if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true });
const shoot = async (page: Page, name: string): Promise<void> => {
  if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, `T-063-${name}.png`) });
};

const id = (n: number): string => `0c063000-0000-4000-8000-00000000000${n}`;
const [MATE, MATE_AGAIN, CREW, CREW_2, MATE_HOME, LOOKOUT] = [id(1), id(2), id(3), id(4), id(5), id(6)];

const PROVIDER = createTestProvider({ groupId: "learning", sessionIds: { firstMate: MATE, firstMateRenewed: MATE_AGAIN, crewmate: CREW, lookout: LOOKOUT } });
/** The story's sessions as ones in agent tabs: their provider does not run them itself. */
const [mate, crew] = PROVIDER.reports.started.map(({ live: _live, ...session }) => session);
if (mate === undefined || crew === undefined) throw new Error("the test provider reports a first mate and a crewmate");
const crew2 = { ...crew, id: CREW_2, member: "crewmate:quiz-4", task: { id: "quiz-4", label: "QUIZ-4", closed: false } };
const { page: _page, ...pageless } = mate;
const mateHome = { ...pageless, id: MATE_HOME, member: "first-mate:2", place: { group: "home" } };

const PAGE = { app: "harbor", page: { screen: { screen: "bridge", key: "learning" } } };

const POMADE = {
  groups: [{ id: "learning", name: "Learning" }, { id: "home", name: "Home" }],
  apps: { harbor: { screens: { bridge: { title: "Bridge" } } } },
  agentTabs: [
    { tabId: "tab-mate", projectId: "__workspace__", groupId: "learning", agentId: "claude", sessionId: MATE, state: "needs-you" },
    { tabId: "tab-crew", projectId: "alpha", agentId: "claude", sessionId: CREW, state: "working" },
    { tabId: "tab-crew-2", projectId: "beta", agentId: "claude", sessionId: CREW_2, state: "working" },
    { tabId: "tab-own", projectId: "alpha", agentId: "claude", sessionId: null, state: "idle" },
  ],
} satisfies FakeHostOptions;

test.use({ pomadeSeed: POMADE });

/** The backend's start is over: nothing but what a test does builds the rows again. The seeded sessions
 *  have their records, and the change notice's window has passed. */
async function settled(pomade: FakePomade, backend: BackendProcess): Promise<void> {
  const recorded = async (): Promise<boolean> => {
    const got = await pomade.fake.callApi(SESSIONS_LIST_METHOD).catch(() => null);
    return isSessionsAnswer(got) && !got.indexing && got.sessions.length > 0 && got.sessions.every((s) => s.record !== null);
  };
  await expect.poll(recorded, { message: backend.output() }).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 500));
}

test("a first mate with two live crewmates is one row with their number; the crewmates have none, whatever they need, and the badge ignores them", async ({ page, openShell, pomade, backend }) => {
  const { panel } = await openShell(page);
  await expect(panel.getByTestId("live-row"), backend.output()).toHaveCount(4);
  await expect(panel.getByTestId("live-role")).toHaveCount(0);

  // The reports come while the tabs are live; no transcript is there yet.
  await settled(pomade, backend);
  await PROVIDER.reportAgent(pomade.fake);
  expect(await PROVIDER.reportSessions(pomade.fake, [mate, crew, crew2])).toEqual([]);
  await expect(panel.getByTestId("live-role-head")).toHaveText(["First mates1"]);
  const row = panel.getByTestId("live-group-row");
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId("live-group-row-name")).toHaveText("Learning");
  await expect(row.getByTestId("live-group-row-state")).toHaveText("Needs you");
  await expect(row.getByTestId("live-group-row-started")).toHaveText("2 crewmates working");
  await expect(row.getByTestId("provider-icon")).toBeVisible();
  await expect(row).toHaveAttribute("title", /^First mate · Learning\nNeeds you since .+, 2 crewmates working — opens the first mate’s page$/);
  // Only the user's own session is left under the projects; the section stands above them.
  await expect(panel.getByTestId("live-group-head")).toHaveText(["Alphacurrent1"]);
  await expect(panel.getByTestId("live-row")).toHaveCount(1);
  await expect(panel.getByTestId("live-now-count")).toHaveText("1 needs you");
  const top = async (testId: string): Promise<number> => (await panel.getByTestId(testId).first().boundingBox())?.y ?? Number.NaN;
  expect(await top("live-role")).toBeLessThan(await top("live-group"));

  // A crewmate that needs the user is its provider's to tell.
  pomade.fake.updateAgentTab("tab-crew", { state: "needs-you" });
  await expect(row.getByTestId("live-group-row-started")).toHaveText("1 crewmate working");
  await expect.poll(() => pomade.fake.badges).toEqual({ agents: { count: 1, urgent: true } });
  pomade.fake.updateAgentTab("tab-mate", { state: "working" });
  await expect(row.getByTestId("live-group-row-state")).toHaveText("Working");
  await expect.poll(() => pomade.fake.badges).toEqual({});
  pomade.fake.updateAgentTab("tab-crew", { state: "exited" });
  pomade.fake.updateAgentTab("tab-crew-2", { state: "idle" });
  await expect(row.getByTestId("live-group-row-started")).toHaveText("no crewmates working");

  // After /clear the first mate is another session of the same member: its crewmates are still its own.
  pomade.fake.updateAgentTab("tab-crew-2", { state: "working" });
  pomade.fake.updateAgentTab("tab-mate", { sessionId: MATE_AGAIN });
  await PROVIDER.reportSessions(pomade.fake, PROVIDER.reports.firstMateRenewed);
  await expect(row.getByTestId("live-group-row-started")).toHaveText("1 crewmate working");
});

test("the badge follows a report made after the tab is live, before the panel was ever opened", async ({ pomade, backend }) => {
  pomade.fake.updateAgentTab("tab-crew", { state: "needs-you" });
  await expect.poll(() => pomade.fake.badges, { message: backend.output() }).toEqual({ agents: { count: 2, urgent: true } });
  await settled(pomade, backend);
  await PROVIDER.reportSessions(pomade.fake, [crew]);
  await expect.poll(() => pomade.fake.badges).toEqual({ agents: { count: 1, urgent: true } });
});

test("a click opens the page the provider reported; when it cannot, the panel says so and nothing moves", async ({ page, openShell, pomade, backend }) => {
  await apiServed(pomade, backend.output);
  const absent = createTestProvider({ appId: "quay", groupId: "home", sessionIds: { firstMate: MATE_HOME } });
  await PROVIDER.reportAgent(pomade.fake);
  await PROVIDER.reportSessions(pomade.fake, [mate]);
  await absent.reportSessions(pomade.fake, absent.reports.started.slice(0, 1).map(({ live: _live, ...session }) => session));
  const { panel } = await openShell(page);
  await expect(panel.getByTestId("live-group-row"), backend.output()).toHaveCount(1);
  await panel.getByTestId("live-group-row").click();
  await expect.poll(() => pomade.fake.openedPages).toEqual([PAGE]);
  await expect(panel.getByTestId("live-now-failed")).toHaveCount(0);

  // Two providers with the same role have a section each; the second one's app is not there.
  pomade.fake.updateAgentTab("tab-own", { sessionId: MATE_HOME });
  await expect(panel.getByTestId("live-role-head")).toHaveText(["First mates1", "First mates1"]);
  await panel.locator('[data-testid="live-group-row"][data-tab="tab-own"]').click();
  const failed = panel.getByTestId("live-now-failed");
  await expect(failed).toHaveText("The first mate’s page was not opened.");
  await expect(failed).toHaveAttribute("title", /quay/);
  await shoot(page, "failed");
  expect(pomade.fake.openedPages).toEqual([PAGE]);
  expect(pomade.fake.focusedAgentTabs).toEqual([]);
  expect(pomade.fake.openedTabs).toEqual([]);
});

test("without a page, a click focuses the tab, or opens the session when the tab is a group's own", async ({ page, openShell, pomade, backend }) => {
  await apiServed(pomade, backend.output);
  await PROVIDER.reportSessions(pomade.fake, [pageless, mateHome]);
  pomade.fake.updateAgentTab("tab-own", { sessionId: MATE_HOME });
  const { panel } = await openShell(page);
  await expect(panel.getByTestId("live-group-row"), backend.output()).toHaveCount(2);
  await panel.locator('[data-testid="live-group-row"][data-tab="tab-own"]').click();
  await expect.poll(() => pomade.fake.focusedAgentTabs).toEqual(["tab-own"]);
  expect(pomade.fake.openedTabs).toEqual([]);

  await panel.locator('[data-testid="live-group-row"][data-tab="tab-mate"]').click();
  await expect.poll(() => pomade.fake.openedTabs).toEqual([expect.objectContaining({ kind: "app", projectId: "alpha", route: `sessions/${MATE}?project=__all__` })]);
  expect(pomade.fake.activeProject.id).toBe("alpha");
  expect(pomade.fake.focusedAgentTabs).toEqual(["tab-own"]);
  expect(pomade.fake.openedPages).toEqual([]);
  await expect(panel.getByTestId("live-now-failed")).toHaveCount(0);

  // The Workspace's tab lists every session itself.
  pomade.fake.setActiveProject(null);
  await panel.locator('[data-testid="live-group-row"][data-tab="tab-mate"]').click();
  await expect.poll(() => pomade.fake.openedTabs).toHaveLength(2);
  expect(pomade.fake.openedTabs[1]).toEqual({ kind: "app", projectId: "__workspace__", route: `sessions/${MATE}?project=__all__` });
});

test("what a provider reports shows as text, and several roles are counted together", async ({ page, openShell, pomade, backend }) => {
  const role = { id: "first-mate", label: "<b>Mate</b>", labelMany: "<b>Mates</b> of a very long and winding name" };
  const lookout = { id: CREW_2, member: "lookout:1", role: { id: "lookout", label: "Lookout", labelMany: "Lookouts" }, place: { project: "beta" }, startedBy: CREW };
  await apiServed(pomade, backend.output);
  await PROVIDER.reportAgent(pomade.fake);
  await PROVIDER.reportSessions(pomade.fake, [{ ...mate, role }, crew, lookout, { ...mateHome, role }]);
  pomade.fake.updateAgentTab("tab-own", { sessionId: MATE_HOME });
  const { panel } = await openShell(page);
  await expect(panel.getByTestId("live-role-head"), backend.output()).toHaveText([`${role.labelMany}2`]);
  expect(await panel.getByTestId("live-now-panel").evaluate((el) => el.querySelectorAll("b").length)).toBe(0);
  // Needs you first; the crewmate's lookout counts for the first mate that started the crewmate.
  await expect(panel.getByTestId("live-group-row-started")).toHaveText(["2 sessions working", "no sessions working"]);
  await expect(panel.getByTestId("live-group-row").first()).toHaveAttribute("title", /, 1 crewmate and 1 lookout working — opens the <b>Mate<\/b>’s page$/);
  expect(await panel.locator("body").evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await shoot(page, "long-role");
});

test("sessions their provider runs itself show like those in tabs: a row for the first mate that opens its page, none for the crewmate, in no tab; they are over when the provider stops", async ({ page, openShell, pomade, sandbox, backend }) => {
  const story = createTestProvider({ groupId: "home", sessionIds: { firstMate: MATE_HOME, crewmate: LOOKOUT } });
  const [chief, hand] = story.reports.started as [ProviderSession, ProviderSession];
  const { page: _none, ...working } = hand;
  await apiServed(pomade, backend.output);
  await story.reportAgent(pomade.fake);
  expect(await story.reportSessions(pomade.fake, [chief, working])).toEqual([]);
  const cwd = projectFolder(sandbox, "alpha");
  const at = new Date(Date.now() + 1000).toISOString();
  await claudeSession(sandbox, LOOKOUT, prompt("Read the brief, then start.", at, cwd) + answer({ model: "claude-opus-5-6", input: 10, output: 1000, at, cwd }));

  const { panel, tabFrame } = await openShell(page);
  const row = panel.getByTestId("live-group-row");
  await expect(row, backend.output()).toHaveCount(1);
  await expect(row.getByTestId("live-group-row-name")).toHaveText("Home");
  await expect(row.getByTestId("live-group-row-state")).toHaveText("Idle");
  await expect(row.getByTestId("live-group-row-started")).toHaveText("1 crewmate working");
  await expect(panel.getByTestId("live-row")).toHaveCount(4);
  await shoot(page, "provider-run");
  await row.click();
  await expect.poll(() => pomade.fake.openedPages).toEqual([{ app: "harbor", page: { screen: { screen: "bridge", key: "home" } } }]);
  expect(pomade.fake.focusedAgentTabs).toEqual([]);

  // In Sessions the crewmate is Working; without a page it can be neither opened nor resumed.
  await panel.getByTestId("open-sessions").click();
  const tab = tabFrame("alpha");
  const session = tab.locator(`[data-testid="session-row"][data-session-id="${LOOKOUT}"]`);
  await expect(session.getByTestId("live-mark")).toHaveAttribute("data-state", "working");
  await session.click();
  await expect(tab.getByText("The app that started it runs it now, so it cannot be resumed.")).toBeVisible();
  await shoot(page, "provider-run-session");

  pomade.fake.emitEvent("app.backend", { app: "harbor", state: "stopped" });
  await expect(session.getByTestId("live-mark")).toHaveCount(0);
  await expect(row).toHaveCount(0);
  await story.reportSessions(pomade.fake, [chief]);
  await expect(row).toHaveCount(1);
});

test.describe("beside the user's own sessions", () => {
  test.use({
    viewport: { width: 1600, height: 898 },
    pomadeSeed: {
      ...POMADE,
      agentTabs: [
        ...POMADE.agentTabs,
        { tabId: "tab-home", projectId: "__workspace__", groupId: "home", agentId: "claude", sessionId: MATE_HOME, state: "working" },
        { tabId: "tab-beta", projectId: "beta", agentId: "codex", sessionId: null, state: "needs-you" },
      ],
    },
  });

  test("looks as agreed", async ({ page, openShell, pomade, backend }) => {
    await apiServed(pomade, backend.output);
    await PROVIDER.reportAgent(pomade.fake);
    await PROVIDER.reportSessions(pomade.fake, [mate, crew, crew2, mateHome]);
    const { panel } = await openShell(page);
    const rows = panel.getByTestId("live-group-row");
    await expect(rows.getByTestId("live-group-row-name"), backend.output()).toHaveText(["Learning", "Home"]);
    // A group's row is as high as the others, its icon on the line of its name.
    const height = (await panel.getByTestId("live-row").first().boundingBox())?.height;
    for (const row of await rows.all()) expect((await row.boundingBox())?.height).toBe(height);
    await shoot(page, "panel");
    await rows.first().hover();
    await shoot(page, "panel-hover");
  });
});
