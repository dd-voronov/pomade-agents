// The statuses and the kinds on the sessions' screens (ARCHITECTURE §2.4, §2.7), through the built backend
// and the fake Pomade: keys 1 to 5 set the status of the checked rows, else of the marked one, and never act
// in a field; a kind shows as an icon before the name and is changed in the detail panel, the row menu and the
// bulk bar, with Undo and Let the app decide; the Kind filter; why the app moved a status; a crashed session with
// Dismiss and Resume; the agent page's rows; the toolbar and the bulk bar as tall as each other at every width.

import type { FrameLocator, Locator } from "@playwright/test";

import type { FakePomade } from "../harness/fake-pomade.ts";
import { SESSIONS_RENAME_METHOD, SESSIONS_SET_KIND_METHOD } from "../src/shared/sessions.ts";
import { agentRoute } from "../src/ui/core/routes.ts";
import { expect, test } from "./fixtures.ts";
import { CARDS, CLOSED, CREW, FORK, HOLD, JOB, KINDS_SEED, SCORES, SCRIPT, TIMER, TRY, nextTurn, openAlpha, row, seedKinds, sessionOf } from "./kinds-fixtures.ts";

test.use({ pomadeSeed: KINDS_SEED, viewport: { width: 1500, height: 900 } });

test.beforeEach(async ({ pomade, sandbox, backend }) => seedKinds(pomade, sandbox, backend.output));

const status = async (pomade: FakePomade, id: string): Promise<string | undefined> => (await sessionOf(pomade, id))?.record?.status;
const statuses = (pomade: FakePomade, ids: string[]): Promise<(string | undefined)[]> => Promise.all(ids.map((id) => status(pomade, id)));
const kind = async (pomade: FakePomade, id: string): Promise<[string | undefined, boolean | undefined]> => {
  const s = await sessionOf(pomade, id);
  return [s?.kind, s?.kindByHand];
};
const icon = (at: Locator): Locator => at.getByTestId("kind-icon");
const menu = (frame: FrameLocator, id: string): Locator => frame.getByTestId(`menu-item-${id}`);
const undo = (frame: FrameLocator): Promise<void> => frame.getByTestId("toast-undo").click();
const rowIds = (frame: FrameLocator): Promise<(string | null)[]> => frame.getByTestId("session-row").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-session-id")));

test("keys 1 to 5 set the status of the checked rows, else of the marked one, with Undo; not while typing", async ({ page, openShell, pomade }) => {
  const { frame } = await openAlpha(page, openShell, pomade);
  await row(frame, CARDS).getByTestId("row-check").click();
  await row(frame, SCRIPT).getByTestId("row-check").click();
  await expect(frame.getByTestId("bulk-status-done")).toHaveAttribute("title", "Set the 2 checked sessions to Done (4)");
  await page.keyboard.press("4");
  await expect.poll(() => statuses(pomade, [CARDS, SCRIPT])).toEqual(["done", "done"]);
  await expect(frame.getByTestId("bulk-bar")).toHaveCount(0);
  await undo(frame);
  await expect.poll(() => statuses(pomade, [CARDS, SCRIPT])).toEqual(["active", "active"]);

  // The marked row, with the panel open.
  await row(frame, SCORES).click();
  const panel = frame.getByTestId("detail-panel");
  await expect(panel).toHaveAttribute("data-session-id", SCORES);
  for (const [key, to] of [["2", "on-hold"], ["3", "finished"], ["5", "done-skip"], ["1", "active"]] as const) {
    await page.keyboard.press(key);
    await expect.poll(() => status(pomade, SCORES)).toBe(to);
  }

  // Typed into the note, and the search they are text; with a modifier they set nothing.
  await panel.getByTestId("note-input").click();
  await page.keyboard.type("2 of 3");
  await expect(panel.getByTestId("note-input")).toHaveValue("2 of 3");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await sessionOf(pomade, SCORES))?.record?.note).toBe("2 of 3");
  await frame.getByTestId("search-field").click();
  await page.keyboard.type("4");
  await page.keyboard.press("Escape");
  await frame.getByTestId("search-field").blur();
  await page.keyboard.press("Alt+4");
  await page.keyboard.press("6");
  expect(await status(pomade, SCORES)).toBe("active");

  // In a row's open menu they act on what the menu acts on, not on the marked row.
  await row(frame, CARDS).click({ button: "right" });
  await page.keyboard.press("2");
  await expect(frame.getByTestId("row-menu")).toHaveCount(0);
  await expect.poll(() => statuses(pomade, [CARDS, SCORES])).toEqual(["on-hold", "active"]);
});

