// Eleven sessions of Alpha that show every status and every kind, one of them crashed and one a fork: the
// seed of the specs of the statuses and the kinds, in the built backend and the fake Pomade.

import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import type { FrameLocator, Locator, Page } from "@playwright/test";
import { createTestProvider } from "pomade-kit/fake-host";
import type { JsonValue, ProviderSession } from "pomade-kit/protocol";

import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { RUN_FINISHED_EVENT, RUN_STARTED_EVENT, type AgentRunStarted } from "../src/shared/runner-events.ts";
import { SESSIONS_GET_METHOD, SESSIONS_RENAME_METHOD, SESSIONS_SET_KIND_METHOD, SESSIONS_SET_STATUS_METHOD, type Session } from "../src/shared/sessions.ts";
import { expect, type Shell } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const id = (n: number): string => `9e9e9e9e-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const CARDS = id(1);
export const SCORES = id(2);
/** Its agent crashed. */
export const TIMER = id(3);
export const IMPORT = id(4);
/** A fork of `IMPORT`. */
export const FORK = id(5);
/** Run by the provider `harbor`. */
export const CREW = id(6);
/** A finished run of a Runner job. */
export const JOB = id(7);
/** Started by a script. */
export const SCRIPT = id(8);
/** The user set its kind, Test. */
export const TRY = id(9);
export const HOLD = id(10);
/** Its tab was closed. */
export const CLOSED = id(11);

const NAMES: Record<string, string> = {
  [CARDS]: "Cards for chapter 3",
  [SCORES]: "Explain the scoring rules",
  [TIMER]: "Timer for exam mode",
  [IMPORT]: "Import questions from a file",
  [CREW]: "Swipe to the next card",
  [JOB]: "Weekly link check",
  [SCRIPT]: "Sort the photo captions",
  [TRY]: "Try the import on two files",
  [HOLD]: "Colours for the dark theme",
  [CLOSED]: "Fix the typos in the help",
};
const IDS = [CARDS, SCORES, TIMER, IMPORT, CREW, JOB, SCRIPT, TRY, HOLD, CLOSED];

const tab = (sessionId: string, state: "idle" | "working") => ({ tabId: `tab-${sessionId.slice(-2)}`, projectId: "alpha", agentId: "claude", sessionId, state, seen: true });
const TABS = [tab(CARDS, "working"), tab(SCORES, "idle"), tab(TIMER, "idle"), tab(IMPORT, "idle"), tab(CLOSED, "idle")];
const tabOf = (sessionId: string): string => TABS.find((t) => t.sessionId === sessionId)?.tabId ?? "";

export const KINDS_SEED = {
  projects: [
    { id: "alpha", name: "Alpha", root: "Projects/alpha", group: "learning" },
    { id: "beta", name: "Beta", root: "Projects/beta", group: "learning" },
  ],
  groups: [{ id: "learning", name: "Learning" }],
  files: { "Projects/alpha/README.md": "" },
  apps: { harbor: { screens: { bridge: { title: "Bridge" } } } },
  agentTabs: TABS,
  sessions: [...IDS, FORK].map((sessionId) => ({ agentId: "claude", sessionId })),
};

const now = (ms = 0): string => new Date(Date.now() + ms).toISOString();

export const sessionOf = async (pomade: FakePomade, sessionId: string): Promise<Session | null> =>
  ((await pomade.fake.callApi(SESSIONS_GET_METHOD, { id: sessionId }).catch(() => null)) as { session: Session } | null)?.session ?? null;

/** One more prompt of the user's in `sessionId`: its next turn. */
export const nextTurn = (sandbox: Sandbox, sessionId: string): Promise<string> => claudeSession(sandbox, sessionId, prompt("Go on", now(), projectFolder(sandbox, "alpha")));

export async function seedKinds(pomade: FakePomade, sandbox: Sandbox, output: () => string): Promise<void> {
  const { fake } = pomade;
  fake.ready();
  await expect.poll(() => readFile(join(sandbox.workspace, "Apps", "pomade-agents", "settings.yaml"), "utf8").catch(() => ""), { message: output() }).toContain("finishedSince");
  const alpha = projectFolder(sandbox, "alpha");
  await mkdir(alpha, { recursive: true });

  const provider = createTestProvider({ projectId: "alpha", groupId: "learning", sessionIds: { firstMate: id(90), crewmate: CREW } });
  const crewmate = provider.reports.started[1] as ProviderSession;
  await provider.reportAgent(fake);
  await provider.reportSessions(fake, [{ ...crewmate, place: { project: "alpha" } }]);

  const run: AgentRunStarted = {
    job: "link-check", name: "Link check", run: "run-1", kind: "agent", folder: "Projects/alpha", project: "alpha", trigger: "schedule",
    sessionId: JOB, agent: "claude", mode: "auto", cwd: alpha, startedByRunner: true, startedAt: now(),
  };
  await expect.poll(() => fake.subscriptions).toContain(RUN_STARTED_EVENT);
  fake.emitEvent(RUN_STARTED_EVENT, run as unknown as JsonValue);

  // The first has the latest activity.
  const start = async (sessionId: string, text: string, i: number): Promise<void> => {
    const line = prompt(text, now((IDS.length - i) * 1000), alpha) + answer({ model: "claude-opus-5-6", input: 60_000 + 90_000 * i, output: 2000 * (i + 1), at: now((IDS.length - i) * 1000), cwd: alpha });
    await claudeSession(sandbox, sessionId, sessionId === SCRIPT ? line.replaceAll('{"type":', '{"entrypoint":"sdk-cli","type":') : line);
  };
  for (const [i, s] of IDS.entries()) await start(s, NAMES[s] ?? "", i);
  for (const s of IDS) {
    await expect.poll(async () => (await sessionOf(pomade, s))?.record?.status, { message: output() }).toBe("active");
    await fake.callApi(SESSIONS_RENAME_METHOD, { id: s, name: NAMES[s] ?? "" });
  }

  await start(FORK, "Import questions from a table", 0);
  fake.updateAgentTab(tabOf(IMPORT), { sessionId: FORK }, "fork");
  await expect.poll(async () => (await sessionOf(pomade, FORK))?.record?.forkedFrom).toBe(IMPORT);
  await fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [IMPORT], status: "done-skip" });
  await fake.callApi(SESSIONS_SET_KIND_METHOD, { ids: [TRY], kind: "test" });
  await fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [HOLD], status: "on-hold" });

  fake.emitEvent(RUN_FINISHED_EVENT, { ...run, result: "done", exitCode: 0 } as unknown as JsonValue);
  const exited = (sessionId: string, reason: string): void => fake.emitEvent("agentTab.exited", { tabId: tabOf(sessionId), projectId: "alpha", agentId: "claude", sessionId, reason });
  exited(CLOSED, "tab-closed");
  fake.closeAgentTab(tabOf(CLOSED));
  exited(TIMER, "crash");
  fake.closeAgentTab(tabOf(TIMER));
  fake.updateAgentTab(tabOf(SCORES), { seen: false });

  const states = () => Promise.all([TIMER, JOB, CLOSED].map(async (s) => [(await sessionOf(pomade, s))?.record?.status, (await sessionOf(pomade, s))?.crashedAt != null]));
  await expect.poll(states, { message: output() }).toEqual([["active", true], ["done", false], ["finished", false]]);
}

/** Alpha's Sessions tab, once it holds the seeded sessions. */
export async function openAlpha(page: Page, openShell: (page: Page) => Promise<Shell>, pomade: FakePomade): Promise<{ shell: Shell; frame: FrameLocator }> {
  pomade.fake.setActiveProject("alpha");
  const shell = await openShell(page);
  await shell.panel.getByTestId("open-sessions").click();
  const frame = shell.tabFrame("alpha");
  await expect(row(frame, CARDS)).toBeVisible();
  return { shell, frame };
}

export const row = (frame: FrameLocator, sessionId: string): Locator => frame.locator(`[data-testid="session-row"][data-session-id="${sessionId}"]`);
