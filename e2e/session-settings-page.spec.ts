// Settings › Sessions to watch, Transcript folders and Archive (ARCHITECTURE §3.8), first through the built backend: a choice with
// Undo, a folder refused, added, taken off and put back, the archive asked for before it is on; a session of an added folder cannot be resumed
// from anywhere. Then the states a sandbox does not come to by itself, from a backend of the spec's own, and the page's widths.

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { FrameLocator } from "@playwright/test";
import { connectSocket } from "pomade-kit/node";
import { WORKSPACE_PROJECT_ID, type JsonValue } from "pomade-kit/protocol";
import { HostError } from "pomade-kit/sdk";

import type { FakePomade } from "../harness/fake-pomade.ts";
import {
  SESSION_SETTINGS_CHANGED_EVENT,
  SETTINGS_ADD_TRANSCRIPT_FOLDER_METHOD,
  SETTINGS_SESSIONS_METHOD,
  SETTINGS_SET_ARCHIVE_METHOD,
  isSessionSettings,
  type SessionSettings,
  type TranscriptFolder,
} from "../src/shared/session-settings.ts";
import { SESSIONS_GET_METHOD, SESSIONS_LIST_METHOD, type SessionsAnswer } from "../src/shared/sessions.ts";
import { testSession, testSummary } from "../src/shared/test-sessions.ts";
import { sessionsRoute } from "../src/ui/core/routes.ts";
import { allProjectsFrame, expect, test, type Shell } from "./fixtures.ts";
import { ADDED, OLD_SESSIONS_POMADE, seedOldSessions } from "./old-sessions-fixtures.ts";

const openSettings = async (pomade: FakePomade, shell: Shell): Promise<FrameLocator> => {
  pomade.fake.openAppTab({ projectId: "alpha", route: "settings" });
  const tab = shell.tabFrame("alpha");
  await expect(tab.getByTestId("watched")).toBeVisible();
  return tab;
};

