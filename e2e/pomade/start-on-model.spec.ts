// Another app starts agents inside a real Pomade on a model and at an effort it names
// (`agentTabs.launch`): the agent gets them as its CLI takes them — the very arguments this app's
// `roster.launchSpec` answers for the same model and effort — and the Agents app lists the session
// on that model. A launch that names neither passes nothing more than the mode does. The other app is
// a dev-linked folder with a command of its own; the agents are stand-ins (`STAND_IN_AGENT`).

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import type { HostClient } from "pomade-kit/sdk";

import { BUILD_DIR, readManifest } from "../../harness/app.ts";
import { SEEDED_TRANSCRIPTS, createSandbox, type Sandbox } from "../../harness/sandbox.ts";
import { ROSTER_AGENTS_METHOD, ROSTER_LAUNCH_SPEC_METHOD, isRosterAgentsAnswer, type LaunchSpec } from "../../src/shared/roster.ts";
import { SESSIONS_LIST_METHOD, isSessionsAnswer, type Session } from "../../src/shared/sessions.ts";
import { STAND_IN_AGENT, appClient, launchPomade, platformClient, requireBuiltPomade } from "./pomade.ts";

const manifest = readManifest();
const AGENT = "claude-libra";
const STARTER = "crew-stand-in";
const PROMPT = "Build the export button";
/** Screenshots for review land here. */
const ARTIFACTS = new URL("../artifacts", import.meta.url).pathname;

/** The app that starts agents: a page, and a command it calls Pomade as. */
async function starterApp(sandbox: Sandbox): Promise<string> {
  const folder = join(sandbox.root, STARTER);
  await mkdir(join(folder, "cli"), { recursive: true });
  await writeFile(
    join(folder, "manifest.json"),
    JSON.stringify({ id: STARTER, name: "Crew stand-in", version: "0.0.1", hostApi: 0, capabilities: ["tabs.open", "agentTabs.read"], commands: [{ name: STARTER, entry: "cli/main.mjs", title: "Starts agents" }] }),
  );
  await writeFile(join(folder, "index.html"), "<!doctype html><title>Crew stand-in</title>");
  await writeFile(join(folder, "cli", "main.mjs"), "");
  return folder;
}

/** The session `PROMPT` started. */
async function startedSession(host: HostClient): Promise<Session | undefined> {
  const answer = await host.apps.call(manifest.id, SESSIONS_LIST_METHOD, {});
  return isSessionsAnswer(answer) ? answer.sessions.find((s) => s.summary.firstMessage?.text === PROMPT) : undefined;
}

/** Every session the first run found has its record. */
const adopted = (answer: unknown): boolean => isSessionsAnswer(answer) && !answer.indexing && answer.sessions.length === Object.keys(SEEDED_TRANSCRIPTS).length && answer.sessions.every((s) => s.record !== null);

