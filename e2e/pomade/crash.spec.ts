// An agent that crashes inside a real Pomade: its session keeps a red row in Live now and a red badge, its status
// stays, through a restart of Pomade too; resuming the session or dismissing the crash ends it, for good.

import { expect, test } from "@playwright/test";

import { Desk, type Started } from "./desk.ts";

test.describe.configure({ mode: "serial" });

test.describe("a crash in Pomade", () => {
  let desk: Desk;
  let quiz: Started;

  test.beforeAll(async () => {
    desk = await Desk.open();
    await desk.goTo("alpha");
  });

  test.afterAll(() => desk.close());

  const isRed = async (id: string): Promise<void> => {
    await expect(desk.word(desk.crashedRow(id))).toHaveText("Needs you");
    await expect(desk.crashedRow(id).getByTestId("live-row-agent")).toHaveText(/^crashed · /);
    await expect.poll(() => desk.badge()).toEqual({ count: "1", color: "red" });
    expect((await desk.session(id))?.crashedAt).toEqual(expect.any(String));
  };
  const isOver = async (id: string): Promise<void> => {
    await expect(desk.crashedRow(id)).toHaveCount(0);
    await expect.poll(() => desk.badge()).toBeNull();
    expect((await desk.session(id))?.crashedAt).toBeNull();
  };

  test("its row is red, its status stays, and both hold over a restart of Pomade", async () => {
    quiz = await desk.begin("Import the quiz");
    await desk.order(quiz.id, "crash");
    await isRed(quiz.id);
    expect(await desk.moved(quiz.id)).toEqual(["active", null]);
    await desk.shoot("crashed");

    await desk.quit();
    await desk.start();
    await desk.goTo("alpha");
    await isRed(quiz.id);
    expect(await desk.moved(quiz.id)).toEqual(["active", null]);
  });

  test("a click on the row resumes the session, and the crash is over, over a restart too", async () => {
    await desk.crashedRow(quiz.id).click();
    await desk.shows(`RESUMED ${quiz.id}`);
    await isOver(quiz.id);
    await expect.poll(() => desk.live(quiz.id)).toBe("idle");
    quiz = { id: quiz.id, tabId: (await desk.session(quiz.id))?.tab?.tabId ?? "" };
    expect(await desk.moved(quiz.id)).toEqual(["active", null]);

    await desk.quit();
    await desk.start();
    await desk.goTo("alpha");
    await expect.poll(() => desk.live(quiz.id), { timeout: 20_000 }).toBe("idle");
    await isOver(quiz.id);
    // A session that runs shows no crash: only one Closed again tells that it was taken note of.
    await desk.closeTab(quiz.tabId);
    await expect.poll(() => desk.moved(quiz.id)).toEqual(["finished", "tab-closed"]);
    await isOver(quiz.id);
  });

  test("Dismiss takes the row away and nothing else, over a restart too", async () => {
    await desk.resume(quiz.id);
    await desk.order(quiz.id, "crash");
    await isRed(quiz.id);
    await desk.panel.getByTestId("live-dismiss").click();
    await isOver(quiz.id);
    expect(await desk.moved(quiz.id)).toEqual(["finished", "tab-closed"]);

    await desk.quit();
    await desk.start();
    await desk.goTo("alpha");
    await isOver(quiz.id);
    expect(await desk.moved(quiz.id)).toEqual(["finished", "tab-closed"]);
  });

  test("Dismiss in its details does the same, and the details stay open", async () => {
    const garden = await desk.begin("Plan the garden");
    await desk.order(garden.id, "crash");
    await isRed(garden.id);
    const tab = await desk.pick(garden.id);
    await expect(tab.getByTestId("detail-live")).toHaveAttribute("data-state", "needs-you");
    await expect(tab.getByTestId("detail-live")).toContainText(/crashed/i);
    await desk.shoot("crash-details");
    await tab.getByTestId("detail-dismiss").click();
    await isOver(garden.id);
    await expect(tab.getByTestId("detail-dismiss")).toHaveCount(0);
    await expect(tab.getByTestId("detail-live")).toHaveAttribute("data-state", "closed");
    await expect(tab.getByTestId("detail-panel")).toHaveAttribute("data-session-id", garden.id);
    expect(await desk.moved(garden.id)).toEqual(["active", null]);
  });

  test("a shell that dies under its agent leaves a dead tab; closing that tab ends the crash and finishes the session", async () => {
    const garden = await desk.begin("Draw the garden beds");
    await desk.order(garden.id, "crash-shell");
    await isRed(garden.id);
    expect(await desk.moved(garden.id)).toEqual(["active", null]);
    await desk.closeDeadTab(garden.tabId);
    await isOver(garden.id);
    await expect.poll(() => desk.moved(garden.id)).toEqual(["finished", "tab-closed"]);
  });
});