test.describe("through the built backend", () => {
  test.use({ seed: { into: seedOldSessions }, pomadeSeed: OLD_SESSIONS_POMADE });

  const read = async (pomade: FakePomade): Promise<SessionSettings | null> => {
    const reply = await pomade.fake.callApi(SETTINGS_SESSIONS_METHOD).catch(() => null);
    return isSessionSettings(reply) ? reply : null;
  };

  test.beforeEach(async ({ pomade, backend }) => {
    await expect.poll(async () => (await read(pomade))?.indexing, { message: backend.output(), timeout: 15_000 }).toBe(false);
  });

  test("the sessions to watch are chosen, with Undo; a folder is refused in the app's words, added, taken off and put back", async ({ page, openShell, pomade, sandbox }) => {
    const tab = await openSettings(pomade, await openShell(page));
    const folder = join(sandbox.root, "old-mac/projects");
    const toast = tab.getByTestId("toast-text");
    const all = tab.getByTestId("watch-all").getByRole("radio");
    const row = tab.locator(`[data-testid="transcript-folder"][data-path="${folder}"]`);
    const field = tab.getByTestId("transcripts-path");
    await expect(all).toBeChecked();
    await expect(tab.getByTestId("transcript-folder")).toHaveCount(3);
    await expect(tab.getByTestId("transcript-folder").getByText("Always read")).toHaveCount(3);

    await tab.getByTestId("add-transcripts").click();
    await expect(field).toBeFocused();
    await field.fill(join(sandbox.root, "old-mac"));
    await field.press("Enter");
    await expect(tab.getByTestId("transcripts-tip")).toHaveText("Its transcripts are in its folder projects: add that one.");
    await field.fill(folder);
    await tab.getByTestId("transcripts-submit").click();
    await expect(toast).toHaveText(`Added ${folder}. Its sessions join the list as they are read.`);
    await expect(field).toHaveCount(0);
    await expect(row.getByTestId("transcript-folder-holds")).toHaveText("Claude Code, 1 session");

    const before = await read(pomade);
    await expect(tab.getByTestId("watch-all-count")).toHaveText(`${before?.sessions.all} sessions`);
    await tab.getByTestId("watch-workspace").click();
    await expect(toast).toHaveText("Only sessions in the workspace are watched.");
    await expect.poll(async () => (await read(pomade))?.watch).toBe("workspace");
    await tab.getByTestId("toast-undo").click();
    await expect(all).toBeChecked();
    await expect.poll(async () => (await read(pomade))?.watch).toBe("all");

    await expect(row.getByTestId("transcript-folder-holds")).toHaveText("Claude Code, 1 session");
    await row.getByTestId("remove-transcripts").click();
    await expect(row.getByTestId("remove-transcripts-confirm")).toContainText("1 session will leave the list. The folder and its files stay on disk.");
    await row.getByTestId("confirm-transcripts").click();
    await expect(toast).toHaveText(`Removed ${folder}. Nothing on disk was deleted.`);
    await expect(row).toHaveCount(0);
    await tab.getByTestId("toast-undo").click();
    await expect(row).toHaveCount(1);
  });

  test("the archive says what it does and asks once more, with the number of sessions, before it is on; not before it is off", async ({ page, openShell, pomade, sandbox }) => {
    const tab = await openSettings(pomade, await openShell(page));
    const file = (): Promise<string> => readFile(join(sandbox.workspace, "Apps/pomade-agents/settings.yaml"), "utf8");
    const archive = tab.getByTestId("archive");
    const sw = tab.getByTestId("archive-switch");
    await expect(sw).toHaveAttribute("aria-checked", "false");
    for (const text of ["3 days after a Job or Background session is Done or Done–skip/Failed", "removes its original files", "The app’s own copy stays", "Resume puts the files back", "Yours and Crew are never archived", "every Mac that has this workspace"]) await expect(archive).toContainText(text);
    await expect(tab.getByTestId("archive-old-enough")).toHaveText("1 session");

    await sw.click();
    await expect(tab.getByTestId("archive-confirm")).toContainText("The original files of 1 session will be removed from the agents’ folders.");
    await expect(tab.getByTestId("archive-no")).toBeFocused();
    await tab.getByTestId("archive-no").click();
    await expect(tab.getByTestId("archive-confirm")).toHaveCount(0);
    await expect(sw).toHaveAttribute("aria-checked", "false");
    expect(await file()).not.toContain("archive:");

    await sw.click();
    await tab.getByTestId("archive-yes").click();
    await expect(sw).toHaveAttribute("aria-checked", "true");
    expect(await file()).toContain("archive: true");
    await sw.click();
    await expect(sw).toHaveAttribute("aria-checked", "false");
    await expect(tab.getByTestId("toast-text")).toHaveText("The archive is off. What was archived stays archived.");
    expect(await file()).not.toContain("archive: true");
  });

  test("a session of an added folder cannot be resumed from its row, its menu, its panel or with Enter, and each says why", async ({ page, openShell, pomade, sandbox }) => {
    await pomade.fake.callApi(SETTINGS_ADD_TRANSCRIPT_FOLDER_METHOD, { folder: join(sandbox.root, "old-mac/projects") });
    const shell = await openShell(page);
    pomade.fake.openAppTab({ projectId: WORKSPACE_PROJECT_ID, route: "sessions" });
    const tab = shell.tabFrame(WORKSPACE_PROJECT_ID);
    const row = tab.locator(`[data-testid="session-row"][data-session-id="${ADDED}"]`);
    const why = "Its transcript is in a folder you added. No agent looks there, so it cannot be resumed.";
    await row.hover();
    await expect(row.getByTestId("row-open")).toBeDisabled();
    await expect(row.getByTestId("row-open")).toHaveAttribute("title", why);
    await row.click({ button: "right" });
    await expect(tab.getByTestId("menu-item-open")).toBeDisabled();
    await expect(tab.getByTestId("menu-item-open")).toHaveAttribute("title", why);
    await page.keyboard.press("Escape");

    pomade.fake.openAppTab({ projectId: WORKSPACE_PROJECT_ID, route: sessionsRoute(ADDED) });
    await expect(tab.getByTestId("detail-open")).toBeDisabled();
    await expect(tab.getByTestId("detail-panel")).toContainText(why);
    await tab.getByTestId("detail-panel").getByText(why).click();
    await page.keyboard.press("Enter");
    await expect(tab.getByTestId("toast-text")).toHaveText(`The session was not opened. ${why}`);
    expect(pomade.fake.openedAgentTabs).toEqual([]);
  });
});

