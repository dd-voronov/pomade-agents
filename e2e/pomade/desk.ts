// A person at a real Pomade with this app in it, for the specs of the status model: agents started from the "+"
// menu, messages typed into their tabs, tabs clicked and closed, Pomade quit and started again on the same
// sandbox — and what that person then sees: Live now, the badge on the Agents icon, the Sessions tab.
// The agent is the full-screen stand-in (`harness/claude-screen.mjs`), mapped onto the fixture folder agent; what it does by
// itself (its turn ends, it asks, it crashes) is ordered with `order`.

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, type ElectronApplication, type FrameLocator, type Locator, type Page } from "@playwright/test";
import type { SessionStatus } from "pomade-kit/protocol";
import type { HostClient } from "pomade-kit/sdk";

import { BUILD_DIR, FIXTURE_PROJECTS, readManifest } from "../../harness/app.ts";
import { requireBuiltPomade } from "../../harness/real-pomade.ts";
import { shortUserData } from "../../harness/runner.ts";
import { createSandbox, type Sandbox } from "../../harness/sandbox.ts";
import { agentRuns, orderAgent, useStandInClaude, writeProjects, type Told } from "../../harness/stand-in-claude.ts";
import { STEPS_FOLDER } from "../../src/command/steps-folder.ts";
import type { NextPrinted, WorkAnswer, WorkTold } from "../../src/shared/analysis-runs.ts";
import { SESSIONS_GET_METHOD, SESSIONS_LIST_METHOD, isSessionsAnswer, isSessionsGetResult, type Session } from "../../src/shared/sessions.ts";
import { launchPomade, platformClient } from "./pomade.ts";

const manifest = readManifest();
/** Screenshots for review land here. */
const ARTIFACTS = fileURLToPath(new URL("../artifacts", import.meta.url));

export const AGENT = "claude-libra";
export type Project = "alpha" | "beta";
/** What the agent does by itself: `harness/claude-screen.mjs`. */
export type Order = "done" | "permission" | "question" | "crash" | "crash-shell";

/** The badge on the Agents icon, as it is drawn: filled red, or ringed amber. */
export type Badge = { count: string; color: "red" | "amber" | "plain" } | null;

export interface Started {
  tabId: string;
  /** Its session, bound to the tab and with its record. */
  id: string;
}

export interface DeskOptions {
  /** Writes into the sandbox before Pomade first starts. */
  seed?: (sandbox: Sandbox) => Promise<void>;
  /** Pomade's test hooks. */
  env?: Record<string, string>;
  /** Claude Code itself is there too, as the same stand-in: the agent the app starts by itself. */
  claude?: boolean;
  /** Pomade's commands are on the `PATH` of its terminals. */
  commands?: boolean;
  /** Build folders of other apps in this Pomade. */
  apps?: readonly string[];
}

export class Desk {
  readonly sandbox: Sandbox;
  readonly #env: Record<string, string>;
  readonly #apps: readonly string[];
  /** Pomade's own folder, when its commands are on. */
  readonly pomadeHome: string | undefined;
  #app: ElectronApplication | null = null;
  #page: Page | null = null;
  #host: HostClient | null = null;

  #steps: string | null = null;

  private constructor(sandbox: Sandbox, { env = {}, commands = false, apps = [] }: DeskOptions) {
    this.sandbox = sandbox;
    this.#env = env;
    this.#apps = apps;
    this.pomadeHome = commands ? join(sandbox.root, "pomade-home") : undefined;
  }

  /** A sandbox with the stand-in agent, and Pomade started on it. */
  static async open(options: DeskOptions = {}): Promise<Desk> {
    const { seed, claude = false } = options;
    requireBuiltPomade();
    const sandbox = await createSandbox(manifest.id);
    const desk = new Desk(sandbox, options);
    const builtIn = { id: "claude", store: join(sandbox.home, ".claude") };
    await useStandInClaude(sandbox, [{ id: AGENT, store: desk.store }, ...(claude ? [builtIn] : [])], claude ? ["codex"] : ["claude", "codex"]);
    await writeProjects(sandbox, FIXTURE_PROJECTS);
    await seed?.(sandbox);
    try {
      await desk.start();
    } catch (err) {
      await desk.close();
      throw err;
    }
    return desk;
  }

