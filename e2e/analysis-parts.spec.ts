// What the pages of the analysis share (docs/modules/analysis/ui.md), on a page of its own (`e2e/parts/`) built by the app's bundler: the row of
// states and its one button, the project filter, the schedule field with its editor, the hooks behind paged lists,
// and opening a target. Screenshots of the editor land in e2e/artifacts/.

import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { test as base, expect, type Page } from "@playwright/test";
import { build } from "vite";

import type { ScheduleFields } from "../src/shared/analysis-starting.ts";
import type { Parts } from "./parts/parts.ts";

const ARTIFACTS = fileURLToPath(new URL("./artifacts", import.meta.url));
mkdirSync(ARTIFACTS, { recursive: true });

const ORIGIN = "http://parts.test/";
const TYPES: Record<string, string> = { html: "text/html", js: "text/javascript", css: "text/css" };

const test = base.extend<object, { built: string }>({
  built: [
    async ({}, use, worker) => {
      const outDir = join(worker.project.outputDir, `parts-${worker.workerIndex}`);
      await build({ root: fileURLToPath(new URL("./parts", import.meta.url)), base: "./", configFile: false, logLevel: "error", plugins: [react()], build: { outDir, emptyOutDir: true, target: "es2022" } });
      await use(outDir);
    },
    { scope: "worker" },
  ],
  page: async ({ page, built }, use) => {
    await page.route(`${ORIGIN}**`, async (route) => {
      const path = new URL(route.request().url()).pathname.slice(1) || "index.html";
      const body = await readFile(join(built, path)).catch(() => null);
      await route.fulfill(body === null ? { status: 404 } : { body, contentType: TYPES[path.split(".").at(-1) ?? ""] ?? "application/octet-stream" });
    });
    await page.goto(ORIGIN);
    await expect(page.getByTestId("pieces")).toBeVisible();
    await use(page);
  },
});

declare global {
  interface Window {
    parts: Parts;
  }
}

const saved = (page: Page): Promise<ScheduleFields[]> => page.evaluate(() => window.parts.saved);
const pieces = (page: Page): ReturnType<Page["getByRole"]> => page.getByTestId("pieces").getByRole("listitem");

test("the states stand in a row with one always on, and in one button with a menu where there is no room", async ({ page }) => {
  const waiting = page.getByTestId("state-waiting");
  await expect(page.getByTestId("states").getByRole("button")).toHaveText(["Waiting3", "Failed2", "Analyzed1,200"]);
  await expect(waiting).toHaveAttribute("aria-pressed", "true");
  await waiting.click();
  await expect(waiting).toHaveAttribute("aria-pressed", "true");

  // Choosing another moves nothing.
  const before = await page.getByTestId("states").boundingBox();
  await page.getByTestId("state-analysed").click();
  await expect(waiting).toHaveAttribute("aria-pressed", "false");
  expect(await page.getByTestId("states").boundingBox()).toEqual(before);

  await page.setViewportSize({ width: 340, height: 600 });
  const one = page.getByTestId("states-menu");
  await expect(one).toHaveText("Analyzed1,2002 failed");
  await expect(page.getByTestId("states")).toHaveCount(0);
  await expect(page.getByTestId("page-scope")).toBeHidden();
  await one.click();
  await expect(page.getByTestId("states-list").getByRole("menuitemradio")).toHaveText(["Waiting3", "Failed2", "Analyzed1,200"]);
  await page.getByTestId("menu-item-state-failed").click();
  await expect(one).toHaveText("Failed2");
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(page.getByTestId("state-failed")).toHaveAttribute("aria-pressed", "true");
});

test("the project filter picks one or all, and is searched when there are many", async ({ page }) => {
  const filter = page.getByTestId("filter-project");
  await filter.click();
  await expect(page.getByTestId("filter-menu").getByRole("menuitemradio")).toHaveText(["All projects", "Project 1", "Project 2", "Project 3"]);
  await page.getByTestId("menu-item-filter-project-p2").click();
  await expect(filter).toHaveText("Project 2");
  await filter.click();
  await page.getByTestId("menu-item-filter-project-all").click();
  await expect(filter).toHaveText("Project");

  await page.evaluate(() => {
    window.parts.projects = 30;
    window.parts.publish("project.created");
  });
  await filter.click();
  await page.keyboard.type("2 project");
  await expect(page.getByTestId("filter-menu").getByRole("menuitemradio")).toHaveCount(12);
  await page.getByTestId("menu-item-filter-project-p22").click();
  await expect(filter).toHaveText("Project 22");
});

