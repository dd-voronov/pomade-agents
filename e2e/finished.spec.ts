// The status Finished, the kinds and the moves the app makes by itself (ARCHITECTURE §2.4), through the
// built backend and the fake Pomade: a closed tab, `/exit` and `/clear` end an Active session, a crash and
// Pomade quitting do not; a resume moves nothing, a new turn does, one found again after a restart does not;
// a Runner job's run ends Done or Done–skip/Failed, and Finished once the user wrote into it; the sessions there
// before the status are sorted once, when Pomade told every open tab; the table shows Finished sessions.

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { AgentTabExitedPayload, JsonValue } from "pomade-kit/protocol";

import { BUILT_BACKEND } from "../harness/app.ts";
import { spawnBackend } from "../harness/backend-process.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { RUN_FINISHED_EVENT, RUN_STARTED_EVENT, type AgentRunStarted } from "../src/shared/runner-events.ts";
import { SESSION_CLOSED_EVENT, SESSION_STATUS_CHANGED_EVENT, STATUS_WINDOW_MS } from "../src/shared/session-events.ts";
import { SESSIONS_GET_METHOD, SESSIONS_LIST_METHOD, SESSIONS_OPEN_METHOD, SESSIONS_SET_KIND_METHOD, isSessionsAnswer, type Session, type SessionsUpdated } from "../src/shared/sessions.ts";
import { expect, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const id = (n: number): string => `7c7c7c7c-0000-4000-8000-00000000000${n}`;
const [CLOSED, EXITED, CLEARED, CRASHED, QUIT, NEXT] = [id(1), id(2), id(3), id(4), id(5), id(6)];
const TABS: Record<string, string> = { [CLOSED]: "tab-closed", [EXITED]: "tab-exited", [CLEARED]: "tab-cleared", [CRASHED]: "tab-crashed", [QUIT]: "tab-quit" };
const MODEL = "claude-opus-5-5";
const SHOTS = fileURLToPath(new URL("./artifacts", import.meta.url));

const at = (ms = 0): string => new Date(Date.now() + ms).toISOString();
const sessionOf = async (pomade: FakePomade, sessionId: string): Promise<Session | null> =>
  ((await pomade.fake.callApi(SESSIONS_GET_METHOD, { id: sessionId }).catch(() => null)) as { session: Session } | null)?.session ?? null;
const statusOf = async (pomade: FakePomade, sessionId: string): Promise<string | undefined> => (await sessionOf(pomade, sessionId))?.record?.status;
const statuses = (pomade: FakePomade, ids: string[]): Promise<(string | undefined)[]> => Promise.all(ids.map((s) => statusOf(pomade, s)));
const whyOf = async (pomade: FakePomade, sessionId: string): Promise<string | null> => (await sessionOf(pomade, sessionId))?.move?.why ?? null;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The first run is over and the sessions are sorted: a session started from now on is Active. */
async function ready(pomade: FakePomade, sandbox: Sandbox, message: string): Promise<void> {
  pomade.fake.ready();
  await expect.poll(() => readFile(join(sandbox.workspace, "Apps", "pomade-agents", "settings.yaml"), "utf8").catch(() => ""), { message }).toContain("finishedSince");
}

const exited = (pomade: FakePomade, sessionId: string, reason: AgentTabExitedPayload["reason"]): void =>
  pomade.fake.emitEvent("agentTab.exited", { tabId: TABS[sessionId] ?? "", projectId: "alpha", agentId: "claude", sessionId, reason });

test.describe("sessions in agent tabs", () => {
  test.use({ pomadeSeed: { files: { "Projects/alpha/README.md": "", "Projects/beta/README.md": "" }, agentTabs: Object.entries(TABS).map(([sessionId, tabId]) => ({ tabId, projectId: "alpha", agentId: "claude", sessionId, state: "idle" as const })), sessions: [{ agentId: "claude", sessionId: EXITED, cwd: "Projects/alpha" }] } });

  test("a closed tab, /exit and /clear finish an Active session, a crash and Pomade quitting do not; a resume moves nothing, a new turn makes it Active, and one found again after a restart does not", async ({ page, openShell, pomade, sandbox, backend }) => {
    const alpha = projectFolder(sandbox, "alpha");
    await mkdir(alpha, { recursive: true });
    await ready(pomade, sandbox, backend.output());
    const all = [CLOSED, EXITED, CLEARED, CRASHED, QUIT];
    for (const [i, s] of all.entries()) await claudeSession(sandbox, s, prompt(`Quiz question ${i + 1}`, at(), alpha) + answer({ model: MODEL, input: 1000, at: at(1), cwd: alpha }));
    await expect.poll(() => statuses(pomade, all), { message: backend.output() }).toEqual(all.map(() => "active"));
    const closed: JsonValue[] = [];
    const changed: JsonValue[] = [];
    pomade.fake.subscribeAs("pomade-git", SESSION_CLOSED_EVENT, closed);
    pomade.fake.subscribeAs("pomade-git", SESSION_STATUS_CHANGED_EVENT, changed);

    exited(pomade, CLOSED, "tab-closed");
    pomade.fake.closeAgentTab(TABS[CLOSED] ?? "");
    exited(pomade, EXITED, "exit");
    pomade.fake.closeAgentTab(TABS[EXITED] ?? "");
    await claudeSession(sandbox, NEXT, prompt("Start over", at(), alpha));
    pomade.fake.updateAgentTab(TABS[CLEARED] ?? "", { sessionId: NEXT }, "clear");
    exited(pomade, CRASHED, "crash");
    pomade.fake.closeAgentTab(TABS[CRASHED] ?? "");
    exited(pomade, QUIT, "quit");
    await expect.poll(() => statuses(pomade, [...all, NEXT]), { message: backend.output() }).toEqual(["finished", "finished", "finished", "active", "active", "active"]);
    expect(await Promise.all([CLOSED, EXITED, CLEARED].map((s) => whyOf(pomade, s)))).toEqual(["tab-closed", "exit", "clear"]);
    // B tells a session as its tab left it; C tells the move.
    expect(closed.map((e) => (e as { sessionId: string; status: string }).status)).toEqual(["active", "active", "active"]);
    await expect.poll(() => changed.map((e) => (e as { to: string }).to), { timeout: STATUS_WINDOW_MS + 3000 }).toEqual(["finished", "finished", "finished"]);

    // The table shows them, between On hold and Done.
    const { panel, tabFrame } = await openShell(page);
    await panel.getByTestId("open-sessions").click();
    const frame = tabFrame("alpha");
    await expect(frame.getByTestId("group-count-finished")).toHaveText("3");
    await expect(frame.getByTestId("group-count-active")).toHaveText("3");
    await page.screenshot({ path: `${SHOTS}/finished-table.png` });
    await frame.locator(`[data-testid="session-row"][data-session-id="${CLOSED}"]`).click();
    await expect(frame.getByTestId("status-tab-finished")).toHaveAttribute("aria-selected", "true");
    await page.screenshot({ path: `${SHOTS}/finished-panel.png` });

    await pomade.fake.callApi(SESSIONS_OPEN_METHOD, { id: EXITED });
    await expect.poll(async () => (await sessionOf(pomade, EXITED))?.tab).not.toBeNull();
    await pause(300);
    expect(await statuses(pomade, [EXITED])).toEqual(["finished"]);
    await claudeSession(sandbox, EXITED, prompt("One more question", at(), alpha));
    await expect.poll(() => whyOf(pomade, EXITED), { message: backend.output() }).toBe("new-turn");
    expect(await statusOf(pomade, EXITED)).toBe("active");

    // The transcripts are read again: no turn in them is new.
    await backend.stop();
    const again = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade });
    try {
      await expect.poll(() => statuses(pomade, [...all, NEXT]), { message: again.output() }).toEqual(["finished", "active", "finished", "active", "active", "active"]);
      await pause(500);
      expect(await statuses(pomade, [...all, NEXT])).toEqual(["finished", "active", "finished", "active", "active", "active"]);
    } finally {
      await again.stop();
    }
  });
});

