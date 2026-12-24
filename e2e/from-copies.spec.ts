// Sessions whose originals are gone, over the built backend (T-072): they stay in the Sessions tab with the name and the cost
// they had, through a restart; Resume puts the files back first, says so meanwhile, and opens one tab however often it is
// clicked; when the files cannot be put back it says why and opens nothing. The published API does the same.
// `COPIES_SHOTS=<folder>` also writes screenshots.

import { mkdirSync } from "node:fs";
import { chmod, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { FrameLocator, Locator, Page } from "@playwright/test";

import { BUILT_BACKEND } from "../harness/app.ts";
import { spawnBackend } from "../harness/backend-process.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { openCopyStore } from "../src/backend/copies/copy-store.ts";
import { ROSTER_LAUNCH_SPEC_METHOD } from "../src/shared/roster.ts";
import { SESSIONS_GET_METHOD, SESSIONS_LAST_MESSAGE_METHOD, SESSIONS_OPEN_METHOD, SESSIONS_RENAME_METHOD, isSessionsGetResult, type Session } from "../src/shared/sessions.ts";
import { SESSIONS_USAGE_BY_DAY_METHOD } from "../src/shared/usage-by-day.ts";
import { expect, test, type Shell } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const SHOTS = process.env.COPIES_SHOTS;
if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true });
const shoot = async (page: Page, name: string): Promise<void> => {
  if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, `T-072-${name}.png`) });
};

const GONE = "0c072000-0000-4000-8000-0000000000e1";
const KEPT = "0c072000-0000-4000-8000-0000000000e2";
const AT = "2026-11-12T10:00:00.000Z";
const LATER = "2026-11-14T10:00:00.000Z";

const store = (sandbox: Sandbox): string => join(sandbox.home, ".claude", "projects", "-e2e");
const transcript = (sandbox: Sandbox): string => join(store(sandbox), `${GONE}.jsonl`);
const isThere = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);
const row = (frame: FrameLocator, id: string): Locator => frame.locator(`[data-testid="session-row"][data-session-id="${id}"]`);

const sessionOf = async (pomade: FakePomade, id = GONE): Promise<Session | null> => {
  const reply = await pomade.fake.callApi(SESSIONS_GET_METHOD, { id }).catch(() => null);
  return isSessionsGetResult(reply) ? reply.session : null;
};

/** The session is copied; then its files are deleted, as Claude Code deletes old ones. */
async function lose(sandbox: Sandbox, pomade: FakePomade, output: () => string): Promise<void> {
  const copies = openCopyStore({ folder: join(sandbox.workspace, "Apps", "pomade-agents", "transcripts"), now: () => new Date(), log: () => {} });
  await expect.poll(async () => (await copies.list()).map(({ id }) => id), { message: output(), timeout: 15_000 }).toEqual(expect.arrayContaining([GONE, KEPT]));
  await rm(transcript(sandbox));
  await rm(join(store(sandbox), GONE), { recursive: true });
  await expect.poll(async () => (await sessionOf(pomade))?.summary.fromCopy, { message: output() }).toBe(true);
}

async function openAlpha(page: Page, openShell: (page: Page) => Promise<Shell>): Promise<FrameLocator> {
  const shell = await openShell(page);
  await shell.panel.getByTestId("open-sessions").click();
  return shell.tabFrame("alpha");
}

/** Every text the tab's toast shows from now on. */
async function toasts(frame: FrameLocator): Promise<() => Promise<string[]>> {
  const body = frame.locator("body");
  await body.evaluate((el) => {
    const seen: string[] = [];
    Object.assign(globalThis, { seenToasts: seen });
    new MutationObserver(() => {
      const text = el.querySelector('[data-testid="toast-text"]')?.textContent ?? "";
      if (text !== "" && seen.at(-1) !== text) seen.push(text);
    }).observe(el, { childList: true, subtree: true, characterData: true });
  });
  return () => body.evaluate(() => (globalThis as unknown as { seenToasts: string[] }).seenToasts);
}