test("each kind but Yours shows its icon before the name with what it is; the fork mark follows the name", async ({ page, openShell, pomade }) => {
  const { frame } = await openAlpha(page, openShell, pomade);
  for (const [id, title] of [
    [CREW, "Crew: an app such as Crew runs it"],
    [JOB, "Job: a run of a Runner job"],
    [SCRIPT, "Background: started by a script"],
    [TRY, "Test, set by you"],
  ] as const) await expect(icon(row(frame, id).getByTestId("cell-name"))).toHaveAttribute("title", title);
  await expect(icon(row(frame, CARDS))).toHaveCount(0);
  const left = async (at: Locator): Promise<number> => (await at.boundingBox())?.x ?? NaN;
  expect(await left(icon(row(frame, CREW)))).toBeLessThan(await left(row(frame, CREW).getByTestId("session-name")));
  expect(await left(row(frame, FORK).getByTestId("fork-mark"))).toBeGreaterThan(await left(row(frame, FORK).getByTestId("session-name")));

  // The agent page's rows show the same marks.
  pomade.fake.openAppTab({ projectId: "alpha", route: agentRoute("claude", "sessions") });
  const inPage = (id: string): Locator => frame.locator(`[data-testid="agent-session-row"][data-session-id="${id}"]`);
  await expect(icon(inPage(JOB))).toHaveAttribute("data-kind", "job");
  await expect(inPage(CLOSED).getByTestId("agent-session-status")).toHaveAttribute("title", "Finished");
  await expect(inPage(TIMER).locator('[data-testid="live-mark"][data-state="needs-you"]')).toHaveAttribute("title", /^Needs you since .*, when its agent crashed$/);
});

test("the Kind filter leaves one kind and counts each", async ({ page, openShell, pomade }) => {
  const { frame } = await openAlpha(page, openShell, pomade);
  await frame.getByTestId("filter-kind").click();
  await expect(menu(frame, "filter-kind-crew")).toHaveText("Crew1");
  await menu(frame, "filter-kind-test").click();
  await expect(frame.getByTestId("filter-kind")).toHaveText("Test");
  await expect.poll(() => rowIds(frame)).toEqual([TRY]);
  await frame.getByTestId("filters-clear").click();
  await expect(row(frame, CARDS)).toBeVisible();
});

test("the kind is changed in the panel, the row menu and the bulk bar, undone, and left to the app again; no status moves", async ({ page, openShell, pomade }) => {
  const { frame } = await openAlpha(page, openShell, pomade);
  const toast = frame.getByTestId("toast");
  await row(frame, CARDS).click();
  const button = frame.getByTestId("detail-kind");
  await expect(button).toHaveText("Yours");
  await button.click();
  await expect(menu(frame, "kind-auto")).toHaveCount(0);
  await menu(frame, "kind-test").click();
  await expect(button).toHaveText("Test");
  await expect(frame.getByTestId("fact-kind")).toContainText("set by you");
  await expect(toast).toContainText("Kind of “Cards for chapter 3”: Test");
  await button.click();
  await expect(menu(frame, "kind-auto")).toContainText("The app found: Yours");
  await menu(frame, "kind-auto").click();
  await expect(button).toHaveText("Yours");
  await undo(frame);
  await expect.poll(() => kind(pomade, CARDS)).toEqual(["test", true]);
  await frame.getByTestId("detail-close").click();

  await row(frame, JOB).click({ button: "right" });
  await menu(frame, "kind").click();
  await menu(frame, "kind-yours").click();
  await expect.poll(() => kind(pomade, JOB)).toEqual(["yours", true]);
  await undo(frame);
  await expect.poll(() => kind(pomade, JOB)).toEqual(["job", false]);

  for (const id of [CARDS, SCORES, TRY]) await row(frame, id).getByTestId("row-check").click();
  await frame.getByTestId("bulk-kind").click();
  await expect(frame.getByTestId("kind-menu-head")).toHaveText("Kind · 3 sessions");
  await menu(frame, "kind-background").click();
  await expect(toast).toContainText("Kind of 3 sessions: Background");
  await expect(frame.getByTestId("bulk-bar")).toHaveCount(0);
  await undo(frame);
  await expect.poll(() => Promise.all([CARDS, SCORES, TRY].map((id) => kind(pomade, id)))).toEqual([["test", true], ["yours", false], ["test", true]]);
  expect(await statuses(pomade, [CARDS, SCORES, TRY, JOB])).toEqual(["active", "active", "active", "done"]);
});

