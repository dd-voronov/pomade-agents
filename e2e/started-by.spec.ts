// Sessions an agent provider runs, in the Sessions tab, through the built backend and the fake Pomade: an
// invented provider reports a first mate for a group and two crewmates on tasks. Each shows its mark — in
// the table, in one too narrow for the Agent column, and in the list beside the panel — under its task's
// project or the Workspace; the panel links to the session that started it and to those it started,
// across tabs; the Started by filter works by click and by route; the search finds a task and a role.
// Reported texts show as text, and a long one breaks no row. A session with a page of its own opens it in
// the provider's app, never an agent tab; a group's session shows its days active and has no Move to project.

import type { FrameLocator, Locator, Page } from "@playwright/test";
import { createTestProvider } from "pomade-kit/fake-host";
import type { JsonValue, ProviderSession } from "pomade-kit/protocol";

import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { RUN_STARTED_EVENT, type AgentRunStarted } from "../src/shared/runner-events.ts";
import { SESSIONS_LIST_METHOD, SESSIONS_OPEN_METHOD, SESSIONS_RENAME_METHOD, isSessionsAnswer, type Session } from "../src/shared/sessions.ts";
import { sessionsFilterRoute, sessionsRoute } from "../src/ui/core/routes.ts";
import { allProjectsFrame, expect, test, type Shell } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const SEEDED = "5b0e8f52-3c1d-4a7e-9f21-6d8c0b4a7e13";
const MATE = "0c061000-0000-4000-8000-000000000001";
const TIMER = "0c061000-0000-4000-8000-000000000002";
const CARDS = "0c061000-0000-4000-8000-000000000003";
const MINE = "0c061000-0000-4000-8000-000000000004";
const RUN = "0c061000-0000-4000-8000-000000000005";
const MATE_AGAIN = "0c061000-0000-4000-8000-000000000006";
const NAMES: Record<string, string> = { [MATE]: "Quizzes and cards", [TIMER]: "Timer for exam mode", [CARDS]: "Swipe to the next card", [MINE]: "Explain the scoring rules", [RUN]: "Weekly link check" };

const PROVIDER = createTestProvider({ projectId: "beta", groupId: "learning", sessionIds: { firstMate: MATE, crewmate: TIMER } });
const [mate, crewmate] = PROVIDER.reports.started;
if (mate === undefined || crewmate === undefined) throw new Error("the test provider reports a first mate and a crewmate");
/** A crewmate has no page of its own in the provider's app. */
const { page: _page, ...timer } = crewmate;
const cards: ProviderSession = { ...timer, id: CARDS, member: "crewmate:card-2", task: { id: "card-2", label: "CARD-2", title: "Turn cards with a finger", closed: false }, place: { project: "alpha" } };
const THREE = [mate, timer, cards];

test.use({
  viewport: { width: 1500, height: 800 },
  pomadeSeed: {
    projects: [
      { id: "alpha", name: "Alpha", root: "Projects/alpha", group: "learning" },
      { id: "beta", name: "Beta", root: "Projects/beta", group: "learning" },
    ],
    groups: [{ id: "learning", name: "Learning" }],
    apps: { harbor: { screens: { bridge: { title: "Bridge" } } } },
  },
});

async function sessions(pomade: FakePomade): Promise<Session[]> {
  const got = await pomade.fake.callApi(SESSIONS_LIST_METHOD).catch(() => null);
  return isSessionsAnswer(got) && !got.indexing ? got.sessions : [];
}
const sessionOf = async (pomade: FakePomade, id: string): Promise<Session | undefined> => (await sessions(pomade)).find((s) => s.id === id);

/** `ids` as sessions of the built-in `claude` in Alpha's folder, wherever their report places them: the first the latest. */
async function transcripts(sandbox: Sandbox, ids: readonly string[]): Promise<void> {
  const cwd = projectFolder(sandbox, "alpha");
  for (const [i, id] of ids.entries()) {
    const at = new Date(Date.now() + (ids.length - i) * 1000).toISOString();
    await claudeSession(sandbox, id, prompt("Read the brief, then start.", at, cwd) + answer({ model: "claude-opus-5-6", input: 20_000, output: 1000, at, cwd }));
  }
}