test("a time is typed in place: saved when the field is left, and not with Esc or when it is none", async ({ page }) => {
  const time = page.getByTestId("when-time");
  await expect(page.getByTestId("when-open")).toHaveText("daily");
  await expect(time).toHaveValue("03:00");
  await time.fill("7:15");
  expect(await saved(page)).toEqual([]);
  await time.press("Enter");
  await expect(time).toHaveValue("07:15");
  expect(await saved(page)).toEqual([{ daily: { at: ["07:15"] } }]);

  await time.fill("09:00");
  await time.press("Escape");
  await expect(time).toHaveValue("07:15");
  await time.fill("29:00");
  await expect(time).toHaveAttribute("aria-invalid", "true");
  await time.blur();
  await expect(time).toHaveValue("07:15");
  expect(await saved(page)).toHaveLength(1);
});

test("the editor makes every shape, says it in words, saves what holds and only that", async ({ page }) => {
  const open = page.getByTestId("when-open");
  const words = page.getByTestId("schedule-words");
  await open.click();
  await expect(page.getByTestId("shape-daily")).toBeFocused();
  await expect(words).toContainText("Runs daily at 03:00");

  await page.getByTestId("add-time").click();
  await expect(page.getByLabel("Time 2", { exact: true })).toBeFocused();
  await expect(page.getByLabel("Time 2", { exact: true })).toHaveValue("10:00");
  await page.getByTestId("days-weekdays").click();
  await expect(words).toContainText("Runs weekdays at 03:00 and 10:00");
  await expect.poll(() => saved(page).then((all) => all.at(-1))).toEqual({ daily: { at: ["03:00", "10:00"] }, only: "weekdays" });

  // A number on the way to another never reaches the job.
  await page.getByTestId("shape-every").click();
  await page.getByLabel("Unit").selectOption("minutes");
  await page.getByTestId("every-count").fill("");
  await expect(words).toContainText("Not saved yetType a whole number from 1 on.");
  const count = (await saved(page)).length;
  await page.getByTestId("every-count").pressSequentially("15", { delay: 50 });
  await expect(words).toContainText("Runs every 15 min on weekdays");
  await expect.poll(() => saved(page).then((all) => all.slice(count))).toEqual([{ every: { minutes: 15 }, only: "weekdays" }]);
  await page.getByTestId("within").click();
  await page.getByLabel("To", { exact: true }).fill("08:00");
  await expect(words).toContainText("The first time must come before the second.");
  await page.getByTestId("within").click();

  await page.getByTestId("shape-weekly").click();
  await page.getByTestId("day-fri").click();
  await expect(words).toContainText("Choose at least one day.");
  await page.getByTestId("day-thu").click();
  await page.getByTestId("day-mon").click();
  await page.getByLabel("Remove time 2").click();
  // Closing saves at once what waits.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("when-popup")).toHaveCount(0);
  await expect(open).toBeFocused();
  expect((await saved(page)).at(-1)).toEqual({ weekly: { days: ["mon", "thu"], at: ["03:00"] } });

  await open.click();
  await page.getByTestId("shape-monthly").click();
  await page.getByTestId("month-15").click();
  await page.getByTestId("month-last").click();
  await page.getByLabel("Which").selectOption("last");
  await page.getByLabel("Weekday").selectOption("fri");
  await page.getByTestId("add-weekday").click();
  await page.getByTestId("when-popup-scrim").click();
  expect((await saved(page)).at(-1)).toEqual({ monthly: { days: [1, 15, "last", "last fri"], at: ["03:00"] } });
});

test("what does not hold is dropped when the editor closes; a schedule it cannot show stays until another is chosen", async ({ page }) => {
  const open = page.getByTestId("when-open");
  await open.click();
  await page.getByTestId("times").getByRole("textbox").fill("3");
  await expect(page.getByTestId("schedule-words")).toContainText("Not saved yet");
  await page.getByTestId("when-popup-scrim").click();
  await expect(page.getByTestId("when-time")).toHaveValue("03:00");
  expect(await saved(page)).toEqual([]);

  await page.getByTestId("unknown-schedule").click();
  await expect(open).toHaveText("on Jan 1, 2027 at 09:00");
  await expect(page.getByTestId("when-time")).toHaveCount(0);
  await open.click();
  await expect(page.getByTestId("schedule-words")).toContainText("It was set in Runner");
  await page.keyboard.press("Escape");
  expect(await saved(page)).toEqual([]);
  await open.click();
  await page.getByTestId("shape-daily").click();
  await page.keyboard.press("Escape");
  expect(await saved(page)).toEqual([{ daily: { at: ["03:00"] } }]);
});

