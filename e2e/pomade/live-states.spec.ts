// What Live now and the icon's badge say of an agent inside a real Pomade, which reads it off the agent's
// terminal: a turn that ended in a tab nobody looked at is Waiting, amber, until the tab is looked at; one that
// ended under the user's eyes, with or without a draft in the input box, is Idle and never Needs you; a permission prompt
// and a question are Needs you, red.

import { expect, test } from "@playwright/test";

import { SESSIONS_LIVE_IN_METHOD } from "pomade-kit/protocol";

import { Desk, type Started } from "./desk.ts";

test.describe.configure({ mode: "serial" });

test.describe("live states in Pomade", () => {
  let desk: Desk;
  let quiz: Started;
  let garden: Started;

  test.beforeAll(async () => {
    desk = await Desk.open();
    await desk.goTo("alpha");
    quiz = await desk.beginAndRest("Import the quiz");
    garden = await desk.beginAndRest("Draw the garden beds");
  });

  test.afterAll(() => desk.close());

  test("a turn that ends unseen is Waiting and the badge amber; looking at the tab makes it Idle", async () => {
    await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Idle");
    expect(await desk.badge()).toBeNull();

    await desk.lookAt(quiz.tabId);
    await desk.send("Now the pictures");
    await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Working");
    await desk.lookAt(garden.tabId);
    const seen = await desk.watch(desk.row(quiz.tabId));
    await desk.order(quiz.id, "done");
    await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Waiting");
    await expect.poll(() => desk.badge()).toEqual({ count: "1", color: "amber" });
    await expect(desk.panel.getByTestId("live-now-count")).toHaveText("1 waiting");
    // Never Idle on the way, which would say it was seen.
    expect(await seen()).toEqual({ words: ["Working", "Waiting"], badges: ["none", "amber"] });
    // For git it is at rest.
    const cwd = `${desk.sandbox.workspaceReal}/Projects/alpha`;
    expect(await desk.call(SESSIONS_LIVE_IN_METHOD, { folder: cwd })).toMatchObject({ sessions: expect.arrayContaining([expect.objectContaining({ sessionId: quiz.id, state: "idle" })]) });

    // The Sessions tab says the same; opening it is not looking at the agent.
    const tab = await desk.sessionsTab();
    await expect(desk.listed(tab, quiz.id).getByTestId("live-mark")).toHaveAttribute("data-state", "waiting");
    await desk.shoot("waiting");
    await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Waiting");

    await desk.lookAt(quiz.tabId);
    await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Idle");
    await expect.poll(() => desk.badge()).toBeNull();
  });

  test("a click on the Waiting row in Live now is looking too, from another project", async () => {
    await desk.lookAt(quiz.tabId);
    await desk.send("And the sounds");
    await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Working");
    await desk.goTo("beta");
    await desk.order(quiz.id, "done");
    await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Waiting");
    await desk.row(quiz.tabId).click();
    await expect(desk.tab(quiz.tabId)).toHaveAttribute("data-active", "true");
    await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Idle");
    await expect.poll(() => desk.badge()).toBeNull();
  });

  test("a turn that ends while the user types the next message is Idle, never Needs you", async () => {
    await desk.lookAt(quiz.tabId);
    await desk.send("Check the scores");
    await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Working");
    const seen = await desk.watch(desk.row(quiz.tabId));
    await desk.type("and then the");
    await desk.shows("❯ and then the");
    await desk.order(quiz.id, "done");
    await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Idle");
    await desk.type(" table");
    await desk.shows("❯ and then the table");
    expect(await seen()).toEqual({ words: ["Working", "Idle"], badges: ["none"] });

    // The draft is left there and the turn it becomes ends unseen: Waiting, not red either.
    await desk.page.keyboard.press("Enter");
    await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Working");
    await desk.type("one more");
    await desk.shows("❯ one more");
    await desk.lookAt(garden.tabId);
    await desk.order(quiz.id, "done");
    await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Waiting");
    expect((await seen()).badges).toEqual(["none", "amber"]);
    await desk.lookAt(quiz.tabId);
    await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Idle");
    for (let i = 0; i < "one more".length; i++) await desk.page.keyboard.press("Backspace");
  });

  for (const [order, text] of [["permission", "Do you want to proceed?"], ["question", "Which season first?"]] as const) {
    test(`a ${order} is Needs you and the badge red, the tab in front or not, until it is answered`, async () => {
      await desk.lookAt(quiz.tabId);
      await desk.send(`Try the ${order}`);
      await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Working");
      await desk.order(quiz.id, order);
      await desk.shows(text);
      await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Needs you");
      await expect.poll(() => desk.badge()).toEqual({ count: "1", color: "red" });

      // Red wins over the amber of another session.
      await desk.lookAt(garden.tabId);
      await desk.send(`Water the beds before the ${order}`);
      await expect(desk.word(desk.row(garden.tabId))).toHaveText("Working");
      await desk.lookAt(quiz.tabId);
      await desk.order(garden.id, "done");
      await expect(desk.word(desk.row(garden.tabId))).toHaveText("Waiting");
      expect(await desk.badge()).toEqual({ count: "1", color: "red" });
      await expect(desk.panel.getByTestId("live-now-count")).toHaveText("1 needs you · 1 waiting");
      await desk.shoot(`needs-you-${order}`);

      await desk.page.keyboard.press("Enter");
      await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Working");
      await expect.poll(() => desk.badge()).toEqual({ count: "1", color: "amber" });
      await desk.order(quiz.id, "done");
      await expect(desk.word(desk.row(quiz.tabId))).toHaveText("Idle");
      await desk.lookAt(garden.tabId);
      await expect.poll(() => desk.badge()).toBeNull();
    });
  }
});