  get page(): Page {
    if (this.#page === null) throw new Error("Pomade does not run");
    return this.#page;
  }

  /** Pomade's own client: it calls the app's API. */
  get host(): HostClient {
    if (this.#host === null) throw new Error("Pomade does not run");
    return this.#host;
  }

  /** The folder agent's own folder. */
  get store(): string {
    return join(this.sandbox.workspace, "Agents", AGENT);
  }

  transcript(id: string, project: Project = "alpha"): string {
    return join(this.store, "projects", join(this.sandbox.workspaceReal, "Projects", project).replace(/[^a-zA-Z0-9]/g, "-"), `${id}.jsonl`);
  }

  /** Start Pomade; resolves with Live now open and every session read, each with its record. */
  async start(): Promise<void> {
    const { app, page } = await launchPomade(this.sandbox, [BUILD_DIR, ...this.#apps], this.pomadeHome, { ...(this.#apps.length > 0 ? shortUserData(this.sandbox) : {}), ...this.#env });
    this.#app = app;
    this.#page = page;
    await expect(page.getByTestId("app-shell")).toBeVisible();
    this.#host = await platformClient(this.sandbox);
    await expect
      .poll(async () => {
        const answer = await this.call(SESSIONS_LIST_METHOD, {}).catch(() => null);
        return isSessionsAnswer(answer) && !answer.indexing && answer.sessions.every((s) => s.record !== null);
      }, { timeout: 20_000 })
      .toBe(true);
    await this.#openPanel();
  }

  async quit(): Promise<void> {
    this.#host?.close();
    await this.#app?.close();
    this.#host = this.#app = this.#page = null;
  }

  async close(): Promise<void> {
    await this.quit();
    if (this.#steps !== null) await rm(this.#steps, { recursive: true, force: true });
    await this.sandbox.cleanup();
  }

  /** A folder of this desk's own among those of the analysis' steps, the only place whose files the command takes. */
  async steps(): Promise<string> {
    if (this.#steps === null) {
      await mkdir(STEPS_FOLDER, { recursive: true, mode: 0o700 });
      this.#steps = await mkdtemp(join(STEPS_FOLDER, "e2e-"));
    }
    return this.#steps;
  }

  call(method: string, params: Record<string, unknown>): Promise<unknown> {
    return this.host.apps.call(manifest.id, method, params as never, { timeoutMs: 20_000 });
  }

  async session(id: string): Promise<Session | null> {
    const answer = await this.call(SESSIONS_GET_METHOD, { id }).catch(() => null);
    return isSessionsGetResult(answer) ? answer.session : null;
  }

  async status(id: string): Promise<SessionStatus | undefined> {
    return (await this.session(id))?.record?.status;
  }

  /** The status, and why the app moved it (`null`: it did not). */
  async moved(id: string): Promise<[SessionStatus | undefined, string | null]> {
    const session = await this.session(id);
    return [session?.record?.status, session?.move?.why ?? null];
  }

  /** The session whose first message is `text`, once it is there with a record. */
  async startedWith(text: string): Promise<Session> {
    let found: Session | undefined;
    await expect
      .poll(async () => {
        const answer = await this.call(SESSIONS_LIST_METHOD, {});
        found = isSessionsAnswer(answer) ? answer.sessions.find((s) => s.summary.firstMessage?.text === text && s.record !== null) : undefined;
        return found !== undefined;
      }, { message: `a session that starts with “${text}”`, timeout: 15_000 })
      .toBe(true);
    return found as Session;
  }

  /** The session in tab `tabId`, once it has its first message and a record. */
  async startedWithin(tabId: string): Promise<Session> {
    let found: Session | undefined;
    await expect
      .poll(async () => {
        const answer = await this.call(SESSIONS_LIST_METHOD, {});
        found = isSessionsAnswer(answer) ? answer.sessions.find((s) => s.tab?.tabId === tabId && s.summary.firstMessage !== null && s.record !== null) : undefined;
        return found !== undefined;
      }, { message: `a session in the tab ${tabId}`, timeout: 15_000 })
      .toBe(true);
    return found as Session;
  }

  // ── What the person does ───────────────────────────────────────────────

  async goTo(project: Project | "__workspace__"): Promise<void> {
    const row = this.page.getByTestId(`project-${project}`);
    await row.click();
    await expect(row).toHaveAttribute("data-active", "true");
    await this.#openPanel();
  }

  /** Live now beside the project in front: Pomade keeps the open side panel for each project. */
  async #openPanel(): Promise<void> {
    const icon = this.page.getByTestId(`strip-app-${manifest.id}-agents`);
    if ((await icon.getAttribute("data-active-panel")) === null) await icon.click();
    await expect(this.panel.getByTestId("live-now-panel")).toBeVisible();
  }

  tab(tabId: string): Locator {
    return this.page.getByTestId(`tab-${tabId}`);
  }

  /** Its tab in front, the keyboard in it: a click on the tab that is in front already takes the keyboard away. */
  async lookAt(tabId: string): Promise<void> {
    if ((await this.tab(tabId).getAttribute("data-active")) !== "true") await this.tab(tabId).click();
    await expect(this.tab(tabId)).toHaveAttribute("data-active", "true");
  }

  /** The text the agent in front shows. */
  async shows(text: string): Promise<void> {
    await expect(this.page.getByText(text).filter({ visible: true }).first()).toBeVisible({ timeout: 15_000 });
  }

  /** The ids of the tabs in the strip. */
  tabs(): Promise<string[]> {
    return this.page.getByTestId("tabstrip").getByRole("tab").evaluateAll((els) => els.map((el) => (el.getAttribute("data-testid") ?? "").replace(/^tab-/, "")));
  }

  /** A new agent of the project in front, from the "+" menu. */
  async newAgent(): Promise<string> {
    const before = await this.tabs();
    await this.page.getByTestId("tab-add").click();
    await this.page.getByTestId(`tab-add-agent-${AGENT}`).click();
    let tabId: string | undefined;
    await expect.poll(async () => (tabId = (await this.tabs()).find((id) => !before.includes(id))), { timeout: 15_000 }).toBeDefined();
    await this.shows("? for shortcuts");
    return tabId as string;
  }

  /** Type into the tab in front, without Enter, once the keyboard is in it. */
  async type(text: string): Promise<void> {
    const front = this.page.locator("[data-term-id]").filter({ visible: true });
    await expect(front.locator(".xterm-helper-textarea")).toBeFocused();
    await this.page.keyboard.type(text);
  }

  /** A message or a command, typed into the tab in front and submitted. */
  async send(text: string): Promise<void> {
    await this.type(text);
    await this.page.keyboard.press("Enter");
  }

  /** A new agent with its first message: its turn runs. */
  async begin(text: string): Promise<Started> {
    const tabId = await this.newAgent();
    await this.send(text);
    const { id } = await this.startedWith(text);
    await expect.poll(async () => (await this.session(id))?.tab?.tabId, { timeout: 15_000 }).toBe(tabId);
    await expect.poll(async () => (await this.session(id))?.live).toBe("working");
    return { tabId, id };
  }

  /** The same, its first turn over and seen. */
  async beginAndRest(text: string): Promise<Started> {
    const started = await this.begin(text);
    await this.order(started.id, "done");
    await expect.poll(() => this.live(started.id)).toBe("idle");
    return started;
  }

  /** The tab's ×, and yes to Pomade's question about a running agent. */
  async closeTab(tabId: string): Promise<void> {
    await this.tab(tabId).hover();
    await this.page.getByTestId(`close-${tabId}`).click();
    await this.page.getByTestId("terminal-close-confirm").click();
    await expect(this.tab(tabId)).toHaveCount(0);
  }

  /** The × of a tab no agent runs in: Pomade asks nothing. */
  async closeDeadTab(tabId: string): Promise<void> {
    await this.tab(tabId).hover();
    await this.page.getByTestId(`close-${tabId}`).click();
    await expect(this.tab(tabId)).toHaveCount(0);
  }

  /** The session picked in the Sessions tab of the project in front, its details open. */
  async pick(id: string): Promise<FrameLocator> {
    const tab = await this.sessionsTab();
    const row = this.listed(tab, id);
    // For some milliseconds after a dialog of Pomade's closes or the tab comes to the front, Pomade's own page takes the pointer.
    await expect(async () => {
      await row.hover();
      expect(await row.evaluate((el) => el.matches(":hover"))).toBe(true);
    }).toPass({ timeout: 5000 });
    await row.click();
    await expect(tab.getByTestId("detail-panel")).toHaveAttribute("data-session-id", id);
    return tab;
  }

  /** The status the user gives it, with the button in its details. */
  async setStatus(id: string, status: SessionStatus): Promise<void> {
    const tab = await this.pick(id);
    await tab.getByTestId(`status-${status}`).click();
    await expect.poll(() => this.moved(id)).toEqual([status, null]);
  }

  /** Resume in its details; resolves to the new tab's id once its agent has the conversation. */
  async resume(id: string): Promise<string> {
    const tab = await this.pick(id);
    await tab.getByTestId("detail-open").click();
    await this.shows(`RESUMED ${id}`);
    await expect.poll(async () => (await this.session(id))?.live, { timeout: 15_000 }).toBe("idle");
    return (await this.session(id))?.tab?.tabId ?? "";
  }

  /** What the agent of the session does by itself. */
  order(id: string, order: Order): Promise<void> {
    return orderAgent(this.sandbox, id, order);
  }

  /** A command the agent of the session runs in its terminal. */
  runs(id: string, command: string): Promise<Told> {
    return agentRuns(this.sandbox, id, command);
  }

  /** The same of `pomade-agents <args>`, which must succeed: what it answers. */
  async told<T>(id: string, args: string): Promise<T> {
    const run = await this.runs(id, `pomade-agents ${args}`);
    expect(run, args).toMatchObject({ code: 0, stderr: "" });
    return JSON.parse(run.stdout) as T;
  }

  /** Have the agent of the session go through all works of a run of the analysis: `does` hands each in or gives it up. */
  async eachWork(id: string, run: number, does: (work: WorkTold, task: string) => Promise<void>): Promise<void> {
    for (;;) {
      const { assignments = [], then } = await this.told<NextPrinted>(id, `analysis next --run ${run}`);
      if (then !== "do") return expect(then).toBe("end");
      for (const { works, task } of assignments) for (const work of works) await does((await this.told<WorkAnswer>(id, `analysis work --id ${work}`)).assignment, task);
    }
  }

  // ── What the person sees ───────────────────────────────────────────────

  get panel(): FrameLocator {
    return this.page.frameLocator(`[data-testid="panel-frame-app-${manifest.id}-agents"]`);
  }

  row(tabId: string): Locator {
    return this.panel.locator(`[data-testid="live-row"][data-tab="${tabId}"]`);
  }

  crashedRow(id: string): Locator {
    return this.panel.locator(`[data-testid="live-row"][data-crashed="${id}"]`);
  }

  /** The row's word in Live now. */
  word(row: Locator): Locator {
    return row.getByTestId("live-row-state");
  }

  /** The session's live state as the app shows it. */
  async live(id: string): Promise<string | undefined> {
    const session = await this.session(id);
    return session?.waiting ? "waiting" : session?.live;
  }

  async badge(): Promise<Badge> {
    const badge = this.page.getByTestId(`strip-badge-app-${manifest.id}-agents`);
    if ((await badge.count()) === 0) return null;
    const drawn = await badge.evaluate((el) => {
      const colorOf = (token: string): string => {
        const probe = document.createElement("i");
        probe.style.color = `var(${token})`;
        el.append(probe);
        const { color } = getComputedStyle(probe);
        probe.remove();
        return color;
      };
      const { backgroundColor, borderTopWidth, borderTopColor } = getComputedStyle(el);
      return { count: el.textContent, fill: backgroundColor, ring: borderTopWidth === "0px" ? null : borderTopColor, red: colorOf("--danger"), amber: colorOf("--warning") };
    });
    const color = drawn.fill === drawn.red ? "red" : drawn.ring === drawn.amber ? "amber" : "plain";
    return { count: drawn.count, color };
  }

  /** The Sessions tab of the project in front, opened from the panel: its table, no session picked. */
  async sessionsTab(): Promise<FrameLocator> {
    await this.panel.getByTestId("open-sessions").click();
    const frame = this.page.locator(`[data-testid="app-frame-${manifest.id}"]`).filter({ visible: true });
    await expect(frame).toHaveCount(1);
    // The tab shows what it showed before until the button's route reaches it.
    await expect(frame.contentFrame().getByTestId("sessions-table")).toBeVisible();
    return frame.contentFrame();
  }

  listed(tab: FrameLocator, id: string): Locator {
    return tab.locator(`[data-testid="session-row"][data-session-id="${id}"]`);
  }

  /** Every word the row in Live now shows from now on, and every color of the badge. */
  async watch(row: Locator): Promise<() => Promise<{ words: string[]; badges: string[] }>> {
    const words = await row.evaluateHandle((el) => {
      const seen: string[] = [];
      const note = (): void => {
        const word = el.querySelector('[data-testid="live-row-state"]')?.textContent ?? "";
        if (seen.at(-1) !== word) seen.push(word);
      };
      note();
      new MutationObserver(note).observe(el, { childList: true, subtree: true, characterData: true });
      return seen;
    });
    const badges = await this.page.evaluateHandle((testId) => {
      const seen: string[] = [];
      const note = (): void => {
        const el = document.querySelector(`[data-testid="${testId}"]`);
        const now = el === null ? "none" : el.hasAttribute("data-urgent") ? "red" : el.hasAttribute("data-waiting") ? "amber" : "plain";
        if (seen.at(-1) !== now) seen.push(now);
      };
      note();
      new MutationObserver(note).observe(document.body, { childList: true, subtree: true, attributes: true });
      return seen;
    }, `strip-badge-app-${manifest.id}-agents`);
    return async () => ({ words: await words.jsonValue(), badges: await badges.jsonValue() });
  }

  async shoot(name: string): Promise<void> {
    await mkdir(ARTIFACTS, { recursive: true });
    await this.page.screenshot({ path: join(ARTIFACTS, `pomade-${name}.png`), animations: "disabled" });
  }
}
