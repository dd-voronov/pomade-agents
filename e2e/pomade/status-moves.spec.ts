// What moves a session's status inside a real Pomade: its tab closed, `/exit` and `/clear` make an Active session
// Finished and leave one On hold; quitting Pomade and starting it again changes none; a resume changes none either,
// and the agent's next turn makes Finished, On hold and Done Active, but not Done–skip/Failed.

import { appendFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { SessionStatus } from "pomade-kit/protocol";

import { Desk } from "./desk.ts";

test.describe.configure({ mode: "serial" });

test.describe("status moves in Pomade", () => {
  let desk: Desk;

  test.beforeAll(async () => {
    desk = await Desk.open();
    await desk.goTo("alpha");
  });

  test.afterAll(() => desk.close());

  test("closing the tab makes an Active session Finished and leaves one On hold", async () => {
    const active = await desk.beginAndRest("Close me");
    const held = await desk.beginAndRest("Hold me");
    expect(await desk.moved(active.id)).toEqual(["active", null]);
    await desk.setStatus(held.id, "on-hold");

    await desk.closeTab(active.tabId);
    await expect.poll(() => desk.moved(active.id)).toEqual(["finished", "tab-closed"]);
    await desk.closeTab(held.tabId);
    await expect.poll(async () => (await desk.session(held.id))?.live).toBe("closed");
    // The one closed later shows that this one's end was heard.
    const after = await desk.beginAndRest("Closed after it");
    await desk.closeTab(after.tabId);
    await expect.poll(() => desk.status(after.id)).toBe("finished");
    expect(await desk.moved(held.id)).toEqual(["on-hold", null]);

    const tab = await desk.sessionsTab();
    await expect(desk.listed(tab, active.id)).toHaveAttribute("data-status", "finished");
    await expect(desk.listed(tab, held.id)).toHaveAttribute("data-status", "on-hold");
    await desk.shoot("finished");
  });

  test("so does /exit, which leaves no row in Live now", async () => {
    const active = await desk.beginAndRest("Leave me");
    await desk.send("/exit");
    await expect.poll(() => desk.moved(active.id)).toEqual(["finished", "exit"]);
    await expect(desk.row(active.tabId)).toHaveCount(0);
    await expect(desk.crashedRow(active.id)).toHaveCount(0);

    const held = await desk.beginAndRest("Hold me at the exit");
    await desk.setStatus(held.id, "on-hold");
    await desk.lookAt(held.tabId);
    await desk.send("/exit");
    await expect(desk.row(held.tabId)).toHaveCount(0);
    const after = await desk.beginAndRest("Left after it");
    await desk.send("/exit");
    await expect.poll(() => desk.status(after.id)).toBe("finished");
    expect(await desk.moved(held.id)).toEqual(["on-hold", null]);
  });

  test("/clear makes the session it leaves Finished, or leaves it On hold; the new one is Active in the same tab", async () => {
    const first = await desk.beginAndRest("Before the clear");
    await desk.send("/clear");
    await desk.send("After the clear");
    const second = await desk.startedWith("After the clear");
    await expect.poll(async () => (await desk.session(second.id))?.tab?.tabId).toBe(first.tabId);
    await expect.poll(() => desk.moved(first.id)).toEqual(["finished", "clear"]);
    expect(await desk.moved(second.id)).toEqual(["active", null]);
    await desk.order(second.id, "done");
    await expect.poll(() => desk.live(second.id)).toBe("idle");

    await desk.setStatus(second.id, "on-hold");
    await desk.lookAt(first.tabId);
    await desk.send("/clear");
    await desk.send("After the second clear");
    const third = await desk.startedWith("After the second clear");
    await expect.poll(async () => (await desk.session(third.id))?.tab?.tabId).toBe(first.tabId);
    expect(await desk.moved(second.id)).toEqual(["on-hold", null]);
    await desk.order(third.id, "done");
    await expect.poll(() => desk.live(third.id)).toBe("idle");
    await desk.closeTab(first.tabId);
    await expect.poll(() => desk.moved(third.id)).toEqual(["finished", "tab-closed"]);
  });

  test("the keys 1 to 5 set the status of the session picked, with the keyboard in the Sessions tab, and are typed as text in a terminal and a search", async () => {
    const { id, tabId } = await desk.beginAndRest("Set me by a key");
    const tab = await desk.pick(id);
    const keys: [string, SessionStatus][] = [["2", "on-hold"], ["3", "finished"], ["4", "done"], ["5", "done-skip"], ["1", "active"]];
    for (const [key, status] of keys) {
      await desk.page.keyboard.press(key);
      await expect.poll(() => desk.moved(id), { message: `after ${key}` }).toEqual([status, null]);
      await expect(tab.getByTestId(`status-${status}`)).toHaveAttribute("aria-pressed", "true");
    }

    await tab.getByTestId("search-field").click();
    await desk.page.keyboard.press("4");
    await expect(tab.getByTestId("search-field")).toHaveValue("4");
    await desk.page.keyboard.press("Backspace");
    await desk.lookAt(tabId);
    await desk.type("4");
    await desk.shows("❯ 4");
    // A key that set a status would have by now: the turn it begins is told after it.
    await desk.page.keyboard.press("Enter");
    await expect.poll(() => desk.live(id)).toBe("working");
    expect(await desk.moved(id)).toEqual(["active", null]);
    await desk.order(id, "done");
    await expect.poll(() => desk.live(id)).toBe("idle");
    await desk.closeTab(tabId);
  });

  test("a resume changes no status; the next turn makes Finished, On hold and Done Active, and not Done–skip/Failed", async () => {
    const { id, tabId } = await desk.beginAndRest("Come back to me");
    await desk.closeTab(tabId);
    await expect.poll(() => desk.moved(id)).toEqual(["finished", "tab-closed"]);
    const turnFrom = async (status: SessionStatus, after: SessionStatus): Promise<void> => {
      const resumed = await desk.resume(id);
      expect(await desk.status(id), "after the resume").toBe(status);
      await desk.send(`On from ${status}`);
      await expect.poll(() => desk.live(id)).toBe("working");
      await desk.order(id, "done");
      await expect.poll(() => desk.live(id)).toBe("idle");
      await expect.poll(() => desk.moved(id)).toEqual([after, after === "active" ? "new-turn" : null]);
      await desk.closeTab(resumed);
      await expect.poll(() => desk.status(id)).toBe(after === "active" ? "finished" : after);
    };
    await turnFrom("finished", "active");
    for (const [status, after] of [["on-hold", "active"], ["done", "active"], ["done-skip", "done-skip"]] as const) {
      await desk.setStatus(id, status);
      await turnFrom(status, after);
    }
  });

  test("quitting Pomade and starting it again changes no status, of a session at work and in another project too", async () => {
    const rests = await desk.beginAndRest("Rest over the restart");
    const works = await desk.begin("Work over the restart");
    const held = await desk.beginAndRest("Held over the restart");
    await desk.setStatus(held.id, "on-hold");
    const done = await desk.beginAndRest("Done over the restart");
    await desk.setStatus(done.id, "done");
    await desk.goTo("beta");
    const beta = await desk.beginAndRest("In the other project");
    const all = [rests, works, held, done, beta];
    const statuses = async () => Promise.all(all.map(({ id }) => desk.moved(id)));
    const before = await statuses();
    expect(before).toEqual([["active", null], ["active", null], ["on-hold", null], ["done", null], ["active", null]]);

    await desk.quit();
    await desk.start();
    await desk.goTo("beta");
    await expect.poll(() => desk.live(beta.id), { timeout: 20_000 }).toBe("idle");
    // Alpha's tabs wait to be opened: each still has its session.
    for (const { id, tabId } of all) expect((await desk.session(id))?.tab?.tabId).toBe(tabId);
    expect(await statuses()).toEqual(before);
    await expect(desk.panel.locator("[data-crashed]")).toHaveCount(0);

    await desk.goTo("alpha");
    for (const { id } of all) await expect.poll(() => desk.live(id), { timeout: 20_000 }).toBe("idle");
    expect(await statuses()).toEqual(before);

    // And a tab that came back is closed as any other.
    await desk.closeTab(rests.tabId);
    await expect.poll(() => desk.moved(rests.id), { timeout: 10_000 }).toEqual(["finished", "tab-closed"]);
  });

  test("a tab closed while its shell is still starting the agent again finishes its session too", async () => {
    const { id, tabId } = await desk.beginAndRest("Close me at once");
    await desk.quit();
    // Pomade tells of no agent's end then: none ran yet.
    await appendFile(join(desk.sandbox.home, ".zshrc"), "\nsleep 5\n");
    await desk.start();
    await desk.goTo("alpha");
    await expect.poll(async () => (await desk.session(id))?.live).toBe("idle");
    await desk.closeTab(tabId);
    await expect.poll(() => desk.moved(id), { timeout: 10_000 }).toEqual(["finished", "tab-closed"]);
  });
});

// Pomade looks for a tab's session this long after a message.
const BIND_WINDOW_MS = 3000;

test.describe("a pause after /clear in Pomade", () => {
  let desk: Desk;

  test.beforeAll(async () => {
    desk = await Desk.open({ env: { POMADE_TEST_SESSION_BIND_WINDOW_MS: String(BIND_WINDOW_MS) } });
    await desk.goTo("alpha");
  });

  test.afterAll(() => desk.close());

  test("/clear, a pause longer than Pomade's window, then a message: the old session is Finished by the clear, the new one is Active and has the tab", async () => {
    const first = await desk.beginAndRest("Before the pause");
    await desk.send("/clear");
    // eslint-disable-next-line playwright/no-wait-for-timeout -- the pause is what is tested
    await desk.page.waitForTimeout(BIND_WINDOW_MS * 2);
    await desk.send("After the pause");
    const second = await desk.startedWith("After the pause");
    await expect.poll(async () => (await desk.session(second.id))?.tab?.tabId, { timeout: 10_000 }).toBe(first.tabId);
    await expect.poll(() => desk.moved(first.id)).toEqual(["finished", "clear"]);
    expect((await desk.session(first.id))?.live).toBe("closed");
    expect(await desk.moved(second.id)).toEqual(["active", null]);
    await expect.poll(() => desk.live(second.id)).toBe("working");
    await desk.order(second.id, "done");
    await expect.poll(() => desk.live(second.id)).toBe("idle");
    await desk.closeTab(first.tabId);
    await expect.poll(() => desk.moved(second.id)).toEqual(["finished", "tab-closed"]);
  });
});