test.describe("sessions whose originals are gone", () => {
  test.use({
    viewport: { width: 1280, height: 720 },
    seed: {
      async into(sandbox) {
        const cwd = projectFolder(sandbox, "alpha");
        // $1 of its own and $5 of a sub-agent's.
        await claudeSession(sandbox, GONE, prompt("Build the quiz import", AT, cwd) + answer({ model: "claude-opus-5-6", input: 10, output: 50_000, at: AT, cwd, text: "The zebra import works." }));
        await mkdir(join(store(sandbox), GONE, "subagents"), { recursive: true });
        await writeFile(join(store(sandbox), GONE, "subagents", "agent-a.jsonl"), answer({ model: "claude-opus-5-6", input: 10, output: 250_000, at: LATER, cwd }));
        await claudeSession(sandbox, KEPT, prompt("Plan the week", LATER, cwd));
      },
    },
    pomadeSeed: {
      files: { "Projects/alpha/README.md": "" },
      sessions: [{ agentId: "claude", sessionId: GONE, cwd: "Projects/alpha" }],
    },
  });

  test("stay in the list with name, cost and messages, through a restart, and answer every read", async ({ page, openShell, pomade, sandbox, backend }) => {
    await expect.poll(async () => (await sessionOf(pomade))?.record?.status, { message: backend.output() }).toBe("finished");
    await pomade.fake.callApi(SESSIONS_RENAME_METHOD, { id: GONE, name: "Quiz import" });
    await expect.poll(async () => (await sessionOf(pomade))?.summary.costUsd?.toFixed(2)).toBe("6.00");
    const reads = (): Promise<unknown[]> =>
      Promise.all([pomade.fake.callApi(SESSIONS_LAST_MESSAGE_METHOD, { id: GONE }), pomade.fake.callApi(SESSIONS_USAGE_BY_DAY_METHOD, { ids: [GONE], timeZone: "UTC" })]);
    const before = await reads();

    const alpha = await openAlpha(page, openShell);
    await row(alpha, GONE).click();
    await expect(alpha.getByTestId("fact-cost")).toHaveText("~$6.00· sub-agents ~$5.00");
    await lose(sandbox, pomade, backend.output);
    expect(await reads()).toEqual(before);
    await expect(row(alpha, GONE)).toHaveCount(1);
    await expect(alpha.getByTestId("detail-name")).toHaveText("Quiz import");
    await expect(alpha.getByTestId("fact-cost")).toHaveText("~$6.00· sub-agents ~$5.00");
    await shoot(page, "gone");
    await alpha.getByTestId("search-field").fill("zebra");
    await expect(row(alpha, GONE)).toBeVisible();
    await expect(row(alpha, KEPT)).toHaveCount(0);

    await backend.stop();
    const again = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade });
    try {
      await expect.poll(async () => (await sessionOf(pomade))?.summary, { message: again.output() }).toMatchObject({ fromCopy: true, subAgents: { costUsd: expect.closeTo(5, 2) as unknown } });
      expect(await reads()).toEqual(before);
    } finally {
      await again.stop();
    }
  });

  test("Resume puts the files back, then opens one tab, however often it is clicked", async ({ page, openShell, pomade, sandbox, backend }) => {
    const before = await sandbox.snapshot(sandbox.home);
    await expect.poll(() => sessionOf(pomade), { message: backend.output() }).not.toBeNull();
    await lose(sandbox, pomade, backend.output);
    const alpha = await openAlpha(page, openShell);
    await row(alpha, GONE).click();
    const seen = await toasts(alpha);
    await alpha.getByTestId("detail-open").dblclick();
    await expect(alpha.getByTestId("toast-text"), backend.output()).toHaveText(/^Resumed in a new agent tab in Alpha/);
    expect((await seen())[0]).toBe("Putting the session’s files back from the app’s copy…");
    expect(pomade.fake.openedAgentTabs.map((tab) => tab.sessionId)).toEqual([GONE]);
    expect(await sandbox.snapshot(sandbox.home)).toEqual(before);
    await expect.poll(async () => (await sessionOf(pomade))?.summary).toMatchObject({ fromCopy: false, transcript: transcript(sandbox) });
    expect((await sessionOf(pomade))?.summary.costUsd?.toFixed(2)).toBe("6.00");
  });

  test("a resume whose files cannot be put back says why, and opens nothing", async ({ page, openShell, pomade, sandbox, backend }) => {
    await expect.poll(() => sessionOf(pomade), { message: backend.output() }).not.toBeNull();
    await lose(sandbox, pomade, backend.output);
    const alpha = await openAlpha(page, openShell);
    await row(alpha, GONE).click();
    await chmod(store(sandbox), 0o500);
    try {
      await alpha.getByTestId("detail-open").click();
      await expect(alpha.getByTestId("toast-text"), backend.output()).toHaveText("The session was not opened. Its files could not be put back: the app may not write there.");
      await shoot(page, "not-put-back");
    } finally {
      await chmod(store(sandbox), 0o700);
    }
    expect(pomade.fake.openedAgentTabs).toEqual([]);
    expect(await isThere(transcript(sandbox))).toBe(false);
    await expect(row(alpha, GONE)).toHaveAttribute("data-status", "finished");
  });

  test("another app's resume finds the files too: by sessions.open, and by the launch line it asks for", async ({ pomade, sandbox, backend }) => {
    await expect.poll(() => sessionOf(pomade), { message: backend.output() }).not.toBeNull();
    await lose(sandbox, pomade, backend.output);
    expect(await pomade.fake.callApi(ROSTER_LAUNCH_SPEC_METHOD, { agent: "claude", mode: "normal", resume: GONE })).toMatchObject({ args: ["--resume", GONE] });
    expect(await isThere(transcript(sandbox))).toBe(true);
    await lose(sandbox, pomade, backend.output);
    await Promise.all([1, 2].map(() => pomade.fake.callApi(SESSIONS_OPEN_METHOD, { id: GONE })));
    expect(await isThere(join(store(sandbox), GONE, "subagents", "agent-a.jsonl"))).toBe(true);
    expect(pomade.fake.openedAgentTabs).toHaveLength(1);
  });
});