/** The first mate and its crewmates, one session of the user's, one unattended run, and the seeded sessions. */
async function seedSessions(pomade: FakePomade, sandbox: Sandbox, reports: ProviderSession[] = THREE): Promise<void> {
  await expect.poll(async () => (await sessionOf(pomade, SEEDED))?.record?.status).toBe("finished");
  await PROVIDER.reportAgent(pomade.fake);
  expect(await PROVIDER.reportSessions(pomade.fake, reports)).toEqual([]);
  await transcripts(sandbox, [MATE, TIMER, CARDS, MINE, RUN]);
  const run: AgentRunStarted = {
    job: "link-check", name: "Link check", run: "run-1", kind: "agent", folder: "Projects/alpha", project: "alpha", trigger: "schedule",
    sessionId: RUN, agent: "claude", mode: "auto", cwd: projectFolder(sandbox, "alpha"), startedByRunner: true, startedAt: new Date().toISOString(),
  };
  await expect.poll(() => pomade.fake.subscriptions).toContain(RUN_STARTED_EVENT);
  pomade.fake.emitEvent(RUN_STARTED_EVENT, run as unknown as JsonValue);
  for (const id of [MATE, TIMER, CARDS, MINE, RUN]) {
    await expect.poll(async () => (await sessionOf(pomade, id))?.record?.status).toBe("active");
    await pomade.fake.callApi(SESSIONS_RENAME_METHOD, { id, name: NAMES[id] ?? "" });
  }
  await expect.poll(async () => (await sessionOf(pomade, RUN))?.record?.startedByRunner).toEqual({ job: "Link check" });
}

async function openSessions(page: Page, openShell: (page: Page) => Promise<Shell>, pomade: FakePomade, projectId: string | null): Promise<{ shell: Shell; frame: FrameLocator }> {
  pomade.fake.setActiveProject(projectId);
  const shell = await openShell(page);
  await shell.panel.getByTestId("open-sessions").click();
  return { shell, frame: shell.tabFrame(projectId ?? "__workspace__") };
}

const row = (frame: FrameLocator, id: string): Locator => frame.locator(`[data-testid="session-row"][data-session-id="${id}"]`);
const mark = (at: Locator): Locator => at.getByTestId("session-mark");
const started = (frame: FrameLocator): Locator => frame.getByTestId("started-session");
const rowIds = (frame: FrameLocator): Promise<string[]> =>
  frame.getByTestId("session-row").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-session-id") ?? "").sort());
const colours = (at: Locator): Promise<string[]> => at.evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor]);
const box = async (at: Locator): Promise<{ left: number; right: number; top: number; bottom: number }> => {
  const { x, y, width, height } = (await at.boundingBox()) ?? { x: NaN, y: NaN, width: NaN, height: NaN };
  return { left: x, right: x + width, top: y, bottom: y + height };
};