test("the panel says why the app moved a status, and what a new turn will do; a status the user sets has no why", async ({ page, openShell, pomade, sandbox }) => {
  const { frame } = await openAlpha(page, openShell, pomade);
  await row(frame, CLOSED).click();
  const why = frame.getByTestId("status-move");
  await expect(why).toHaveText(/^Finished: its tab was closed · today, \d\d:\d\d$/);
  await expect(frame.getByTestId("detail-panel")).toContainText("The status changes to Active when the agent starts a new turn.");
  await nextTurn(sandbox, CLOSED);
  await expect(why).toHaveText(/^Active: its agent started a new turn · today, \d\d:\d\d$/);
  await page.keyboard.press("4");
  await expect.poll(() => status(pomade, CLOSED)).toBe("done");
  await expect(why).toHaveCount(0);
});

test("a crashed session is red in the table and the panel; Dismiss and a status set by hand end it, and Resume opens it", async ({ page, openShell, pomade }) => {
  const { shell, frame } = await openAlpha(page, openShell, pomade);
  const live = row(frame, TIMER).locator('[data-testid="live-mark"][data-state="needs-you"]');
  const inLiveNow = shell.panel.locator(`[data-testid="live-row"][data-crashed="${TIMER}"]`);
  await expect(live).toHaveAttribute("title", /, when its agent crashed$/);
  await expect(inLiveNow).toBeVisible();
  await row(frame, TIMER).click();
  await expect(frame.getByTestId("detail-live")).toContainText(/Needs you\s*· crashed today, \d\d:\d\d/);
  await expect(frame.getByTestId("detail-open")).toHaveText("Resume");
  await frame.getByTestId("detail-dismiss").click();
  await expect(live).toHaveCount(0);
  await expect(inLiveNow).toHaveCount(0);
  await expect(frame.getByTestId("detail-live")).toContainText("Closed");
  expect(await status(pomade, TIMER)).toBe("active");

  pomade.fake.emitEvent("agentTab.exited", { tabId: "tab-02", projectId: "alpha", agentId: "claude", sessionId: SCORES, reason: "crash" });
  pomade.fake.closeAgentTab("tab-02");
  await row(frame, SCORES).click();
  await expect(frame.getByTestId("detail-dismiss")).toBeVisible();
  await page.keyboard.press("2");
  await expect(frame.getByTestId("detail-dismiss")).toHaveCount(0);
  expect(await sessionOf(pomade, SCORES)).toMatchObject({ crashedAt: null, record: { status: "on-hold" } });
  await frame.getByTestId("detail-open").click();
  await expect.poll(async () => (await sessionOf(pomade, SCORES))?.live).toBe("idle");
  expect(await status(pomade, SCORES)).toBe("on-hold");
});

for (const width of [1500, 960, 844, 764]) {
  test(`the rows stay where they are when the first one is checked, and nothing is cut, in a window of ${width} px`, async ({ page, openShell, pomade }) => {
    await page.setViewportSize({ width, height: 900 });
    const { frame } = await openAlpha(page, openShell, pomade);
    const top = async (): Promise<number> => (await row(frame, HOLD).boundingBox())?.y ?? NaN;
    const cut = (at: Locator): Promise<string[]> =>
      at.evaluate((bar) => {
        const right = bar.getBoundingClientRect().right;
        return [...bar.querySelectorAll("button:not([role=checkbox])")].filter((b) => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > right).map((b) => b.textContent);
      });
    const before = await top();
    expect(await cut(frame.getByTestId("sessions-toolbar"))).toEqual([]);
    await row(frame, CARDS).getByTestId("row-check").click();
    await expect(frame.getByTestId("bulk-bar")).toBeVisible();
    expect(await top()).toBe(before);
    expect(await cut(frame.getByTestId("bulk-bar"))).toEqual([]);
  });
}

