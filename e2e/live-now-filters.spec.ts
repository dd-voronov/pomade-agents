// The filters of Live now's list (T-113): the header's button opens a menu of three items ticked on and off
// without closing it; what they leave out is counted in the list's last line, which brings it back;
// the choice holds over a reload; the header's count and the badge go over every row all the same.
// Also the header in a narrow panel, and the line between the list and Limits.
// `LIVE_SHOTS=<folder>` also writes screenshots.

import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { FrameLocator, Locator, Page } from "@playwright/test";
import { createTestProvider, type FakeHostOptions } from "pomade-kit/fake-host";

import { apiServed, expect, test } from "./fixtures.ts";

const SHOTS = process.env.LIVE_SHOTS;
if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true });

/** The side panel around the frame, `width` wide. */
const setWidth = (page: Page, width: number): Promise<void> =>
  page.getByTestId("panel-frame-agents").evaluate((el, px) => {
    if (el.parentElement !== null) el.parentElement.style.width = `${px}px`;
  }, width);

const shoot = async (page: Page, name: string): Promise<void> => {
  if (SHOTS !== undefined) await page.getByTestId("panel-frame-agents").screenshot({ path: join(SHOTS, `T-113-${name}.png`), animations: "disabled" });
};

/** Where an element is in its frame. */
const boxOf = (element: Locator): Promise<DOMRect> => element.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);

const id = (n: number): string => `0c113000-0000-4000-8000-00000000000${n}`;
const [MATE, CREW, MATE_ALONE] = [id(1), id(2), id(3)];
const PROVIDER = createTestProvider({ groupId: "learning", sessionIds: { firstMate: MATE, crewmate: CREW } });
/** In agent tabs: their provider does not run them itself. */
const [mate, crew] = PROVIDER.reports.started.map(({ live: _live, ...session }) => session);
if (mate === undefined || crew === undefined) throw new Error("the test provider reports a first mate and a crewmate");
const mateAlone = { ...mate, id: MATE_ALONE, member: "first-mate:2", place: { group: "home" } };

const tab = (tabId: string, projectId: string, state: "idle" | "working" | "needs-you", sessionId: string | null = null) => ({ tabId, projectId, agentId: "claude", sessionId, state, seen: true });

// Nine rows: three of Alpha, three of Beta, one of the Workspace, two first mates; the crewmate has none.
const POMADE = {
  groups: [{ id: "learning", name: "Learning" }, { id: "home", name: "Home" }],
  agentTabs: [
    tab("a-idle", "alpha", "idle"),
    tab("a-needs", "alpha", "needs-you"),
    tab("a-working", "alpha", "working"),
    tab("b-idle", "beta", "idle"),
    tab("b-needs", "beta", "needs-you"),
    { ...tab("b-waiting", "beta", "idle"), seen: false },
    tab("w-working", "__workspace__", "working"),
    { ...tab("m-busy", "__workspace__", "idle", MATE), groupId: "learning" },
    { ...tab("m-alone", "__workspace__", "idle", MATE_ALONE), groupId: "home" },
    tab("crew", "beta", "working", CREW),
  ],
} satisfies FakeHostOptions;

const HEADS = { alpha: "Alphacurrent", beta: "Beta", workspace: "Workspace", mates: "First mates" };
const headsOf = (panel: FrameLocator) => panel.locator('[data-testid="live-role-head"], [data-testid="live-group-head"]');