test("a Runner job's session is Done when its run ends well and Done–skip/Failed when it fails, one the user wrote into is Finished, and no other app hears a status change", async ({ pomade, sandbox, backend }) => {
  const alpha = projectFolder(sandbox, "alpha");
  await mkdir(alpha, { recursive: true });
  await ready(pomade, sandbox, backend.output());
  const [well, badly, joined] = [id(1), id(2), id(3)];
  const run = (sessionId: string): AgentRunStarted => ({ job: "nightly", name: "Nightly review", run: `run-${sessionId}`, kind: "agent", folder: "Projects/alpha", project: "alpha", trigger: "schedule", sessionId, agent: "claude", mode: "auto", cwd: alpha, startedByRunner: true, startedAt: at() });
  for (const s of [well, badly, joined]) {
    pomade.fake.emitEvent(RUN_STARTED_EVENT, run(s) as unknown as JsonValue);
    // Runner types the exit command: no message of the user's.
    await claudeSession(sandbox, s, prompt("Review the night's PRs", at(), alpha) + prompt("/exit", at(1), alpha));
  }
  await expect.poll(async () => (await Promise.all([well, badly, joined].map((s) => sessionOf(pomade, s)))).map((s) => [s?.kind, s?.record?.status]), { message: backend.output() }).toEqual([["job", "active"], ["job", "active"], ["job", "active"]]);
  const changed: JsonValue[] = [];
  pomade.fake.subscribeAs("pomade-git", SESSION_STATUS_CHANGED_EVENT, changed);

  // The user's message is written just before the run ends.
  await claudeSession(sandbox, joined, prompt("And the drafts too", at(), alpha));
  for (const [s, result] of [[well, "done"], [badly, "failed"], [joined, "failed"]] as const) {
    pomade.fake.emitEvent(RUN_FINISHED_EVENT, { ...run(s), result, exitCode: result === "done" ? 0 : 1 } as unknown as JsonValue);
  }
  await expect.poll(async () => (await Promise.all([well, badly, joined].map((s) => sessionOf(pomade, s)))).map((s) => [s?.kind, s?.record?.status, s?.move?.why]), { message: backend.output() }).toEqual([
    ["job", "done", "run-ended"],
    ["job", "done-skip", "run-failed"],
    ["yours", "finished", "run-ended"],
  ]);
  await pause(STATUS_WINDOW_MS + 500);
  expect(changed).toEqual([]);

  const set = (await pomade.fake.callApi(SESSIONS_SET_KIND_METHOD, { ids: [well], kind: "yours" })) as unknown as SessionsUpdated;
  expect(set.sessions[0]).toMatchObject({ kind: "yours", kindFound: "job", kindByHand: true, record: { status: "done" }, move: { why: "run-ended" } });
});