test("a first mate and two crewmates show as three linked sessions with their marks, the crewmates under their tasks' projects", async ({ page, openShell, pomade, sandbox, backend }) => {
  await seedSessions(pomade, sandbox);
  const { shell, frame } = await openSessions(page, openShell, pomade, null);

  // The table: the mark follows the agent; a first mate is the Workspace's.
  await expect(frame.getByTestId("sessions-table"), { message: backend.output() }).toBeVisible();
  for (const [id, project, text, title] of [
    [MATE, "Workspace", "First mate", "First mate · Learning, started by Harbor"],
    [TIMER, "Beta", "QUIZ-3", "Crewmate · QUIZ-3, started by Harbor"],
    [CARDS, "Alpha", "CARD-2", "Crewmate · CARD-2, started by Harbor"],
  ] as const) {
    await expect(row(frame, id).getByTestId("cell-project")).toHaveText(project);
    await expect(row(frame, id).getByTestId("cell-agent")).toHaveText(`claude${text}`);
    await expect(mark(row(frame, id).getByTestId("cell-agent"))).toHaveAttribute("title", title);
    await expect(row(frame, id).getByTestId("cell-name").getByTestId("kind-icon")).toHaveAttribute("data-kind", "crew");
    await expect(row(frame, id).getByTestId("cell-model")).toHaveText("claude-opus-5-6 · high");
  }
  await expect(mark(row(frame, MINE))).toHaveCount(0);
  await expect(mark(row(frame, RUN))).toHaveCount(0);
  // A group's mark is of another colour than a task's.
  const [ofGroup, ofTask] = [await colours(mark(row(frame, MATE))), await colours(mark(row(frame, TIMER)))];
  expect(ofGroup[0]).not.toBe(ofTask[0]);
  expect(ofGroup[1]).not.toBe(ofTask[1]);
  expect(await colours(mark(row(frame, CARDS)))).toEqual(ofTask);

  // The first mate's panel lists both; one leads to the crewmate, whose note leads back.
  await row(frame, MATE).click();
  const panel = frame.getByTestId("detail-panel");
  await expect(panel.getByTestId("reported-note")).toHaveText("First mate · Learning. Run by Harbor.");
  await expect(started(frame)).toHaveCount(2);
  await expect(started(frame).first()).toContainText(/^Timer for exam modeCrewmate · QUIZ-3~\$/);
  await expect(panel.getByTestId("started-sum")).toHaveText(/^2 · ~\$/);
  await expect(panel.getByTestId("started-more")).toHaveCount(0);
  await started(frame).first().click();
  await expect(panel).toHaveAttribute("data-session-id", TIMER);
  await expect(panel.getByTestId("reported-note")).toHaveText("Crewmate · QUIZ-3. Started by First mate · Learning.");
  await expect(panel.getByTestId("started-sessions")).toHaveCount(0);

  // The list beside the panel: the mark follows the agent in the second line.
  await expect(row(frame, TIMER).getByTestId("row-meta")).toHaveText("Beta · claudeQUIZ-3 · claude-opus-5-6 · high");
  await expect(row(frame, MATE).getByTestId("row-meta")).toContainText("claudeFirst mate");
  await panel.getByTestId("started-by").click();
  await expect(panel).toHaveAttribute("data-session-id", MATE);

  // A project's tab does not list the first mate: the link opens it in the app's second tab, in the same project.
  pomade.fake.setActiveProject("beta");
  await shell.panel.getByTestId("open-sessions").click();
  const beta = shell.tabFrame("beta");
  await expect(row(beta, TIMER)).toBeVisible();
  expect(await rowIds(beta)).toEqual([TIMER]);
  await row(beta, TIMER).click();
  await beta.getByTestId("started-by").click();
  await expect.poll(() => pomade.fake.openedTabs.at(-1)).toMatchObject({ kind: "app", projectId: "beta", route: `${sessionsRoute(MATE)}?project=__all__` });
  expect(pomade.fake.activeProject.id).toBe("beta");
  await expect((await allProjectsFrame(page, pomade, "beta")).getByTestId("detail-panel")).toHaveAttribute("data-session-id", MATE);
});

test("a table too narrow for the Agent column shows the mark after the name", async ({ page, openShell, pomade, sandbox, backend }) => {
  await seedSessions(pomade, sandbox);
  const { frame } = await openSessions(page, openShell, pomade, null);
  await expect(mark(row(frame, TIMER)), { message: backend.output() }).toBeVisible();
  await page.setViewportSize({ width: 800, height: 800 });
  await expect(row(frame, TIMER).getByTestId("cell-agent")).toHaveCount(0);
  await expect(mark(row(frame, TIMER).getByTestId("cell-name"))).toHaveText("QUIZ-3");
  await expect(mark(row(frame, MATE).getByTestId("cell-name"))).toHaveText("First mate");
  const [name, chip] = [await box(row(frame, TIMER).getByTestId("session-name")), await box(mark(row(frame, TIMER)))];
  expect(chip.left).toBeGreaterThan(name.right);
});