test.describe("over rows of every kind", () => {
  test.use({ pomadeSeed: POMADE });

  test.beforeEach(async ({ pomade, backend }) => {
    await apiServed(pomade, backend.output);
    await PROVIDER.reportAgent(pomade.fake);
    expect(await PROVIDER.reportSessions(pomade.fake, [mate, crew, mateAlone])).toEqual([]);
  });

  test("each filter leaves out its rows and nothing else, together they count a row once, and Show all brings everything back; the header's count and the badge stay", async ({ page, openShell, pomade, backend }) => {
    const { panel } = await openShell(page);
    const heads = headsOf(panel);
    const whole = [`${HEADS.mates}2`, `${HEADS.alpha}3`, `${HEADS.beta}3`, `${HEADS.workspace}1`];
    const line = panel.getByTestId("live-filtered-out");
    const button = panel.getByTestId("live-filter");
    const item = (name: string) => panel.getByTestId(`menu-item-live-${name}`);
    await expect(heads, backend.output()).toHaveText(whole);
    await expect(line).toHaveCount(0);
    await expect(button).not.toHaveAttribute("data-on");
    await shoot(page, "none");

    await button.click();
    const menu = panel.getByTestId("live-filter-menu");
    await expect(menu.getByRole("menuitemcheckbox")).toHaveText(["Hide idle", "Hide first mates", "Hide other projects"]);
    await shoot(page, "menu");

    // Idle: the first mate with a crewmate at work stays.
    await item("idle").click();
    await expect(menu).toBeVisible();
    await expect(item("idle")).toHaveAttribute("aria-checked", "true");
    await expect(line).toHaveText("3 hidden · Show all");
    await expect(heads).toHaveText([`${HEADS.mates}1`, `${HEADS.alpha}2`, `${HEADS.beta}2`, `${HEADS.workspace}1`]);
    await expect(panel.getByTestId("live-group-row-name")).toHaveText(["Learning"]);
    await expect(panel.getByTestId("live-row-state").filter({ hasText: "Idle" })).toHaveCount(0);
    await item("idle").click();
    await expect(heads).toHaveText(whole);

    await item("first-mates").click();
    await expect(heads).toHaveText(whole.slice(1));
    await expect(line).toHaveText("2 hidden · Show all");
    await item("first-mates").click();

    await item("other-projects").click();
    await expect(heads).toHaveText([`${HEADS.alpha}3`]);
    await expect(line).toHaveText("6 hidden · 1 needs you · Show all");
    await shoot(page, "menu-ticked");

    await item("idle").click();
    await item("first-mates").click();
    await expect(line).toHaveText("7 hidden · 1 needs you · Show all");
    await expect(heads).toHaveText([`${HEADS.alpha}2`]);
    await expect(button).toHaveAttribute("data-on", "");
    await expect(panel.getByTestId("live-now-count")).toHaveText("2 need you · 1 waiting");
    await expect.poll(() => pomade.fake.badges).toEqual({ agents: { count: 2, urgent: true } });

    await panel.getByTestId("live-filter-menu-scrim").click({ position: { x: 5, y: 300 } });
    await expect(menu).toHaveCount(0);
    await shoot(page, "all");

    await line.getByTestId("live-show-all").click();
    await expect(heads).toHaveText(whole);
    await expect(line).toHaveCount(0);
    await expect(button).not.toHaveAttribute("data-on");
  });

  test("the choice holds over a reload and follows the project in front; a hidden session that begins to need the user is told; with every row hidden nothing says that no agents run", async ({ page, openShell, pomade, backend }) => {
    const { panel } = await openShell(page);
    const heads = headsOf(panel);
    const line = panel.getByTestId("live-filtered-out");
    await expect(heads, backend.output()).toHaveCount(4);
    await panel.getByTestId("live-filter").click();
    await panel.getByTestId("menu-item-live-other-projects").click();
    await panel.getByTestId("menu-item-live-first-mates").click();
    await expect(heads).toHaveText([`${HEADS.alpha}3`]);

    await page.reload();
    await expect(heads).toHaveText([`${HEADS.alpha}3`]);
    await expect(panel.getByTestId("live-filter")).toHaveAttribute("title", "Hide first mates · Hide other projects");

    pomade.fake.updateAgentTab("b-idle", { state: "needs-you" });
    await expect(line).toHaveText("6 hidden · 2 need you · Show all");

    pomade.fake.setActiveProject(null);
    await expect(heads).toHaveText(["Workspacecurrent1"]);
    await expect(line).toHaveText("8 hidden · 3 need you · Show all");

    pomade.fake.updateAgentTab("w-working", { state: "idle" });
    await panel.getByTestId("live-filter").click();
    await panel.getByTestId("menu-item-live-idle").click();
    await page.keyboard.press("Escape");
    await expect(line).toHaveText("9 hidden · 3 need you · Show all");
    await expect(heads).toHaveCount(0);
    await expect(panel.getByTestId("live-now-empty")).toHaveCount(0);
    await expect(panel.getByTestId("live-now-count")).toHaveText("3 need you · 1 waiting");
    await shoot(page, "everything-hidden");
    await setWidth(page, 160);
    await shoot(page, "everything-hidden-160");
  });

  test("the keyboard opens the menu, ticks and unticks in it and leaves it, back on the button", async ({ page, openShell, backend }) => {
    const { panel } = await openShell(page);
    const button = panel.getByTestId("live-filter");
    await expect(headsOf(panel), backend.output()).toHaveCount(4);
    await button.focus();
    await page.keyboard.press("Enter");
    const mates = panel.getByTestId("menu-item-live-first-mates");
    await expect(panel.getByTestId("menu-item-live-idle")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Space");
    await expect(mates).toHaveAttribute("aria-checked", "true");
    await expect(mates).toBeFocused();
    await shoot(page, "keyboard");
    await page.keyboard.press("Enter");
    await expect(mates).toHaveAttribute("aria-checked", "false");
    await page.keyboard.press("Escape");
    await expect(panel.getByTestId("live-filter-menu")).toHaveCount(0);
    await expect(button).toBeFocused();
    await shoot(page, "focus");
  });

  test("the header does not move with the filters, and nothing in it is cut or covered, in a wide and in the narrowest panel", async ({ page, openShell, backend }) => {
    const { panel } = await openShell(page);
    await expect(headsOf(panel), backend.output()).toHaveCount(4);
    const button = panel.getByTestId("live-filter");
    const count = panel.getByTestId("live-now-count");
    const boxes = async () => ({ button: await boxOf(button), count: await boxOf(count), sessions: await boxOf(panel.getByTestId("open-sessions")) });
    for (const width of [400, 300, 240, 200, 160]) {
      await setWidth(page, width);
      const before = await boxes();
      await shoot(page, `width-${width}`);
      await button.click();
      for (const name of ["idle", "first-mates", "other-projects"]) await panel.getByTestId(`menu-item-live-${name}`).click();
      const menu = await panel.getByTestId("live-filter-menu").evaluate((el) => ({ box: el.getBoundingClientRect().toJSON() as DOMRect, room: window.innerWidth, cut: el.scrollWidth > el.clientWidth }));
      expect(menu.box.left).toBeGreaterThanOrEqual(8);
      expect(menu.box.right).toBeLessThanOrEqual(menu.room - 8);
      expect(menu.cut).toBe(false);
      await shoot(page, `width-${width}-menu`);
      await page.keyboard.press("Escape");
      expect(await boxes()).toEqual(before);
      await shoot(page, `width-${width}-all`);
      expect(await panel.locator("body").evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      const { button: b, count: c } = before;
      expect(c.right <= b.left || c.top >= b.bottom - 4, `the count is beside the button or under it at ${width}`).toBe(true);
      await panel.getByTestId("live-show-all").click();
    }
  });
});

test("with nothing running the button is there, and the line above Limits is the strong one", async ({ page, openShell, backend }) => {
  const { panel } = await openShell(page);
  await expect(panel.getByTestId("live-now-empty"), backend.output()).toBeVisible();
  await panel.getByTestId("live-filter").click();
  await panel.getByTestId("menu-item-live-idle").click();
  await page.keyboard.press("Escape");
  await expect(panel.getByTestId("live-now-empty")).toBeVisible();
  await expect(panel.getByTestId("live-filtered-out")).toHaveCount(0);
  await expect(panel.getByTestId("limits-footer")).toHaveCSS("border-top", "2px solid rgb(205, 214, 220)");
  await expect(panel.getByTestId("backend-status")).toHaveCSS("border-top-width", "1px");
  await shoot(page, "empty");
});
