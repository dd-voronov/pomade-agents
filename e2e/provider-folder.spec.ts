// An agent provider's own folder (`ProviderAgent.folder`, ARCHITECTURE §2.10), over the built backend: the
// folder its sessions sign in to is no agent — in no list, so in no "+" menu, and nothing an orphan can be
// re-linked to — and what ran in it is the provider's, once: on its card, in the header and in Sessions. An
// agent the user can start is not taken. `PROVIDER_SHOTS=<folder>` also writes screenshots.

import { mkdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Page } from "@playwright/test";
import { createTestProvider } from "pomade-kit/fake-host";
import { checkRosterList, type ProviderAgent, type ProviderSession } from "pomade-kit/protocol";

import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { ROSTER_LIST_METHOD, ROSTER_UNCLAIMED_FOLDERS_METHOD, isUnclaimedFoldersAnswer } from "../src/shared/roster.ts";
import { allProjectsFrame, apiServed, expect, test } from "./fixtures.ts";
import { answer, projectFolder, prompt } from "./transcripts.ts";

const SHOTS = process.env.PROVIDER_SHOTS;
if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true });
const shoot = async (page: Page, name: string): Promise<void> => {
  if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, `T-066-${name}.png`) });
};

const FOLDER = "Harbor-agent";
const CREW = "0c066000-0000-4000-8000-000000000001";
const HELPER = "0c066000-0000-4000-8000-000000000002";
const PROVIDER = createTestProvider({ projectId: "alpha", sessionIds: { crewmate: CREW } });
const OWNING: ProviderAgent = { ...PROVIDER.agent, folder: FOLDER };
const [, crewmate] = PROVIDER.reports.started as [ProviderSession, ProviderSession];

/** The provider's folder as it stands before the provider ever reported: its instructions, and two sessions of now. */
async function seedFolder(sandbox: Sandbox): Promise<void> {
  const folder = join(sandbox.workspaceReal, "Agents", FOLDER);
  await mkdir(join(folder, "projects", "-e2e"), { recursive: true });
  await writeFile(join(folder, "CLAUDE.md"), "# Harbor\n\n## Role\n\nHow the crew works.\n");
  const cwd = projectFolder(sandbox, "alpha");
  // Opus 5.6: $20 per million output tokens.
  for (const [id, output] of [[CREW, 200_000], [HELPER, 50_000]] as const) {
    const at = new Date().toISOString();
    await writeFile(join(folder, "projects", "-e2e", `${id}.jsonl`), prompt("Read the brief, then start.", at, cwd) + answer({ model: "claude-opus-5-6", input: 10, output, at, cwd }));
  }
}

async function offered(pomade: FakePomade): Promise<string[]> {
  const checked = checkRosterList(await pomade.fake.callApi(ROSTER_LIST_METHOD));
  return checked.ok ? checked.agents.map((agent) => agent.id) : [];
}

async function unclaimed(pomade: FakePomade): Promise<string[]> {
  const got = await pomade.fake.callApi(ROSTER_UNCLAIMED_FOLDERS_METHOD, {}, { from: "pomade-agents" });
  return isUnclaimedFoldersAnswer(got) ? got.folders.map((folder) => folder.name) : ["malformed"];
}

test.use({ seed: { into: seedFolder }, viewport: { width: 1600, height: 900 } });

test("a claimed folder is no agent to start, and its sessions count once, under the provider", async ({ page, openShell, pomade, backend }) => {
  await apiServed(pomade, backend.output);
  await expect.poll(() => offered(pomade), { message: backend.output() }).toEqual(["claude", "codex", "claude-libra", FOLDER]);
  expect(await unclaimed(pomade)).toContain(FOLDER);

  await PROVIDER.reportAgent(pomade.fake, OWNING);
  expect(await offered(pomade)).toEqual(["claude", "codex", "claude-libra"]);
  expect(await unclaimed(pomade)).not.toContain(FOLDER);
  expect(await PROVIDER.reportSessions(pomade.fake, [crewmate])).toEqual([]);

  const shell = await openShell(page);
  await shell.panel.getByTestId("open-roster").click();
  const tab = shell.tabFrame("alpha");
  await expect(tab.getByTestId("provider-week-harbor"), backend.output()).toHaveText("2 sessions · ~$5.00");
  await expect(tab.getByTestId("provider-runs-on-harbor")).toHaveText("Pomade app");
  await expect(tab.getByTestId("provider-also-harbor")).toHaveText("");
  await expect(tab.getByTestId("provider-not-counted-harbor")).toHaveText("Small background calls aren’t counted.");
  await expect(tab.getByTestId("roster-week")).toHaveText("This week: 2 sessions · ~$5.00");
  await expect(tab.getByTestId(`agent-card-${FOLDER}`)).toHaveCount(0);
  await expect(tab.getByTestId("agent-week-claude")).toHaveText("0 sessions");
  await shoot(page, "card");

  // Its sessions, the one it has not told of too.
  await tab.getByTestId("provider-sessions-harbor").click();
  await expect((await allProjectsFrame(page, pomade, "alpha")).getByTestId("session-row")).toHaveCount(2);
  await shoot(page, "sessions");
});

test("an agent the user can start is not taken: the report is refused in plain words and the agent stays", async ({ pomade, sandbox, backend }) => {
  await apiServed(pomade, backend.output);
  await expect.poll(() => offered(pomade)).toContain("claude-libra");
  await expect(PROVIDER.reportAgent(pomade.fake, { ...OWNING, folder: "claude-libra" })).rejects.toMatchObject({
    code: "invalid-params",
    message: '"folder" cannot be taken: Agents/claude-libra is an agent the user set up: "claude-libra" starts it',
  });
  expect(await offered(pomade)).toContain("claude-libra");
  expect(await readFile(join(sandbox.workspace, "Apps", "pomade-agents", "agents", "claude-libra", "agent.yaml"), "utf8")).toContain("configDir: Agents/claude-libra");
  // Without the folder the same report is taken.
  await PROVIDER.reportAgent(pomade.fake);
});