test.describe("a data folder from before the status Finished", () => {
  const [OPEN, GONE, HELD, OLD] = [id(1), id(2), id(3), id(4)];
  const BEFORE: Record<string, string> = { [OPEN]: "active", [GONE]: "active", [HELD]: "on-hold", [OLD]: "done" };
  const dataDir = (sandbox: Sandbox): string => join(sandbox.workspace, "Apps", "pomade-agents");
  test.use({
    seed: {
      into: async (sandbox: Sandbox) => {
        const alpha = projectFolder(sandbox, "alpha");
        await mkdir(join(dataDir(sandbox), "sessions"), { recursive: true });
        await writeFile(join(dataDir(sandbox), "settings.yaml"), "adoptedAt: 2026-11-01T00:00:00.000Z\n");
        for (const [s, status] of Object.entries(BEFORE)) {
          await claudeSession(sandbox, s, prompt("An old question", "2026-11-05T10:00:00.000Z", alpha));
          await writeFile(join(dataDir(sandbox), "sessions", `${s}.yaml`), `# mine\nid: ${s}\nprovider: claude-code\nagent: claude\nstatus: ${status}\n`);
        }
      },
    },
    // Of Pomade's last run, not brought back yet.
    pomadeSeed: { agentTabs: [{ tabId: "tab-open", projectId: "alpha", agentId: "claude", sessionId: OPEN, state: "exited" }] },
  });

  test("an Active session in no open tab becomes Finished once, when Pomade told every tab; the others stay as they are", async ({ pomade, sandbox, backend }) => {
    const ids = [OPEN, GONE, HELD, OLD];
    await expect.poll(() => statuses(pomade, ids), { message: backend.output() }).toEqual(Object.values(BEFORE));
    await pause(500);
    expect(await statuses(pomade, ids), "not before every tab is known").toEqual(Object.values(BEFORE));

    await ready(pomade, sandbox, backend.output());
    expect(await statuses(pomade, ids)).toEqual(["active", "finished", "on-hold", "done"]);
    expect(await whyOf(pomade, GONE)).toBe("no-tab");
    for (const s of [OPEN, HELD, OLD]) expect(await readFile(join(dataDir(sandbox), "sessions", `${s}.yaml`), "utf8")).toMatch(new RegExp(`^# mine\\nid: ${s}\\nprovider: claude-code\\nagent: claude\\nstatus: ${BEFORE[s] ?? ""}\\n(?![\\s\\S]*moved:)`));
    const list = await pomade.fake.callApi(SESSIONS_LIST_METHOD);
    expect(isSessionsAnswer(list) && list.sessions.every((s) => s.record !== null)).toBe(true);
    expect((await readdir(join(dataDir(sandbox), "sessions"))).filter((name) => name.endsWith(".tmp"))).toEqual([]);

    // A tab closed with no agent in it: the user closed it.
    pomade.fake.closeAgentTab("tab-open");
    await expect.poll(() => whyOf(pomade, OPEN), { message: backend.output() }).toBe("tab-closed");
  });
});