test("the editor stays within the window, and the focus within the editor; Esc closes it wherever the focus is", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 420 });
  await page.getByTestId("when-open").click();
  await page.getByTestId("shape-monthly").click();
  const box = await page.getByTestId("when-popup").boundingBox();
  expect(box?.x).toBeGreaterThanOrEqual(8);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(352);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(412);

  // Add turns itself off and with that loses the focus; the keys still belong to the editor.
  await page.getByTestId("add-weekday").click();
  await expect(page.getByTestId("add-weekday")).toBeDisabled();
  await page.locator("body").evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("shape-every")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByTestId("add-time")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("shape-every")).toBeFocused();

  await page.locator("body").evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("when-popup")).toHaveCount(0);
  await expect(page.getByTestId("when-open")).toBeFocused();
});

test("a paged list adds pages, is read again as far as it shows, and keeps the one before while another is read", async ({ page }) => {
  await expect(pieces(page)).toHaveText(["one v1 #1", "one v1 #2"]);
  const more = page.getByTestId("more");
  await more.click();
  await expect(pieces(page)).toHaveText(["one v1 #1", "one v1 #2", "one v1 #3", "one v1 #4"]);

  await page.evaluate(() => {
    window.parts.list = { version: 2, length: 5 };
    window.parts.publish("graph.changed");
  });
  await expect(pieces(page)).toHaveText(["one v2 #1", "one v2 #2", "one v2 #3", "one v2 #4"]);
  await more.click();
  await expect(pieces(page)).toHaveCount(5);
  await expect(more).toBeDisabled();

  await page.getByTestId("other-group").click();
  await expect(page.getByTestId("pieces")).toHaveAttribute("data-current", "false");
  await expect(pieces(page)).toHaveText(["two v2 #1", "two v2 #2"]);
  await expect(page.getByTestId("pieces")).toHaveAttribute("data-current", "true");
});

test("a page whose first question is refused says why, and fills in with the next event", async ({ page }) => {
  await page.addInitScript(() => {
    let kept: Parts | undefined;
    Object.defineProperty(window, "parts", { get: () => kept, set: (parts: Parts) => (kept = Object.assign(parts, { refuse: "The database is damaged." })) });
  });
  await page.reload();
  await expect(page.getByTestId("unanswered")).toContainText("Could not read the graph");
  await expect(page.getByTestId("unanswered")).toContainText("The database is damaged.");
  await page.evaluate(() => {
    window.parts.refuse = null;
    window.parts.publish("graph.changed");
  });
  await expect(pieces(page)).toHaveCount(2);
});

test("a target opens in this tab, a session of another project in the app's second tab, and one that is gone is told", async ({ page }) => {
  const opened = (): Promise<unknown[]> => page.evaluate(() => window.parts.opened);
  await page.getByTestId("open-piece").click();
  await page.getByTestId("open-alpha").click();
  await expect.poll(opened).toEqual(["analysis/graph/sig-0012", "sessions/alpha/results"]);
  await page.getByTestId("open-beta").click();
  await expect.poll(async () => (await opened()).at(-1)).toEqual({ route: "sessions/beta/results?project=__all__", key: "all-projects", title: "Agents · All projects" });
  await page.getByTestId("open-gone").click();
  await expect(page.getByTestId("toast-text")).toHaveText("The app does not know this session anymore.");
  expect(await opened()).toHaveLength(3);
});

test("every shape has its controls and its next runs", async ({ page }) => {
  await page.setViewportSize({ width: 560, height: 640 });
  await page.getByTestId("when-open").click();
  for (const shape of ["daily", "every", "weekly", "monthly"]) {
    await page.getByTestId(`shape-${shape}`).click();
    await expect(page.getByTestId("schedule-words")).toContainText("Next: ");
    await page.screenshot({ path: `${ARTIFACTS}/analysis-schedule-${shape}.png`, animations: "disabled" });
  }
});