test("Started by: Me leaves out the provider's sessions and the unattended run; the provider is chosen by click and by route", async ({ page, openShell, pomade, sandbox, backend }) => {
  await seedSessions(pomade, sandbox);
  const { frame } = await openSessions(page, openShell, pomade, null);
  await expect(row(frame, MATE), { message: backend.output() }).toBeVisible();
  const everyone = await rowIds(frame);
  const button = frame.getByTestId("filter-startedBy");
  const item = (key: string): Locator => frame.getByTestId(`menu-item-filter-startedBy-${key}`);

  await expect(button).toHaveText("Started by");
  await button.click();
  await expect(frame.getByTestId("filter-menu").getByRole("menuitemradio")).toHaveText([`Anyone${everyone.length}`, `Me${everyone.length - 4}`, "Harbor3"]);
  await item("harbor").click();
  await expect.poll(() => rowIds(frame)).toEqual([MATE, TIMER, CARDS]);
  await expect(button).toHaveText("Started by Harbor");
  await expect(frame.getByTestId("match-count")).toHaveText("3 matches");

  await button.click();
  await item("__me__").click();
  await expect.poll(() => rowIds(frame)).toEqual(everyone.filter((id) => ![MATE, TIMER, CARDS, RUN].includes(id)));
  await expect(button).toHaveText("Started by Me");
  await button.click();
  await item("all").click();
  await expect.poll(() => rowIds(frame)).toEqual(everyone);

  // By route, as another view of the app opens it.
  pomade.fake.openAppTab({ projectId: "__workspace__", route: sessionsFilterRoute({ startedBy: "harbor" }) });
  await expect.poll(() => rowIds(frame)).toEqual([MATE, TIMER, CARDS]);
  await expect(button).toHaveText("Started by Harbor");

  // A provider with no sessions is still the chosen one, by its app id.
  pomade.fake.openAppTab({ projectId: "__workspace__", route: sessionsFilterRoute({ startedBy: "atoll" }) });
  await expect(frame.getByTestId("sessions-no-match")).toBeVisible();
  await expect(button).toHaveText("Started by atoll");
  await button.click();
  await expect(item("atoll")).toHaveAttribute("aria-checked", "true");
  await expect(item("atoll")).toHaveText("atoll0");
});

test("the search finds a session by its task's label and title, and by its role", async ({ page, openShell, pomade, sandbox, backend }) => {
  await seedSessions(pomade, sandbox);
  const { frame } = await openSessions(page, openShell, pomade, null);
  const field = frame.getByTestId("search-field");
  await expect(row(frame, MATE), { message: backend.output() }).toBeVisible();

  await field.fill("quiz-3");
  await expect.poll(() => rowIds(frame)).toEqual([TIMER]);
  await expect(mark(row(frame, TIMER)).getByTestId("search-match")).toHaveText("QUIZ-3");
  await expect(frame.getByTestId("search-snippet")).toHaveCount(0);
  await field.fill("with a finger");
  await expect.poll(() => rowIds(frame)).toEqual([CARDS]);
  await expect(row(frame, CARDS).getByTestId("search-snippet")).toHaveText("Task:Turn cards with a finger");
  await field.fill("first mate");
  await expect.poll(() => rowIds(frame)).toEqual([MATE]);
  await expect(mark(row(frame, MATE)).getByTestId("search-match")).toHaveText("First mate");
  await field.fill("crewmate");
  await expect.poll(() => rowIds(frame)).toEqual([TIMER, CARDS]);
  await expect(row(frame, TIMER).getByTestId("search-snippet")).toHaveText("Role:Crewmate");
});