const own = (path: string, over: Partial<TranscriptFolder> = {}): TranscriptFolder => ({ path, shown: path, provider: "claude-code", source: "agent", agents: 1, found: true, sessions: 120, ...over });
const LONG = "/Volumes/Backup of the old laptop/Users/someone/Library/Application Support/agents/2025/transcripts/projects";
const SETTINGS: SessionSettings = {
  off: null,
  indexing: false,
  watch: "all",
  sessions: { all: 1268, workspace: 214 },
  folders: [
    own("~/.claude/projects"),
    own("Agents/*/projects", { agents: 3, sessions: 911 }),
    own("~/.codex/sessions", { provider: "codex", found: false, sessions: 0 }),
    own("Archive/old-laptop/projects", { source: "added", agents: 0, sessions: 37 }),
    own(LONG, { source: "added", agents: 0, sessions: 200, found: false }),
  ],
  archive: { on: false, afterDays: 3, oldEnough: 63, archived: 0, freedBytes: 0, left: [], waiting: null },
};
const LEFT = Array.from({ length: 24 }, (_, i) => ({
  id: `0c074000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  reason: i % 2 === 0 ? ("in-use" as const) : ("not-in-copy" as const),
  detail: i % 2 === 0 ? "A tab, a Runner run or another app has it, or may have." : "The copy has no notes-from-the-long-review-of-the-whole-quiz.md, which is in its folder.",
}));

const NAMES = ["Weekly link check", "Sort the photo captions by place, then by the day the photo was taken", "Nightly review"];
/** The sessions the archive left, all but the last: that one is no longer listed. */
const LISTED: SessionsAnswer = {
  epoch: "spec",
  revision: 1,
  full: true,
  indexing: false,
  recordsOff: null,
  sessions: LEFT.slice(0, -1).map(({ id }, i) => testSession({ id, summary: testSummary({ id }), record: { id, provider: "claude-code", agent: "claude", status: "done", name: NAMES[i % NAMES.length] ?? "" } })),
  removed: [],
};

/** Answers the page's methods with `answer()`, in the backend's place; other calls are left without an answer, as by a backend of an older version. */
async function serve(pomade: FakePomade, answer: () => SessionSettings): Promise<{ changed: () => Promise<void>; close: () => void }> {
  const connected = await connectSocket({ env: pomade.env("backend") });
  if (connected.status !== "connected") throw new Error("the spec's backend did not connect");
  await connected.host.api.serve({ [SESSIONS_LIST_METHOD]: () => LISTED, [SESSIONS_GET_METHOD]: () => ({ session: LISTED.sessions[0] }) as unknown as JsonValue, [SETTINGS_SESSIONS_METHOD]: () => answer(), [SETTINGS_SET_ARCHIVE_METHOD]: () => Promise.reject(new HostError("io-error", "EACCES: permission denied")) });
  let revision = 0;
  return {
    changed: () => connected.host.events.publish(SESSION_SETTINGS_CHANGED_EVENT, { epoch: "spec", revision: (revision += 1) } as JsonValue).then(() => undefined),
    close: () => connected.host.close(),
  };
}

test("says while nothing is known, that sessions are still read, why nothing can be changed, and what the archive left", async ({ page, openShell, pomade }) => {
  const shell = await openShell(page);
  const tab = await openSettings(pomade, shell);
  await expect(tab.getByTestId("watched")).toContainText("The settings could not be read. The Agents backend is not answering.");
  await expect(tab.getByTestId("archive-switch")).toBeDisabled();
  await expect(tab.getByTestId("add-transcripts")).toBeDisabled();

  let now: SessionSettings = { ...SETTINGS, indexing: true };
  const backend = await serve(pomade, () => now);
  try {
    await expect(tab.getByTestId("sessions-indexing")).toBeVisible();
    await expect(tab.getByTestId("watch-all-count")).toHaveText("1,268 sessions");
    const missing = tab.locator(`[data-testid="transcript-folder"][data-path="${LONG}"]`);
    await expect(missing).toContainText("Not found");
    await missing.getByTestId("remove-transcripts").click();
    await expect(missing.getByTestId("remove-transcripts-confirm")).toContainText("200 sessions will leave the list. The folder is not there now, so you can add it again only once it is back.");
    await tab.getByTestId("archive-switch").click();
    await expect(tab.getByTestId("archive-confirm")).toContainText("63 sessions");
    await expect(tab.getByTestId("archive-confirm")).toContainText("there may be more");
    await tab.getByTestId("archive-yes").click();
    await expect(tab.getByTestId("toast-text")).toHaveText("The archive was not turned on. The settings file could not be written.");
    await expect(tab.getByTestId("archive-switch")).toHaveAttribute("aria-checked", "false");

    now = { ...SETTINGS, archive: { ...SETTINGS.archive, on: true, archived: 39, freedBytes: 38_400_000, oldEnough: 24, left: LEFT, waiting: "Pomade’s tabs are not known yet." } };
    await backend.changed();
    await expect(tab.getByTestId("sessions-indexing")).toHaveCount(0);
    await expect(tab.getByTestId("archive-archived")).toHaveText("39 sessions, 38 MB freed");
    await expect(tab.getByTestId("archive-waiting")).toHaveText("Pomade’s tabs are not known yet.");
    await expect(tab.getByTestId("archive-left")).toContainText("24 sessions left as they are for now.");
    await expect(tab.getByTestId("archive-left-session")).toHaveCount(3);
    await tab.getByTestId("archive-left-all").click();
    await expect(tab.getByTestId("archive-left-session")).toHaveCount(24);
    // One that is no longer listed goes by its id.
    await expect(tab.getByTestId("archive-left-session").last().getByRole("button")).toHaveText(LEFT.at(-1)?.id ?? "");
    await tab.getByTestId("archive-left-session").first().getByRole("button", { name: "Weekly link check" }).click();
    await expect((await allProjectsFrame(page, pomade, "alpha")).getByTestId("detail-panel")).toHaveAttribute("data-session-id", LEFT[0]?.id ?? "");
    expect(pomade.fake.activeProject.id).toBe("alpha");
    pomade.fake.openAppTab({ projectId: "alpha", route: "settings" });

    const off = "The app’s settings.yaml cannot be used (it is not valid YAML).";
    now = { ...SETTINGS, off };
    await backend.changed();
    await expect(tab.getByTestId("sessions-off")).toHaveText(off);
    for (const id of ["archive-switch", "add-transcripts"]) await expect(tab.getByTestId(id)).toBeDisabled();
    await expect(tab.getByTestId("watch-all").getByRole("radio")).toBeDisabled();
    for (const button of await tab.getByTestId("remove-transcripts").all()) await expect(button).toBeDisabled();
  } finally {
    backend.close();
  }
});

for (const width of [1500, 960, 844, 764]) {
  test(`nothing runs over the page's edge in a window of ${width} px`, async ({ page, openShell, pomade }) => {
    await page.setViewportSize({ width, height: 900 });
    const backend = await serve(pomade, () => ({ ...SETTINGS, archive: { ...SETTINGS.archive, on: true, left: LEFT } }));
    try {
      const tab = await openSettings(pomade, await openShell(page));
      await expect(tab.getByTestId("archive-left-session")).toHaveCount(3);
      await tab.getByTestId("add-transcripts").click();
      const over = await tab.getByTestId("settings").evaluate((settings) => {
        const right = settings.getBoundingClientRect().right;
        return [...settings.querySelectorAll("section *")].filter((e) => e.getBoundingClientRect().right > right).map((e) => e.outerHTML.slice(0, 80));
      });
      expect(over).toEqual([]);
      // Wide enough to tell one path from another.
      for (const path of await tab.getByTestId("transcript-folder").locator("code").all()) expect((await path.boundingBox())?.width).toBeGreaterThan(100);
    } finally {
      backend.close();
    }
  });
}