test("\"outside Pomade\" is a chip on Yours only, and a note in the panel for every kind but Job", async ({ page, openShell, pomade }) => {
  const { frame } = await openAlpha(page, openShell, pomade);
  const outside = await Promise.all([HOLD, SCRIPT, TRY, JOB].map(async (id) => (await sessionOf(pomade, id))?.record?.outsidePomade));
  expect(outside).toEqual([true, true, true, true]);
  await expect(row(frame, HOLD).getByTestId("chip-outside-pomade")).toBeVisible();
  await expect(frame.getByTestId("chip-outside-pomade")).toHaveCount(1);
  for (const [id, notes] of [[HOLD, 1], [SCRIPT, 1], [TRY, 1], [JOB, 0]] as const) {
    pomade.fake.openAppTab({ projectId: "alpha", route: `sessions/${id}` });
    await expect(frame.getByTestId("detail-panel")).toHaveAttribute("data-session-id", id);
    await expect(frame.getByTestId("marker-outside-pomade")).toHaveCount(notes);
  }
});

for (const width of [1500, 960, 844, 764]) {
  test(`a long name takes the room of the chips that do not fit, and a chip that shows is whole, in a window of ${width} px`, async ({ page, openShell, pomade }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const id of [HOLD, JOB, SCRIPT, FORK]) await pomade.fake.callApi(SESSIONS_RENAME_METHOD, { id, name: `${"Compare the colours of every card in the dark theme ".repeat(3)}${id.slice(-2)}` });
    // Yours, so the run of the job has two chips: its job's name and "outside Pomade".
    await pomade.fake.callApi(SESSIONS_SET_KIND_METHOD, { ids: [JOB], kind: "yours" });
    const { frame } = await openAlpha(page, openShell, pomade);
    /** Of the row of `id`: the name's width, what is free on its line, and the width of each chip's slot beside the chip's own. */
    const line = (id: string) =>
      row(frame, id).evaluate((at) => {
        const name = at.querySelector('[data-testid="session-name"]') as HTMLElement;
        const box = name.parentElement as HTMLElement;
        const style = getComputedStyle(box);
        const inner = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const flow = [...box.children].filter((e) => getComputedStyle(e).position !== "absolute").map((e) => {
          const s = getComputedStyle(e);
          return e.getBoundingClientRect().width + parseFloat(s.marginRight) + (e.matches('[data-testid="cell-last"]') ? 0 : parseFloat(s.marginLeft));
        });
        const chips = [...at.querySelectorAll('[data-testid^="chip-"]')].map((c) => [Math.round((c.parentElement as HTMLElement).getBoundingClientRect().width) - 6, Math.round(c.getBoundingClientRect().width)]);
        return { name: name.clientWidth, cut: name.scrollWidth > name.clientWidth, free: inner - flow.reduce((a, b) => a + b, 0) - 6 * (flow.length - 1), chips };
      });
    const check = async (id: string): Promise<void> => {
      const got = await line(id);
      expect(got.cut, id).toBe(true);
      expect(Math.abs(got.free), JSON.stringify(got)).toBeLessThan(1);
      expect(got.name, JSON.stringify(got)).toBeGreaterThan(60);
      for (const [slot, chip] of got.chips) expect([0, chip], JSON.stringify(got)).toContain(slot);
    };
    for (const id of [HOLD, JOB, SCRIPT, FORK]) await check(id);
    for (const id of [HOLD, JOB, SCRIPT, FORK]) {
      pomade.fake.openAppTab({ projectId: "alpha", route: `sessions/${id}` });
      await expect(frame.getByTestId("detail-panel")).toHaveAttribute("data-session-id", id);
      await check(id);
    }
    // The list is wide enough for both only in the widest window.
    pomade.fake.openAppTab({ projectId: "alpha", route: `sessions/${JOB}` });
    await expect(row(frame, JOB)).toBeVisible();
    expect((await line(JOB)).chips.map(([slot]) => slot !== 0)).toEqual([true, width === 1500]);
  });
}
