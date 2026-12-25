// Sessions whose originals are gone, inside a real Pomade, which resumes a session only when its transcript is where
// the agent looks for it: one the agent's own clean-up deleted, and one the archive took away. The archive takes only
// a job's session that has been Done for 3 days, and only once it is on.

import { mkdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

import { expect, test } from "@playwright/test";

import type { Sandbox } from "../../harness/sandbox.ts";
import { SETTINGS_SESSIONS_METHOD, isSessionSettings, type SessionSettings } from "../../src/shared/session-settings.ts";
import { answer, projectFolder, prompt } from "../transcripts.ts";
import { AGENT, Desk } from "./desk.ts";

const isThere = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

test.describe("a deleted original in Pomade", () => {
  let desk: Desk;

  test.beforeAll(async () => {
    desk = await Desk.open();
    await desk.goTo("alpha");
  });

  test.afterAll(() => desk.close());

  test("the session resumes from its copy, and a new turn makes it Active", async () => {
    const { id, tabId } = await desk.beginAndRest("Import the quiz");
    // Done copies it at once.
    await desk.setStatus(id, "done");
    await expect.poll(() => isThere(join(desk.sandbox.workspace, "Apps/pomade-agents/sessions", AGENT, `${id}.tar.gz`))).toBe(true);
    await desk.closeTab(tabId);
    await expect.poll(async () => (await desk.session(id))?.live).toBe("closed");
    const costBefore = (await desk.session(id))?.summary.costUsd;
    await rm(desk.transcript(id));
    await expect.poll(async () => (await desk.session(id))?.summary.fromCopy).toBe(true);
    expect((await desk.session(id))?.summary).toMatchObject({ firstMessage: { text: "Import the quiz" }, costUsd: costBefore });

    await desk.resume(id);
    expect(await isThere(desk.transcript(id))).toBe(true);
    expect(await desk.moved(id)).toEqual(["done", null]);
    await desk.send("Now the pictures");
    await expect.poll(() => desk.moved(id)).toEqual(["active", "new-turn"]);
    await desk.order(id, "done");
    await expect.poll(() => desk.live(id)).toBe("idle");
    expect((await desk.session(id))?.summary).toMatchObject({ fromCopy: false, prompts: 2 });
  });
});

test.describe("the archive in Pomade", () => {
  const DAY = 24 * 60 * 60_000;
  const JOB = "0c075000-0000-4000-8000-0000000000e1";
  const YOURS = "0c075000-0000-4000-8000-0000000000e2";
  const FRESH = "0c075000-0000-4000-8000-0000000000e3";
  /** Session → how many days ago it was Done, and the job that ran it. */
  const SEEDED: [string, number, string | null][] = [[JOB, 4, "Nightly review"], [YOURS, 40, null], [FRESH, 2, "Nightly review"]];
  let desk: Desk;

  /** Done sessions of the folder agent's in Alpha, with files as old as they are. */
  const seed = async (sandbox: Sandbox): Promise<void> => {
    const put = async (path: string, content: string, at: string): Promise<void> => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
      await utimes(path, new Date(at), new Date(at));
    };
    const cwd = projectFolder(sandbox, "alpha");
    for (const [id, days, job] of SEEDED) {
      const at = new Date(Date.now() - days * DAY).toISOString();
      const transcript = join(sandbox.workspace, "Agents", AGENT, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"), `${id}.jsonl`);
      await put(transcript, prompt("Review the night's PRs", at, cwd) + answer({ model: "claude-opus-5-5", input: 100, at, cwd }), at);
      const byRunner = job === null ? "" : `startedByRunner:\n  job: ${job}\n`;
      await put(join(sandbox.workspace, "Apps/pomade-agents/sessions", `${id}.yaml`), `id: ${id}\nprovider: claude-code\nagent: ${AGENT}\nstatus: done\nmoved:\n  to: done\n  at: ${at}\n${byRunner}`, at);
    }
    const before = new Date(Date.now() - 90 * DAY).toISOString();
    await put(join(sandbox.workspace, "Apps/pomade-agents/settings.yaml"), `adoptedAt: ${before}\nfinishedSince: ${before}\n`, before);
  };
  const settings = async (): Promise<SessionSettings["archive"]> => {
    const answered = await desk.call(SETTINGS_SESSIONS_METHOD, {});
    if (!isSessionSettings(answered)) throw new Error("not session settings");
    return answered.archive;
  };
  const originals = (): Promise<boolean[]> => Promise.all(SEEDED.map(([id]) => isThere(desk.transcript(id))));

  test.beforeAll(async () => {
    desk = await Desk.open({ seed });
    await desk.goTo("alpha");
  });

  test.afterAll(() => desk.close());

  test("off, nothing goes; on, only the job Done for 3 days goes, and it resumes again", async () => {
    // The archive starts once Pomade has been connected for a minute.
    test.setTimeout(200_000);
    const kinds = await Promise.all(SEEDED.map(async ([id]) => (await desk.session(id))?.kind));
    expect(kinds).toEqual(["job", "yours", "job"]);
    expect(await settings()).toMatchObject({ on: false, oldEnough: 1, archived: 0 });
    // Past that minute, and past the archive's next look (5 s).
    await wait(70_000);
    expect(await originals()).toEqual([true, true, true]);

    // Turned on as the user does: the switch asks first, and No leaves it off.
    const page = await desk.sessionsTab();
    await page.getByTestId("view-settings").click();
    const toggle = page.getByTestId("archive-switch");
    await expect(page.getByTestId("archive-old-enough")).toHaveText("1 session");
    await toggle.click();
    await expect(page.getByTestId("archive-confirm")).toBeVisible();
    await expect(page.getByTestId("archive-no")).toBeFocused();
    await desk.shoot("archive-asks");
    await page.getByTestId("archive-no").click();
    await expect(page.getByTestId("archive-confirm")).toHaveCount(0);
    expect(await settings()).toMatchObject({ on: false });
    await toggle.click();
    await page.getByTestId("archive-yes").click();
    await expect(toggle).toBeChecked();
    await expect.poll(settings, { timeout: 20_000 }).toMatchObject({ on: true, oldEnough: 0, archived: 1, left: [] });
    await expect(page.getByTestId("archive-archived")).toHaveText(/^1 session, .* freed$/);
    await expect(page.getByTestId("archive-old-enough")).toHaveText("None");
    await desk.shoot("archived");
    expect(await originals()).toEqual([false, true, true]);
    expect(await desk.session(JOB)).toMatchObject({ summary: { fromCopy: true }, record: { status: "done" } });

    await desk.resume(JOB);
    expect(await originals()).toEqual([true, true, true]);
    expect(await desk.status(JOB)).toBe("done");
    await desk.send("What did you find?");
    await expect.poll(() => desk.moved(JOB)).toEqual(["active", "new-turn"]);
    expect(await settings()).toMatchObject({ archived: 0 });
  });
});