test("a starter the app does not know has no link; after /clear the first mate still has its crewmates; long texts stay text in their row", async ({ page, openShell, pomade, sandbox, backend }) => {
  const label = `<img src=x onerror="document.title='broken'"> ${"A role with a very long name ".repeat(5)}`.trim();
  const odd: ProviderSession = { ...cards, role: { ...cards.role, label }, task: { id: "long", label: `LONG-${"9".repeat(120)}`, closed: false }, startedBy: "0c061000-0000-4000-8000-00000000dead", page: { tab: { route: "tasks/long" } } };
  await seedSessions(pomade, sandbox, [mate, timer, odd, { ...mate, id: MATE_AGAIN }]);
  await transcripts(sandbox, [MATE_AGAIN]);
  await expect.poll(async () => (await sessionOf(pomade, MATE_AGAIN))?.reported?.member).toBe("first-mate:1");
  const { frame } = await openSessions(page, openShell, pomade, null);
  await expect(row(frame, CARDS), { message: backend.output() }).toBeVisible();

  /** The mark stays in its cell, on a row as high as any other. */
  const fits = async (cell: string): Promise<void> => {
    const [chip, around, long, plain] = [await box(mark(row(frame, CARDS))), await box(row(frame, CARDS).getByTestId(cell)), await box(row(frame, CARDS)), await box(row(frame, MINE))];
    expect(chip.right).toBeLessThanOrEqual(around.right);
    expect(long.bottom - long.top).toBe(plain.bottom - plain.top);
  };
  await fits("cell-agent");
  expect((await row(frame, CARDS).getByText("claude", { exact: true }).boundingBox())?.width).toBeGreaterThan(30);
  await page.setViewportSize({ width: 800, height: 800 });
  await expect(row(frame, CARDS).getByTestId("cell-agent")).toHaveCount(0);
  await fits("cell-name");
  await page.setViewportSize({ width: 1500, height: 800 });

  await row(frame, CARDS).click();
  await fits("row-meta");
  // However narrow the list, both marks stay whole: what stands around them gives way.
  for (const width of [1500, 1160, 1080]) {
    await page.setViewportSize({ width, height: 800 });
    for (const id of [MATE, TIMER]) {
      const [chip, around] = [await box(mark(row(frame, id))), await box(row(frame, id).getByTestId("row-meta"))];
      expect(chip.right, `${id} in a window ${width} px wide`).toBeLessThanOrEqual(around.right);
      expect(await row(frame, id).locator('[data-part="agent"]').evaluate((el) => el.scrollWidth - el.clientWidth), `the agent of ${id} at ${width} px`).toBe(0);
      expect(await mark(row(frame, id)).evaluate((el) => [...el.querySelectorAll("*")].every((part) => part.scrollWidth <= part.clientWidth || part.tagName !== "SPAN"))).toBe(true);
    }
  }
  await page.setViewportSize({ width: 1500, height: 800 });
  const panel = frame.getByTestId("detail-panel");
  await expect(panel.getByTestId("reported-note")).toContainText(label);
  await expect(panel.getByTestId("reported-note")).toContainText("Started by a session that is not listed.");
  await expect(panel.getByTestId("started-by")).toHaveCount(0);
  await expect(panel.locator('img:not([data-testid="provider-icon"])')).toHaveCount(0);
  await expect(panel.getByTestId("detail-open")).toHaveText(`Open ${label}`);
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);

  await row(frame, MATE_AGAIN).click();
  await expect(panel).toHaveAttribute("data-session-id", MATE_AGAIN);
  await expect(started(frame)).toHaveCount(1);
  await started(frame).click();
  await expect(panel).toHaveAttribute("data-session-id", TIMER);
});