test.describe("starting an agent on a chosen model in Pomade", () => {
  let sandbox: Sandbox;
  let app: ElectronApplication | null = null;
  let page: Page;
  let platform: HostClient | null = null;
  let starter: HostClient | null = null;

  test.beforeAll(async () => {
    requireBuiltPomade();
    sandbox = await createSandbox(manifest.id);
    // A script each: Pomade tells the agent that runs in a tab by its command.
    const scripts = { [AGENT]: join(sandbox.workspace, "fake-claude.sh"), codex: join(sandbox.workspace, "fake-codex.sh") };
    for (const script of Object.values(scripts)) await writeFile(script, STAND_IN_AGENT(join(sandbox.workspace, "Agents", AGENT)), { mode: 0o755 });
    await mkdir(join(sandbox.workspace, ".pomade"), { recursive: true });
    await writeFile(join(sandbox.workspace, ".pomade", "agents.json"), JSON.stringify({ commands: scripts, hidden: [] }));
    ({ app, page } = await launchPomade(sandbox, [BUILD_DIR, await starterApp(sandbox)]));
    await expect(page.getByTestId("app-shell")).toBeVisible();
    platform = await platformClient(sandbox);
    starter = await appClient(sandbox, STARTER);
  });

  test.afterAll(async () => {
    starter?.close();
    platform?.close();
    await app?.close();
    await sandbox.cleanup();
  });

  test("the agent gets the model and the effort and its session is listed on them; without them it gets nothing more", async () => {
    const pomade = platform ?? (await platformClient(sandbox));
    const crew = starter ?? (await appClient(sandbox, STARTER));
    await expect
      .poll(async () => {
        const answer = await pomade.apps.call(manifest.id, ROSTER_AGENTS_METHOD, {}).catch(() => null);
        return isRosterAgentsAnswer(answer) ? answer.agents.map((a) => a.id) : [];
      }, { timeout: 20_000 })
      .toContain(AGENT);
    // The first run is over: a session started from here on is a new one.
    await expect.poll(async () => adopted(await pomade.apps.call(manifest.id, SESSIONS_LIST_METHOD, {})), { timeout: 20_000 }).toBe(true);
    const argsOf = async (agent: string, model: string, effort: string): Promise<string> => ((await pomade.apps.call(manifest.id, ROSTER_LAUNCH_SPEC_METHOD, { agent, mode: "normal", model, effort })) as LaunchSpec).args.join(" ");

    // Claude Code, on a named model and effort: what the launch spec says is what the agent got.
    const { tabId } = await crew.agentTabs.launch({ agentId: AGENT, model: "claude-opus-5-5", effort: "high" });
    await expect(page.getByTestId(`tab-title-${tabId}`)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("AGENT_ARGS[--model claude-opus-5-5 --effort high]", { exact: true })).toBeVisible({ timeout: 10_000 });
    expect(await argsOf(AGENT, "claude-opus-5-5", "high")).toBe("--model claude-opus-5-5 --effort high");

    // Its session, in the Agents app: the backend's answer and the row.
    await expect(page.getByText("AGENT_READY")).toBeVisible();
    await page.keyboard.type(PROMPT);
    await page.keyboard.press("Enter");
    const session = (): Promise<Session | undefined> => startedSession(pomade);
    await expect.poll(async () => (await session())?.summary, { timeout: 20_000 }).toMatchObject({ agent: AGENT, model: "claude-opus-5-5", effort: "high" });
    await expect.poll(async () => (await session())?.tab?.tabId, { timeout: 10_000 }).toBe(tabId);
    const id = (await session())?.id ?? "";
    await page.getByTestId(`strip-app-${manifest.id}-agents`).click();
    await page.frameLocator(`[data-testid="panel-frame-app-${manifest.id}-agents"]`).getByTestId("open-sessions").click();
    const tab = page.frameLocator(`[data-testid="app-frame-${manifest.id}"]`);
    const row = tab.locator(`[data-testid="session-row"][data-session-id="${id}"]`);
    // Beside the panel the table has no room for the Model column: the session's details have it.
    await row.click();
    await expect(tab.getByTestId("detail-panel")).toHaveAttribute("data-session-id", id);
    await expect(tab.getByTestId("fact-model")).toHaveText(/^claude-opus-5-5.*high/);
    await mkdir(ARTIFACTS, { recursive: true });
    await page.screenshot({ path: join(ARTIFACTS, "started-on-model.png") });

    // Codex takes the effort as a config value.
    await crew.agentTabs.launch({ agentId: "codex", model: "gpt-5.5", effort: "low" });
    await expect(page.getByText("AGENT_ARGS[--model gpt-5.5 -c model_reasoning_effort=low]", { exact: true })).toBeVisible({ timeout: 10_000 });
    expect(await argsOf("codex", "gpt-5.5", "low")).toBe("--model gpt-5.5 -c model_reasoning_effort=low");

    // Neither named: the agent starts as from the "+" menu.
    await crew.agentTabs.launch({ agentId: AGENT });
    await expect(page.getByText("AGENT_ARGS[]", { exact: true })).toBeVisible({ timeout: 10_000 });
  });
});
