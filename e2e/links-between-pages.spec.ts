// Finding your way through the pages of the tab, over the built backend and the fake Pomade: whose sessions the list shows, where a link
// opens a session of another project, and the way back after a link in the same tab. No link changes the project in front.
// Screenshots land in e2e/artifacts/.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { FrameLocator, Locator, Page } from "@playwright/test";

import { BUILT_COMMAND } from "../harness/app.ts";
import type { BackendProcess } from "../harness/backend-process.ts";
import { runCommand, shimEnv, shimHome } from "../harness/command-process.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { ANALYSIS_LIST_METHOD, type AnalysisList, type NextPrinted, type RunStarted, type WorkAnswer } from "../src/shared/analysis-runs.ts";
import { SESSIONS_SET_STATUS_METHOD } from "../src/shared/sessions.ts";
import { allProjectsFrame, apiServed, expect, graphFrame, tabButton, tabFrameElement, test, type Shell } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";
import { worksIn, type GivenWork } from "./given-works.ts";

const ARTIFACTS = fileURLToPath(new URL("./artifacts", import.meta.url));
mkdirSync(ARTIFACTS, { recursive: true });

const idOf = (n: number): string => `0c105000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const [ALOUD, SILENT, LEAD, LOOSE] = [idOf(1), idOf(2), idOf(3), idOf(4)];
/** More of Alpha's, so that its lists scroll. */
const MORE = Array.from({ length: 24 }, (_, i) => idOf(10 + i));
const QUOTE = "every question of the quiz should be read aloud";
const AT = "2026-11-12T10:00:00.000Z";
const LONG = "Please look at how the pupils find a picture for their profile, and tell me which of the three ways is the shortest one for them.";

test.use({
  viewport: { width: 1700, height: 620 },
  seed: {
    async into(sandbox) {
      const say = (id: string, cwd: string, text: string, i = 0): Promise<unknown> => {
        const at = new Date(Date.parse(AT) - i * 60_000).toISOString();
        return claudeSession(sandbox, id, prompt(text, at, cwd) + answer({ model: "claude-opus-5-6", input: 40_000, at, cwd, text: "It is done now." }));
      };
      const alpha = projectFolder(sandbox, "alpha");
      await say(ALOUD, alpha, `For Nora ${QUOTE}, so that she can play it while she walks to school and does not have to look at her phone.`);
      await say(SILENT, projectFolder(sandbox, "beta"), `In the reading room ${QUOTE.replace("should be", "is not to be")}, as the others there want to have it quiet.`);
      await say(LEAD, alpha, LONG);
      await say(LOOSE, "/elsewhere", LONG);
      for (const [i, id] of MORE.entries()) await say(id, alpha, `${LONG} Way ${i + 1}.`, i + 1);
    },
  },
});

interface World {
  backend: BackendProcess;
  pomade: FakePomade;
  sandbox: Sandbox;
  manifest: { id: string };
}

/** The two talks about the quiz analyzed, each with one piece, and more sessions of Alpha that wait, so Runs is long. */
async function analyzed({ backend, pomade, sandbox, manifest }: World): Promise<void> {
  await apiServed(pomade, backend.output);
  const told = async <T,>(args: readonly string[], stdin?: string): Promise<T> => {
    const run = await runCommand(BUILT_COMMAND, ["analysis", ...args], { ...shimEnv(sandbox, manifest.id, await shimHome(sandbox), null), CLAUDE_CODE_SESSION_ID: LEAD }, stdin);
    expect(run, args.join(" ")).toMatchObject({ code: 0, stderr: "" });
    return JSON.parse(run.stdout) as T;
  };
  const states = async (): Promise<Map<string, string>> => new Map(((await pomade.fake.callApi(ANALYSIS_LIST_METHOD, {})) as AnalysisList).items.map(({ source, state }) => [source.id, state]));
  const ids = [ALOUD, SILENT, ...MORE];
  await expect.poll(() => pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids, status: "done" }).then(() => true, () => false), { message: backend.output(), timeout: 15_000 }).toBe(true);
  await expect.poll(async () => (await states()).get(SILENT), { message: backend.output(), timeout: 15_000 }).toBe("waiting");
  const { run } = await told<RunStarted>(["start", "--session", ALOUD, "--session", SILENT]);
  const next = async (): Promise<GivenWork[]> => worksIn(await told<NextPrinted>(["next", "--run", String(run)]));
  /** Do one work as it should be. */
  const does = async ({ work, step }: GivenWork): Promise<void> => {
    const isAloud = (await told<WorkAnswer>(["work", "--id", work])).assignment.source.id === ALOUD;
    const results: Record<string, object> = {
      extract: { finds: [{ id: "s1", type: "preference", text: isAloud ? "The questions of a quiz are read aloud." : "No question is read aloud in the reading room.", confidence: "high", about: ["quizlab"], quote: isAloud ? QUOTE : "every question of the quiz is not to be read aloud" }], entities: [{ id: "quizlab", name: "QuizLab", type: "app" }] },
      review: { decisions: [{ find: "s1", decision: "keep" }] },
      merge: { verdicts: isAloud ? [] : [{ find: "s1", verdict: "new", reason: "It is about one room" }] },
      language: { finds: [] },
    };
    await told(["hand-in", "--work", work, "--skill", "2"], JSON.stringify(results[step]));
  };
  for (let given = await next(); given.length > 0; given = await next()) for (const one of given) await does(one);
  await told(["end", "--run", String(run)]);
}

const row = (tab: FrameLocator, id: string): Locator => tab.locator(`[data-testid="run"][data-id="${id}"]`);
const rows = (tab: FrameLocator): Locator => tab.getByTestId("session-row");
const panel = (tab: FrameLocator): Locator => tab.getByTestId("detail-panel");
const back = (tab: FrameLocator): Locator => tab.getByTestId("way-back");
const pick = async (tab: FrameLocator, scope: string): Promise<void> => {
  await tab.getByTestId("sessions-scope").click();
  await tab.getByTestId(`menu-item-scope-${scope}`).click();
};
const routeOf = (pomade: FakePomade, projectId: string): string | undefined => pomade.fake.appTabs.find((tab) => tab.projectId === projectId && tab.key === undefined)?.route;
const project = (pomade: FakePomade): string => pomade.fake.activeProject.id;
const secondTabs = (pomade: FakePomade): number => pomade.fake.appTabs.filter(({ key }) => key !== undefined).length;

/** Where the box that scrolls `element` is scrolled to. */
const scrolledTo = (element: Locator): Promise<number> =>
  element.evaluate((el) => {
    for (let at: Element | null = el; at !== null; at = at.parentElement) if (at.scrollTop > 0) return at.scrollTop;
    return 0;
  });

/** The tab of Alpha at `route`, `width` px wide. */
async function openAt(page: Page, openShell: (page: Page) => Promise<Shell>, pomade: FakePomade, route: string, projectId = "alpha"): Promise<FrameLocator> {
  pomade.fake.setActiveProject(projectId === "__workspace__" ? null : projectId);
  const { tabFrame } = await openShell(page);
  void pomade.fake.openAppTab({ projectId, route });
  return tabFrame(projectId);
}
const toWidth = (page: Page, width: number): Promise<void> =>
  tabFrameElement(page, "alpha").evaluate((el, w) => void Object.assign(el.style, { width: `${w}px`, height: "600px", flex: "none", position: "fixed", left: "0", top: "0", zIndex: "9" }), width);
/** The tab at each of the widths the app is looked at in. */
async function shoot(page: Page, name: string): Promise<void> {
  for (const width of [1440, 980, 560]) {
    await toWidth(page, width);
    await tabFrameElement(page, "alpha").screenshot({ path: join(ARTIFACTS, `links-${name}-${width}.png`) });
  }
  await tabFrameElement(page, "alpha").evaluate((el) => el.removeAttribute("style"));
}

test("the menu beside the title changes the list, its sums and its filters, and a reload keeps the choice", async ({ page, openShell, pomade, backend }) => {
  await apiServed(pomade, backend.output);
  await expect.poll(() => pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [ALOUD], status: "active" }).then(() => true, () => false), { message: backend.output(), timeout: 15_000 }).toBe(true);
  const tab = await openAt(page, openShell, pomade, "sessions");
  const [title, sum] = [tab.getByTestId("sessions-scope"), tab.getByTestId("sessions-count")];
  await expect(title).toHaveText("Alpha");
  const count = async (): Promise<number> => Number(await sum.getAttribute("data-count"));
  const ofAlpha = MORE.length + 2;
  /** `LOOSE`, and the three every sandbox has. */
  const ofNone = 4;
  await expect.poll(count, { message: backend.output(), timeout: 15_000 }).toBe(ofAlpha);
  await expect(tab.getByTestId("sessions-columns")).not.toContainText("Project");
  await expect(tab.getByTestId("filter-project")).toHaveCount(0);

  await tab.getByTestId("filter-folder").click();
  await tab.getByTestId("filter-menu").getByRole("menuitemradio").last().click();
  await expect(tab.getByTestId("match-count")).toBeVisible();

  await title.click();
  const menu = tab.getByTestId("scope-menu");
  await expect(menu.getByRole("menuitemradio")).toHaveText(["All projects", "Alpha", "Beta", "Workspace (no project)"]);
  await expect(menu.getByRole("menuitemradio", { checked: true })).toHaveText("Alpha");
  await expect(tab.getByTestId("scope-menu-search")).toHaveCount(0);
  await page.screenshot({ path: join(ARTIFACTS, "links-menu.png") });
  await tab.getByTestId("menu-item-scope-beta").click();
  await expect(title).toHaveText("Beta");
  // The folder was one of Alpha's.
  await expect(tab.getByTestId("match-count")).toHaveCount(0);
  await expect(rows(tab)).toHaveCount(1);
  await expect(rows(tab)).toHaveAttribute("data-session-id", SILENT);
  await expect.poll(count).toBe(1);
  await expect.poll(() => routeOf(pomade, "alpha")).toBe("sessions?project=beta");

  await page.reload();
  await expect(title).toHaveText("Beta");
  await expect(rows(tab)).toHaveCount(1);
  // Another page and back by the bar.
  await tab.getByTestId("view-roster").click();
  await tab.getByTestId("view-sessions").click();
  await expect(title).toHaveText("Beta");

  await pick(tab, "__all__");
  await expect(title).toHaveText("All projects");
  await expect.poll(count).toBe(ofAlpha + 1 + ofNone);
  await shoot(page, "all-projects");
  await expect(tab.getByTestId("sessions-columns")).toContainText("Project");
  await pick(tab, "__workspace__");
  await expect(rows(tab)).toHaveCount(ofNone);
  await expect(tab.locator(`[data-testid="session-row"][data-session-id="${LOOSE}"]`)).toBeVisible();
  await pick(tab, "alpha");
  await expect.poll(count).toBe(ofAlpha);
  await expect.poll(() => routeOf(pomade, "alpha")).toBe("sessions");
  expect(project(pomade)).toBe("alpha");
  expect(secondTabs(pomade)).toBe(0);
});

test.describe("many projects", () => {
  test.use({ pomadeSeed: { projects: [{ id: "alpha", name: "Alpha", root: "Projects/alpha" }, { id: "beta", name: "Beta", root: "Projects/beta" }, ...Array.from({ length: 14 }, (_, i) => ({ id: `quiz-${i + 1}`, name: `QuizLab ${i + 1}`, root: `Projects/quiz-${i + 1}` }))] } });

  test("the menu is searched, and the first found is taken from the keyboard", async ({ page, openShell, pomade, backend }) => {
    await apiServed(pomade, backend.output);
    const tab = await openAt(page, openShell, pomade, "sessions");
    await expect(rows(tab).first(), backend.output()).toBeVisible();
    await tab.getByTestId("sessions-scope").click();
    const search = tab.getByTestId("scope-menu-search");
    await expect(search).toBeFocused();
    await page.screenshot({ path: join(ARTIFACTS, "links-menu-many.png") });
    await search.fill("nothing like it");
    await expect(tab.getByTestId("scope-menu")).toContainText("Nothing found");
    await search.fill("bet");
    await expect(tab.getByTestId("scope-menu").getByRole("menuitemradio")).toHaveText(["Beta"]);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(tab.getByTestId("sessions-scope")).toHaveText("Beta");
  });
});

test("a session of another project opens in the second tab of this one, used again, where every link stays", async ({ page, openShell, pomade, backend, sandbox, manifest }) => {
  test.setTimeout(90_000);
  await analyzed({ backend, pomade, sandbox, manifest });
  const tab = await openAt(page, openShell, pomade, "analysis/runs");
  for (const times of [1, 2]) {
    await row(tab, SILENT).getByTestId("run-main").click();
    const second = await allProjectsFrame(page, pomade, "alpha");
    await expect(panel(second)).toHaveAttribute("data-session-id", SILENT);
    await expect(second.getByTestId("sessions-scope")).toHaveText("All projects");
    await expect.poll(() => pomade.fake.openedTabs.filter((one) => one.kind === "app" && one.route.startsWith(`sessions/${SILENT}`))).toHaveLength(times);
    expect([project(pomade), secondTabs(pomade)]).toEqual(["alpha", 1]);
    // The page it came from has not moved, and has nothing to step back from.
    expect(routeOf(pomade, "alpha")).toBe("analysis/runs");
    await tabButton(page, pomade, "alpha").click();
    await expect(tab.getByTestId("runs")).toBeVisible();
    await expect(back(tab)).toHaveCount(0);
  }

  // In the second tab each session is in the list.
  await row(tab, SILENT).getByTestId("run-main").click();
  const second = await allProjectsFrame(page, pomade, "alpha");
  await expect(panel(second)).toHaveAttribute("data-session-id", SILENT);
  await expect(tab.getByTestId("runs")).toBeHidden();
  await page.screenshot({ path: join(ARTIFACTS, "links-second-tab.png") });
  await second.getByTestId("view-analysis").click();
  await second.getByRole("button", { name: "Runs", exact: true }).click();
  for (const id of [ALOUD, SILENT]) {
    await row(second, id).getByTestId("run-main").click();
    await expect(panel(second)).toHaveAttribute("data-session-id", id);
    await back(second).click();
    await expect(second.getByTestId("runs")).toBeVisible();
  }

  // A tab whose list was changed to all projects holds them too.
  await tabButton(page, pomade, "alpha").click();
  await tab.getByTestId("view-sessions").click();
  await pick(tab, "__all__");
  await tab.getByTestId("view-analysis").click();
  await row(tab, SILENT).getByTestId("run-main").click();
  await expect(panel(tab)).toHaveAttribute("data-session-id", SILENT);
  expect(routeOf(pomade, "alpha")).toBe(`sessions/${SILENT}/results?project=__all__`);
  expect([project(pomade), secondTabs(pomade)]).toEqual(["alpha", 1]);
});

test("links leave a way back, one step each, to pages as they were left", async ({ page, openShell, pomade, backend, sandbox, manifest }) => {
  test.setTimeout(90_000);
  await analyzed({ backend, pomade, sandbox, manifest });
  const tab = await openAt(page, openShell, pomade, "analysis/runs");
  const waiting = tab.getByTestId("runs-waiting").getByTestId("run");
  await expect(row(tab, ALOUD)).toBeVisible();
  await expect(back(tab)).toHaveCount(0);
  await tab.getByTestId("runs-waiting").getByTestId("show-all").click();
  await expect(waiting).toHaveCount(MORE.length);
  await row(tab, ALOUD).getByTestId("run-details").click();
  await expect(row(tab, ALOUD).getByTestId("run-opened")).toContainText("Merge");
  await row(tab, ALOUD).getByTestId("run-opened").scrollIntoViewIfNeeded();
  const left = await scrolledTo(row(tab, ALOUD));
  expect(left).toBeGreaterThan(0);

  await row(tab, ALOUD).getByTestId("run-main").click();
  await expect(panel(tab)).toHaveAttribute("data-session-id", ALOUD);
  await expect(back(tab)).toHaveText("Back to Runs");
  // Another session, chosen in the list, is no step.
  await rows(tab).filter({ hasText: "Way 2." }).click();
  await expect(panel(tab)).toHaveAttribute("data-session-id", MORE[1] ?? "");
  await expect(back(tab)).toHaveText("Back to Runs");
  await tab.locator(`[data-session-id="${ALOUD}"][data-testid="session-row"]`).click();
  const results = tab.getByTestId("session-results");
  await results.getByTestId("results-toggle").click();
  await results.getByRole("button", { name: "The questions of a quiz are read aloud." }).click();
  await expect(tab.getByTestId("node-text")).toContainText("The questions of a quiz are read aloud.");
  await expect(back(tab)).toHaveText("Back to Sessions");
  await shoot(page, "way-back");
  // A page that does not show hears no keys: Esc would close the panel of the session.
  await tab.getByTestId("node-text").click();
  await page.keyboard.press("Escape");

  await back(tab).click();
  await expect(panel(tab)).toHaveAttribute("data-session-id", ALOUD);
  await expect(results.getByTestId("results-toggle")).toHaveAttribute("aria-expanded", "true");
  expect(routeOf(pomade, "alpha")).toBe(`sessions/${ALOUD}/results`);
  await expect(back(tab)).toHaveText("Back to Runs");
  await back(tab).click();
  await expect(row(tab, ALOUD).getByTestId("run-opened")).toBeVisible();
  await expect(waiting).toHaveCount(MORE.length);
  expect(await scrolledTo(row(tab, ALOUD))).toBe(left);
  await expect(row(tab, ALOUD).getByTestId("run-main")).toBeFocused();
  await expect(back(tab)).toHaveCount(0);
  expect(routeOf(pomade, "alpha")).toBe("analysis/runs");

  // In a narrow tab it is an icon that says where it leads.
  await row(tab, ALOUD).getByTestId("run-main").click();
  await toWidth(page, 560);
  await expect(back(tab).locator("span")).toBeHidden();
  await expect(back(tab)).toHaveAttribute("title", "Back to Runs, as you left it");
  await expect(tab.getByRole("button", { name: "Back to Runs" })).toBeVisible();
  // A page chosen in the bar ends it.
  await tab.getByTestId("view-roster").click();
  await expect(back(tab)).toHaveCount(0);
  await tab.getByTestId("view-analysis").click();
  await expect(tab.getByTestId("runs")).toBeVisible();
  await expect(back(tab)).toHaveCount(0);
  await expect(tab.getByTestId("run-opened")).toHaveCount(0);
  expect([project(pomade), secondTabs(pomade)]).toEqual(["alpha", 0]);
});

test("a number of a merge opens the Graph in this tab from Runs, with a way back, and in a tab of its own from a session", async ({ page, openShell, pomade, backend, sandbox, manifest }) => {
  test.setTimeout(90_000);
  await analyzed({ backend, pomade, sandbox, manifest });
  const tab = await openAt(page, openShell, pomade, "analysis/runs");
  const graphOfAloud = `analysis/graph?session-id=${ALOUD}&outcome=new`;
  await row(tab, ALOUD).getByTestId("run-details").click();
  await row(tab, ALOUD).locator('[data-testid="gave-new"]:visible').click();
  await expect(tab.getByTestId("chip-session-id")).toBeVisible();
  await expect(tab.getByTestId("chip-outcome")).toBeVisible();
  await expect(tab.getByTestId("piece-row")).toHaveCount(1);
  expect(routeOf(pomade, "alpha")).toBe(graphOfAloud);
  await expect(back(tab)).toHaveText("Back to Runs");
  await shoot(page, "merge-number");

  // On to the piece's session: the Graph that is left hears no keys and moves nothing.
  await tab.getByTestId("piece-row").click();
  await tab.getByTestId("node").getByRole("button", { name: /^For Nora/ }).click();
  await expect(panel(tab)).toHaveAttribute("data-session-id", ALOUD);
  const there = routeOf(pomade, "alpha");
  expect(there).toMatch(new RegExp(`^sessions/${ALOUD}`));
  await page.keyboard.press("/");
  await expect(tab.getByTestId("search-field")).toBeFocused();
  expect(routeOf(pomade, "alpha")).toBe(there);
  await back(tab).click();
  await expect(tab.getByTestId("node-text")).toBeVisible();
  await expect(tab.getByTestId("chip-outcome")).toBeVisible();
  await back(tab).click();
  await expect(row(tab, ALOUD).getByTestId("run-opened")).toBeVisible();
  await expect(back(tab)).toHaveCount(0);

  await row(tab, ALOUD).getByTestId("run-main").click();
  const results = tab.getByTestId("session-results");
  await results.getByTestId("how").click();
  await results.locator('[data-testid="gave-new"]:visible').click();
  const graph = await graphFrame(page, pomade, "alpha");
  await expect(graph.getByTestId("piece-row")).toHaveCount(1);
  await expect(back(graph)).toHaveCount(0);
  await tabButton(page, pomade, "alpha").click();
  await expect(panel(tab)).toHaveAttribute("data-session-id", ALOUD);
  await back(tab).click();
  await expect(row(tab, ALOUD).getByTestId("run-opened")).toBeVisible();
  expect([project(pomade), secondTabs(pomade)]).toEqual(["alpha", 1]);
});