test("a first mate opens on its provider's page from the panel, the row, its menu, Enter and a double-click, never in an agent tab; a crewmate resumes as any session", async ({ page, openShell, pomade, sandbox, backend }) => {
  await seedSessions(pomade, sandbox);
  const { shell, frame } = await openSessions(page, openShell, pomade, null);
  await expect(row(frame, MATE), { message: backend.output() }).toBeVisible();
  const PAGE = { app: "harbor", page: { screen: { screen: "bridge", key: "learning" } } };
  /** The page came in front once more. */
  let times = 0;
  const opened = async (): Promise<void> => {
    times += 1;
    await expect.poll(() => pomade.fake.openedPages).toEqual(Array.from({ length: times }, () => PAGE));
  };
  /** The Sessions tab in front again, nothing selected in it. */
  const back = async (): Promise<void> => {
    await shell.panel.getByTestId("open-sessions").click();
    await expect(row(frame, MATE)).toBeVisible();
  };
  const menu = frame.getByTestId("row-menu");
  const panel = frame.getByTestId("detail-panel");

  // The table: the row's button, then the menu.
  await row(frame, MATE).hover();
  await expect(row(frame, MATE).getByTestId("row-open")).toHaveAttribute("title", "Open first mate");
  await row(frame, MATE).getByTestId("row-open").click();
  await opened();
  await back();
  await row(frame, MATE).click({ button: "right" });
  await expect(menu.getByTestId("menu-item-open")).toHaveText("Open first mate");
  await expect(menu.getByTestId("menu-item-rename")).toBeVisible();
  await expect(menu.getByTestId("menu-item-move")).toHaveCount(0);
  await menu.getByTestId("menu-item-open").click();
  await opened();
  await back();

  // A double-click, which also selects it; Enter; the panel's button.
  await row(frame, MATE).dblclick();
  await opened();
  await expect(panel).toHaveAttribute("data-session-id", MATE);
  await back();
  await row(frame, MATE).click();
  await page.keyboard.press("Enter");
  await opened();
  await back();
  await row(frame, MATE).click();
  const open = panel.getByTestId("detail-open");
  await expect(open).toHaveText("Open first mate");
  await expect(open).toHaveAttribute("title", "Open the first mate’s screen (Enter)");
  await expect(panel.getByTestId("detail-move")).toHaveCount(0);
  await open.click();
  await opened();
  await back();
  expect(pomade.fake.openedAgentTabs).toEqual([]);

  // `sessions.open`, which other apps may call, does not resume it either.
  await expect(pomade.fake.callApi(SESSIONS_OPEN_METHOD, { id: MATE })).rejects.toMatchObject({ code: "not-found", message: /on a page of its own/ });
  expect(pomade.fake.openedAgentTabs).toEqual([]);

  // A crewmate reports no page: Resume and Move to project, as any session.
  await row(frame, TIMER).click();
  await expect(open).toHaveText("Resume");
  await expect(panel.getByTestId("detail-move")).toBeVisible();
  await expect(panel.getByTestId("fact-days-active")).toHaveCount(0);
  await row(frame, TIMER).click({ button: "right" });
  await expect(menu.getByTestId("menu-item-open")).toHaveText("Resume");
  await expect(menu.getByTestId("menu-item-move")).toBeVisible();
});

test("a page Pomade does not open says why in the toast, Pomade's words on hover", async ({ page, openShell, pomade, sandbox, backend }) => {
  await seedSessions(pomade, sandbox, [{ ...mate, page: { screen: { screen: "attic" } } }, timer, cards]);
  const { frame } = await openSessions(page, openShell, pomade, null);
  await expect(row(frame, MATE), { message: backend.output() }).toBeVisible();
  await row(frame, MATE).hover();
  await row(frame, MATE).getByTestId("row-open").click();
  await expect(frame.getByTestId("toast-text")).toHaveText("The first mate’s page was not opened. Harbor has no such page.");
  await expect(frame.getByTestId("toast")).toHaveAttribute("title", /attic/);
  expect(pomade.fake.openedPages).toEqual([]);
  expect(pomade.fake.openedAgentTabs).toEqual([]);
});

test("Days active counts the days a first mate spent anything on, over its whole life", async ({ page, openShell, pomade, sandbox, backend }) => {
  await seedSessions(pomade, sandbox);
  const cwd = projectFolder(sandbox, "alpha");
  const noon = (daysAgo: number): string => {
    const day = new Date();
    day.setDate(day.getDate() - daysAgo);
    day.setHours(12, 0, 0, 0);
    return day.toISOString();
  };
  const spent = (daysAgo: number): string => prompt("Go on.", noon(daysAgo), cwd) + answer({ model: "claude-opus-5-6", input: 20_000, output: 1000, at: noon(daysAgo), cwd });
  // With today, four days with a turn, one of them long ago; a prompt with no answer on a fifth.
  await claudeSession(sandbox, MATE, spent(40) + spent(3) + spent(3) + prompt("Anyone there?", noon(2), cwd) + spent(1));
  const { frame } = await openSessions(page, openShell, pomade, null);
  await row(frame, MATE).click();
  await expect(frame.getByTestId("fact-days-active"), { message: backend.output() }).toHaveText("4");

  // A turn on another day: the number follows.
  await claudeSession(sandbox, MATE, spent(5));
  await expect(frame.getByTestId("fact-days-active")).toHaveText("5");
});
