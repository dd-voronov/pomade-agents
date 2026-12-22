// What sub-agents spend counts to the session that started them (T-058): the detail panel's cost holds
// it and says how much it is, "This week" on the Roster and `sessions.usageByDay` hold it on its days,
// and it moves while a sub-agent writes. Claude Code and Codex. A session without sub-agents shows its
// cost alone. `SUBAGENT_SHOTS=<folder>` also writes screenshots.

import { mkdirSync } from "node:fs";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { FrameLocator, Page } from "@playwright/test";

import type { FakePomade } from "../harness/fake-pomade.ts";
import { codexSession } from "../harness/fake-codex.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { SESSIONS_USAGE_BY_DAY_METHOD, type UsageByDayAnswer } from "../src/shared/usage-by-day.ts";
import { expect, type Shell, test } from "./fixtures.ts";
import { ROSTER_PROJECTS, seedRoster } from "./roster-fixtures.ts";
import { answer, prompt } from "./transcripts.ts";

const SHOTS = process.env.SUBAGENT_SHOTS;
if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true });

/** $1 of its own three weeks ago; its sub-agents spent $2 then and $3 today. */
const WITH = "0c058000-0000-4000-8000-000000000001";
/** $4 of its own three weeks ago, no sub-agents. */
const WITHOUT = "0c058000-0000-4000-8000-000000000002";
/** Its sub-agent ran a model without a price. */
const UNPRICED = "0c058000-0000-4000-8000-000000000003";
const CODEX = "019a7c3e-5b2d-7f10-8c4e-00000000c0de";
const SPAWNED = "019a7c3e-5b2d-7f10-8c4e-00000000c0df";
const THREE_WEEKS = 21 * 24 * 60 * 60_000;

let now = new Date();
const earlier = (): Date => new Date(now.getTime() - THREE_WEEKS);

const storeOf = (sandbox: Sandbox): string => join(sandbox.workspaceReal, "Agents", "claude-coder", "projects", "-e2e");
const subAgentFile = (sandbox: Sandbox, session: string, name: string): string => join(storeOf(sandbox), session, "subagents", `agent-${name}.jsonl`);

/** A turn of `dollars` on Opus 5.6, $20 per million output tokens (its 10 input tokens are $0.00004). */
const turn = (at: string, dollars: number, cwd: string, model = "claude-opus-5-6"): string => answer({ model, input: 10, output: dollars * 50_000, at, cwd });

/** A Codex rollout's cumulative count, in dollars of gpt-6.2-sol's output: $10 per million. */
const counted = (at: string, dollars: number): string =>
  `${JSON.stringify({ timestamp: at, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: dollars * 100_000 } } } })}\n`;
const context = (at: string): string => `${JSON.stringify({ timestamp: at, type: "turn_context", payload: { model: "gpt-6.2-sol", effort: "low" } })}\n`;

async function seed(sandbox: Sandbox): Promise<void> {
  now = new Date();
  await seedRoster(sandbox, { sessions: false });
  const [then, today] = [earlier().toISOString(), now.toISOString()];
  const cwd = join(sandbox.workspaceReal, "Projects/Pomade");
  for (const id of [WITH, UNPRICED]) await mkdir(join(storeOf(sandbox), id, "subagents"), { recursive: true });
  await writeFile(join(storeOf(sandbox), `${WITH}.jsonl`), prompt("Build the quiz import with three helpers", then, cwd) + turn(then, 1, cwd));
  await writeFile(subAgentFile(sandbox, WITH, "a"), turn(then, 2, cwd));
  await writeFile(subAgentFile(sandbox, WITH, "b"), turn(today, 3, cwd));
  await writeFile(join(storeOf(sandbox), `${WITHOUT}.jsonl`), prompt("Fix the import's date format", then, cwd) + turn(then, 4, cwd));
  await writeFile(join(storeOf(sandbox), `${UNPRICED}.jsonl`), prompt("Try the new model on the import", then, cwd) + turn(then, 1, cwd));
  await writeFile(subAgentFile(sandbox, UNPRICED, "c"), turn(then, 2, cwd, "claude-mystery-9"));

  await codexSession(sandbox, then, context(then) + counted(then, 1));
  const folder = join(sandbox.home, ".codex", "sessions", then.slice(0, 4), then.slice(5, 7), then.slice(8, 10));
  const meta = { timestamp: today, type: "session_meta", payload: { id: SPAWNED, cwd: "/work/quizlab", source: { subagent: { thread_spawn: { parent_thread_id: CODEX, depth: 1 } } } } };
  // It repeats its parent's count, then spends $5 of its own.
  await writeFile(join(folder, `rollout-${then.slice(0, 19).replace(/:/g, "-")}-${SPAWNED}.jsonl`), `${JSON.stringify(meta)}\n${context(today)}${counted(today, 1)}${counted(today, 6)}`);
}

