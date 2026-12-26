// A closed Claude Code session costs what Claude Code itself recorded, on the days it was spent, and
// goes on from there when the session does (T-059); a cost of $100 to $9,999.99 shows whole wherever
// the Sessions tab shows one, at every width, with the detail panel open and closed.
// `RECORDED_SHOTS=<folder>` also writes screenshots.

import { mkdirSync } from "node:fs";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { FrameLocator, Locator, Page } from "@playwright/test";

import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { SESSIONS_USAGE_BY_DAY_METHOD, type UsageByDayAnswer } from "../src/shared/usage-by-day.ts";
import { columnsFor } from "../src/ui/sessions/table-model.ts";
import { expect, type Shell, test } from "./fixtures.ts";
import { ROSTER_PROJECTS, seedRoster } from "./roster-fixtures.ts";
import { answer, prompt } from "./transcripts.ts";

const SHOTS = process.env.RECORDED_SHOTS;
if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true });

/** $1 of its own and $5 of a sub-agent on the 10th; Claude Code's total, after a record of the 12th, is $6.40. */
const CLOSED = "0c059000-0000-4000-8000-000000000001";
const HUNDREDS = "0c059000-0000-4000-8000-000000000002";
const THOUSANDS = "0c059000-0000-4000-8000-000000000003";

const storeOf = (sandbox: Sandbox): string => join(sandbox.workspaceReal, "Agents", "claude-coder", "projects", "-e2e");
/** A turn of `dollars` on Opus 5.6, $20 per million output tokens (its 10 input tokens are $0.00004). */
const turn = (at: string, dollars: number, cwd: string): string => answer({ model: "claude-opus-5-6", input: 10, output: dollars * 50_000, at, cwd });
const total = (sessionId: string, usd: number): string =>
  `${JSON.stringify({ type: "cost-state", sessionId, startTime: 1, totalCostUSD: usd, hasUnknownModelCost: false, modelUsage: {} })}\n`;

async function seed(sandbox: Sandbox): Promise<void> {
  await seedRoster(sandbox, { sessions: false });
  const cwd = join(sandbox.workspaceReal, "Projects/Pomade");
  const [first, second] = ["2026-11-10T12:00:00.000Z", "2026-11-12T12:00:00.000Z"];
  await mkdir(join(storeOf(sandbox), CLOSED, "subagents"), { recursive: true });
  await writeFile(join(storeOf(sandbox), `${CLOSED}.jsonl`), prompt("Build the quiz import with a helper", first, cwd) + turn(first, 1, cwd) + prompt("Thanks", second, cwd) + total(CLOSED, 6.4));
  await writeFile(join(storeOf(sandbox), CLOSED, "subagents", "agent-a.jsonl"), turn(first, 5, cwd));
  await writeFile(join(storeOf(sandbox), `${HUNDREDS}.jsonl`), prompt("Move the quiz pages to the new layout, one after another, and check each", first, cwd) + turn(first, 200, cwd) + total(HUNDREDS, 212.4));
  await writeFile(join(storeOf(sandbox), `${THOUSANDS}.jsonl`), prompt("Rewrite the import engine and its tests, then compare the results with the old one", first, cwd) + turn(first, 9000, cwd) + total(THOUSANDS, 9999.99));
}

const row = (frame: FrameLocator, id: string) => frame.locator(`[data-testid="session-row"][data-session-id="${id}"]`);

async function openSessions(page: Page, openShell: (page: Page) => Promise<Shell>, pomade: FakePomade): Promise<FrameLocator> {
  pomade.fake.setActiveProject(null);
  const shell = await openShell(page);
  await shell.panel.getByTestId("open-sessions").click();
  return shell.tabFrame("__workspace__");
}

async function shoot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, `T-059-${name}.png`) });
}

/** The element's text is on one line, inside every box that would cut it. */
const showsWhole = (element: Locator): Promise<boolean> =>
  element.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = range.getBoundingClientRect();
    if (text.width === 0 || new Set([...range.getClientRects()].map((line) => Math.round(line.top))).size > 1 || text.left < 0 || text.right > document.documentElement.clientWidth) return false;
    for (let box: Element | null = el; box !== null; box = box.parentElement) {
      if (getComputedStyle(box).overflowX === "visible") continue;
      const style = getComputedStyle(box);
      const { left, right } = box.getBoundingClientRect();
      if (text.left < left + parseFloat(style.paddingLeft) - 0.5 || text.right > right - parseFloat(style.paddingRight) + 0.5) return false;
    }
    return true;
  });

