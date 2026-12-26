// What every e2e test gets: its own sandbox (temp HOME with copies of the fixture stores, temp
// workspace, temp Pomade user data), its own fake Pomade, and — when it asks for `backend` — the
// built backend running in that sandbox. Nothing here reads or writes outside the sandbox, but for
// `steps`: the command takes the files of an analysis' steps from one folder only.

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";

import { test as base, expect, type FrameLocator, type Locator, type Page } from "@playwright/test";
import type { FakeHostOptions } from "pomade-kit/fake-host";

import { BUILT_BACKEND, FIXTURE_PROJECTS, readManifest, type AppManifest } from "../harness/app.ts";
import { spawnBackend, type BackendProcess } from "../harness/backend-process.ts";
import { startFakePomade, type FakePomade } from "../harness/fake-pomade.ts";
import { createSandbox, type Sandbox } from "../harness/sandbox.ts";
import { STEPS_FOLDER } from "../src/command/steps-folder.ts";
import { PROVIDER_AGENTS_METHOD } from "../src/shared/providers.ts";
import { ALL_PROJECTS_TAB } from "../src/ui/core/sessions-project.ts";
import { APP_URL } from "./ports.ts";

export interface Shell {
  /** The Live now panel's frame. */
  readonly panel: FrameLocator;
  /** The app's tab frame in a project's tab strip. */
  tabFrame(projectId: string): FrameLocator;
}

export interface Seed {
  into(sandbox: Sandbox): Promise<void>;
}

interface Fixtures {
  /** Writes into the sandbox before the backend starts (`test.use({ seed: { into } })`); none by default. */
  seed: Seed | null;
  /** Pomade names the sandbox's workspace through a symlink (`test.use({ workspaceLink: true })`). */
  workspaceLink: boolean;
  /** What the fake Pomade has at start besides the fixture projects — its agent tabs, the sessions
   *  `agentTabs.resume` finds, the workspace's files, its projects with the agents each offers and
   *  its groups, the other apps, and the roster `agentTabs.launch` accepts (`test.use({ pomadeSeed: { agentTabs: [...] } })`);
   *  nothing by default, the projects `alpha` and `beta`. */
  pomadeSeed: Pick<FakeHostOptions, "agentTabs" | "sessions" | "files" | "projects" | "groups" | "apps" | "activeProject" | "roster">;
  manifest: AppManifest;
  sandbox: Sandbox;
  /** A folder of this test's own among those of the analysis' steps. */
  steps: string;
  pomade: FakePomade;
  backend: BackendProcess;
  /** Open the fake Pomade's window with the app in it. */
  openShell: (page: Page) => Promise<Shell>;
}

/** The frame element of the app's tab in a project's tab strip: the one opened first, before any keyed tab. */
export function tabFrameElement(page: Page, projectId: string): Locator {
  return page.locator(`iframe[data-surface="tab"][data-project-id="${projectId}"]`).first();
}

/** The app's tab frame in a project's tab strip. */
export function tabFrameOf(page: Page, projectId: string): FrameLocator {
  return tabFrameElement(page, projectId).contentFrame();
}

/** The app's tab in a project's tab strip: what the user clicks to show it. */
export function tabButton(page: Page, pomade: FakePomade, projectId: string): Locator {
  const tab = pomade.fake.appTabs.find((t) => t.projectId === projectId);
  if (tab === undefined) throw new Error(`the app has no tab open in ${projectId}`);
  return page.getByTestId(`tab-${tab.tabId}`);
}

/** A tab the app opened beside its own in a project, by its key and title, once it is open. */
export async function keyedFrame(page: Page, pomade: FakePomade, projectId: string, { key, title }: { key: string; title: string }): Promise<FrameLocator> {
  const find = () => pomade.fake.appTabs.find((tab) => tab.projectId === projectId && tab.key === key);
  await expect.poll(() => find()?.title, { message: `the tab ${key} of ${projectId}` }).toBe(title);
  return page.getByTestId(`tab-frame-${find()?.tabId ?? ""}`).contentFrame();
}
export const allProjectsFrame = (page: Page, pomade: FakePomade, projectId: string): Promise<FrameLocator> => keyedFrame(page, pomade, projectId, ALL_PROJECTS_TAB);
export const graphFrame = (page: Page, pomade: FakePomade, projectId: string): Promise<FrameLocator> => keyedFrame(page, pomade, projectId, { key: "graph", title: "Agents · Graph" });

/** Open `pomade`'s window, hosting the built app, in `page`. */
export async function openWindow(page: Page, pomade: FakePomade): Promise<Shell> {
  await page.goto(await pomade.serveWindow(APP_URL));
  return {
    panel: page.frameLocator('[data-testid="panel-frame-agents"]'),
    tabFrame: (projectId) => tabFrameOf(page, projectId),
  };
}

/** Resolves once the backend answers calls: it serves its API a moment after it connects, and a call
 *  made before, a provider's report among them, is refused as `app-absent`. */
export async function apiServed(pomade: FakePomade, output: () => string): Promise<void> {
  await expect.poll(() => pomade.fake.callApi(PROVIDER_AGENTS_METHOD).then(() => true, () => false), { message: `the backend serves its API\n${output()}` }).toBe(true);
}

export const test = base.extend<Fixtures>({
  seed: [null, { option: true }],
  workspaceLink: [false, { option: true }],
  pomadeSeed: [{}, { option: true }],
  manifest: async ({}, use) => {
    await use(readManifest());
  },
  sandbox: async ({ manifest, workspaceLink }, use) => {
    const sandbox = await createSandbox(manifest.id, { workspaceLink });
    await use(sandbox);
    await sandbox.cleanup();
  },
  steps: async ({}, use) => {
    await mkdir(STEPS_FOLDER, { recursive: true, mode: 0o700 });
    const folder = await mkdtemp(join(STEPS_FOLDER, "e2e-"));
    await use(folder);
    await rm(folder, { recursive: true, force: true });
  },
  pomade: async ({ manifest, sandbox, pomadeSeed }, use) => {
    const pomade = await startFakePomade({
      manifest,
      socketPath: sandbox.socketPath,
      appKey: sandbox.appKey,
      host: { projects: FIXTURE_PROJECTS, activeProject: "alpha", workspaceRoot: sandbox.workspace, pomadeVersion: "0.0.0-e2e", ...pomadeSeed },
    });
    await use(pomade);
    await pomade.close();
  },
  backend: async ({ seed, sandbox, pomade }, use) => {
    if (seed !== null) await seed.into(sandbox);
    const backend = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade });
    await expect.poll(() => pomade.backendCount(), { message: `the backend connects\n${backend.output()}` }).toBe(1);
    await use(backend);
    await backend.stop();
  },
  openShell: async ({ pomade }, use) => {
    await use((page) => openWindow(page, pomade));
  },
});

export { expect };