const row = (frame: FrameLocator, id: string) => frame.locator(`[data-testid="session-row"][data-session-id="${id}"]`);

async function openSessions(page: Page, openShell: (page: Page) => Promise<Shell>, pomade: FakePomade): Promise<FrameLocator> {
  pomade.fake.setActiveProject(null);
  const shell = await openShell(page);
  await shell.panel.getByTestId("open-sessions").click();
  return shell.tabFrame("__workspace__");
}

async function shoot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, `T-058-${name}.png`) });
}

test.describe("sub-agents' cost", () => {
  test.use({ seed: { into: seed }, pomadeSeed: { projects: ROSTER_PROJECTS, activeProject: "agents" } });

  test("the detail panel's cost holds the sub-agents' and says how much it is; alone without any", async ({ page, openShell, pomade, sandbox, backend }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    const tab = await openSessions(page, openShell, pomade);
    const cost = tab.getByTestId("fact-cost");
    await expect(row(tab, WITH), backend.output()).toBeVisible();
    await row(tab, WITH).click();
    await expect(cost).toHaveText("~$6.00· sub-agents ~$5.00");
    await expect(tab.getByTestId("fact-model")).toHaveText("claude-opus-5-6effort high");
    await shoot(page, "with-wide");

    await row(tab, WITHOUT).click();
    await expect(cost).toHaveText("~$4.00");
    await shoot(page, "without-wide");
    await row(tab, UNPRICED).click();
    await expect(cost).toHaveText("—· sub-agents —");
    await expect(cost.getByTitle("A model its sub-agents ran is not in the price table")).toBeVisible();
    await shoot(page, "unpriced-wide");
    await expect(row(tab, SPAWNED)).toHaveCount(0);

    await page.setViewportSize({ width: 900, height: 900 });
    await shoot(page, "unpriced-narrow");
    await row(tab, WITHOUT).click();
    await expect(cost).toHaveText("~$4.00");
    await shoot(page, "without-narrow");
    await row(tab, WITH).click();
    await shoot(page, "with-narrow");

    // A sub-agent goes on while the app runs.
    await appendFile(subAgentFile(sandbox, WITH, "b"), turn(now.toISOString(), 1.5, sandbox.workspaceReal));
    await expect(cost).toHaveText("~$7.50· sub-agents ~$6.50");
  });

  test("the Roster's This week holds what sub-agents spent this week, though their session was idle", async ({ page, openShell, backend }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    const shell = await openShell(page);
    await shell.panel.getByTestId("open-roster").click();
    const tab = shell.tabFrame("agents");
    await expect(tab.getByTestId("agent-week-claude-coder"), backend.output()).toHaveText("0 sessions · ~$3.00");
    await expect(tab.getByTestId("agent-week-codex")).toHaveText("0 sessions · ~$5.00");
    await expect(tab.getByTestId("roster-week")).toHaveText("This week: 0 sessions · ~$8.00");
    await shoot(page, "roster");
  });

  test("each day holds what was spent on it, for Claude Code and for Codex", async ({ pomade, backend }) => {
    const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
    const dateOf = (at: Date): string => [at.getFullYear(), at.getMonth() + 1, at.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    const read = async () => {
      const reply = await pomade.fake.callApi(SESSIONS_USAGE_BY_DAY_METHOD, { ids: [WITH, CODEX, SPAWNED], timeZone }).catch(() => null);
      return (reply as unknown as UsageByDayAnswer | null)?.sessions.map((s) => [s.id, s.total.costUsd?.toFixed(2), s.days.map((d) => [d.date, d.costUsd?.toFixed(2)])]);
    };
    await expect.poll(read, { message: backend.output(), timeout: 10_000 }).toEqual([
      [WITH, "6.00", [[dateOf(earlier()), "3.00"], [dateOf(now), "3.00"]]],
      [CODEX, "6.00", [[dateOf(earlier()), "1.00"], [dateOf(now), "5.00"]]],
    ]);
  });
});