test.describe("Claude Code's own total", () => {
  test.use({ seed: { into: seed }, pomadeSeed: { projects: ROSTER_PROJECTS, activeProject: "agents" } });

  test("a closed session costs it, on the days it was spent; what is spent after it adds to it", async ({ page, openShell, pomade, sandbox, backend }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    const tab = await openSessions(page, openShell, pomade);
    await expect(row(tab, CLOSED), backend.output()).toBeVisible();
    await row(tab, CLOSED).click();
    const cost = tab.getByTestId("fact-cost");
    await expect(cost).toHaveText("~$6.40· sub-agents ~$5.00");
    await shoot(page, "closed-panel");

    const { sessions } = (await pomade.fake.callApi(SESSIONS_USAGE_BY_DAY_METHOD, { ids: [CLOSED], timeZone: "UTC" })) as unknown as UsageByDayAnswer;
    expect(sessions.map((s) => [s.total.costUsd?.toFixed(2), s.days.map((d) => [d.date, d.costUsd?.toFixed(2)])])).toEqual([["6.40", [["2026-11-10", "6.00"], ["2026-11-12", "0.40"]]]]);

    const cwd = sandbox.workspaceReal;
    const at = "2026-11-14T12:00:00.000Z";
    await appendFile(join(storeOf(sandbox), `${CLOSED}.jsonl`), prompt("One more thing", at, cwd) + turn(at, 2, cwd));
    await expect(cost).toHaveText("~$8.40· sub-agents ~$5.00");
  });

  test("costs up to $9,999.99 show whole in the row, the list, the group sums and the header, at every width", async ({ page, openShell, pomade, backend }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    const tab = await openSessions(page, openShell, pomade);
    const costOf = (id: string) => row(tab, id).getByTestId("cell-cost");
    await expect(costOf(THOUSANDS), backend.output()).toHaveText("~$9,999.99");
    await expect(costOf(HUNDREDS)).toHaveText("~$212.40");
    await expect(tab.getByTestId("group-sum-finished")).toHaveText(/^~\$10,21\d\.\d\d$/);
    const table = tab.getByTestId("sessions-table");
    const sums = [tab.getByTestId("group-sum-finished"), tab.getByTestId("sessions-count")];

    let shown = 0;
    for (let width = 1600; width >= 600; width -= 50) {
      await page.setViewportSize({ width, height: 900 });
      // The table measures itself after the resize: wait until it shows the columns its width fits.
      const fits = columnsFor(await table.evaluate((el) => el.clientWidth), true);
      const columns = (Object.keys(fits) as (keyof typeof fits)[]).filter((column) => fits[column]).join(" ");
      await expect(table).toHaveAttribute("data-columns", columns);
      const cells = [costOf(THOUSANDS), costOf(HUNDREDS)].slice(0, fits.cost ? 2 : 0);
      shown += cells.length;
      for (const cell of [...cells, ...sums]) await expect.poll(() => showsWhole(cell), { message: `at ${width} px: ${columns}` }).toBe(true);
    }
    expect(shown).toBeGreaterThan(10);

    // The tab is 284 px narrower than the window: 1316, 760 and 496 px.
    const widths = [["wide", 1600], ["three-across", 1044], ["narrow", 780]] as const;
    for (const [name, width] of widths) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => showsWhole(sums[0] as Locator)).toBe(true);
      await shoot(page, `table-${name}`);
    }
    await page.setViewportSize({ width: 1600, height: 900 });
    await row(tab, THOUSANDS).click();
    for (const [name, width] of widths) {
      await page.setViewportSize({ width, height: 900 });
      for (const cell of [costOf(THOUSANDS), costOf(HUNDREDS), tab.getByTestId("fact-cost").getByText("~$9,999.99"), sums[1] as Locator]) await expect.poll(() => showsWhole(cell), { message: `beside the panel at ${width} px` }).toBe(true);
      await shoot(page, `list-${name}`);
    }
  });
});
