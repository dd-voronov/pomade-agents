// What a session spent counts on the day it was spent (T-057): a session taken up again after three
// weeks adds only this week's turns to the Roster's "This week", on the card, the row and in the
// header, and keeps its own total; `sessions.usageByDay` gives each day its share. Claude Code and
// Codex. `COST_SHOTS=<folder>` also writes screenshots.

import { mkdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import type { FakePomade } from "../harness/fake-pomade.ts";
import { codexSession } from "../harness/fake-codex.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { SESSIONS_LIST_METHOD, isSessionsAnswer } from "../src/shared/sessions.ts";
import { SESSIONS_USAGE_BY_DAY_METHOD, type UsageByDayAnswer } from "../src/shared/usage-by-day.ts";
import { SESSIONS_AGENT_COUNTS_METHOD, isAgentCountsAnswer, type AgentCounts } from "../src/shared/work-sessions.ts";
import { rosterWindows } from "../src/ui/roster/agent-counts-model.ts";
import { expect, test } from "./fixtures.ts";
import { ROSTER_PROJECTS, seedRoster } from "./roster-fixtures.ts";
import { answer, prompt } from "./transcripts.ts";

const SHOTS = process.env.COST_SHOTS;
if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true });

const CLAUDE_ID = "0c057000-0000-4000-8000-000000000001";
const CODEX_ID = "019a7c3e-5b2d-7f10-8c4e-00000000c0de";
const THREE_WEEKS = 21 * 24 * 60 * 60_000;

let now = new Date();
const earlier = (): Date => new Date(now.getTime() - THREE_WEEKS);

/** A Codex rollout's cumulative count: `out` output tokens in all so far. */
const counted = (at: string, out: number): string =>
  `${JSON.stringify({ timestamp: at, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: out } } } })}\n`;

/** One session of `claude-coder` and one of Codex: $3 three weeks ago, $1 now. */
async function seedLongSessions(sandbox: Sandbox): Promise<void> {
  now = new Date();
  await seedRoster(sandbox, { sessions: false });
  const [then, today] = [earlier().toISOString(), now.toISOString()];
  const cwd = join(sandbox.workspaceReal, "Projects/Pomade");
  const store = join(sandbox.workspaceReal, "Agents", "claude-coder", "projects", "-e2e");
  await mkdir(store, { recursive: true });
  // Opus 5.6: $20 per million output tokens; the 10 input tokens of a turn are $0.00004.
  const turn = (at: string, output: number): string => answer({ model: "claude-opus-5-6", input: 10, output, at, cwd });
  await writeFile(join(store, `${CLAUDE_ID}.jsonl`), prompt("Start the import", then, cwd) + turn(then, 150_000) + prompt("Finish it", today, cwd) + turn(today, 50_000));
  // gpt-6.2-sol: $10 per million output tokens.
  const context = `${JSON.stringify({ timestamp: then, type: "turn_context", payload: { model: "gpt-6.2-sol", effort: "low" } })}\n`;
  await codexSession(sandbox, then, context + counted(then, 300_000) + counted(today, 400_000));
}

/** The summary ~$ of the seeded sessions, once they are read. */
async function totals(pomade: FakePomade): Promise<(number | null | undefined)[]> {
  const listed = await pomade.fake.callApi(SESSIONS_LIST_METHOD).catch(() => null);
  if (!isSessionsAnswer(listed)) return [];
  return [CLAUDE_ID, CODEX_ID].map((id) => listed.sessions.find((s) => s.id === id)?.summary.costUsd);
}

/** This week per agent, as the Roster asks for it. */
async function weekOf(pomade: FakePomade): Promise<Record<string, AgentCounts["week"]>> {
  const counts = await pomade.fake.callApi(SESSIONS_AGENT_COUNTS_METHOD, rosterWindows(now));
  if (!isAgentCountsAnswer(counts)) throw new Error("malformed sessions.agentCounts answer");
  return Object.fromEntries(counts.agents.map((a) => [a.agent, a.week]));
}

async function shoot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, `T-057-${name}.png`) });
}

test.describe("cost by day", () => {
  test.use({ seed: { into: seedLongSessions }, pomadeSeed: { projects: ROSTER_PROJECTS, activeProject: "agents" } });

  test("a session taken up again after three weeks adds only this week's turns to This week, and keeps its total", async ({ page, openShell, pomade, backend }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    const shell = await openShell(page);
    await shell.panel.getByTestId("open-roster").click();
    const tab = shell.tabFrame("agents");
    const week = tab.getByTestId("agent-week-claude-coder");
    await expect(week, backend.output()).toHaveText("1 session · ~$1.00");
    // The header sums every agent's, Codex's $1 too; the fixture's own sessions are older than this week.
    await expect(tab.getByTestId("roster-week")).toHaveText("This week: 2 sessions · ~$2.00");
    await shoot(page, "roster-cards");
    await tab.getByTestId("roster-view-list").click();
    await expect(week).toHaveText("1 session~$1.00");
    await shoot(page, "roster-list");

    const [claude, codex] = await totals(pomade);
    expect(claude).toBeCloseTo(4, 3);
    expect(codex).toBeCloseTo(4, 9);
  });

  test("counts and days hold for Claude Code and for a Codex rollout", async ({ pomade, backend }) => {
    await expect.poll(async () => (await totals(pomade)).map((cost) => cost?.toFixed(2)), { message: backend.output(), timeout: 10_000 }).toEqual(["4.00", "4.00"]);
    const weeks = await weekOf(pomade);
    expect(weeks["claude-coder"]).toEqual({ sessions: 1, costUsd: expect.closeTo(1, 3) as unknown as number });
    expect(weeks.codex).toEqual({ sessions: 1, costUsd: expect.closeTo(1, 9) as unknown as number });

    const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
    const dateOf = (at: Date): string => [at.getFullYear(), at.getMonth() + 1, at.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    const { sessions } = (await pomade.fake.callApi(SESSIONS_USAGE_BY_DAY_METHOD, { ids: [CLAUDE_ID, CODEX_ID], timeZone })) as unknown as UsageByDayAnswer;
    expect(sessions.map((s) => [s.id, s.total.costUsd?.toFixed(2), s.undated, s.days.map((d) => [d.date, d.costUsd?.toFixed(2), d.tokens.output])])).toEqual([
      [CLAUDE_ID, "4.00", null, [[dateOf(earlier()), "3.00", 150_000], [dateOf(now), "1.00", 50_000]]],
      [CODEX_ID, "4.00", null, [[dateOf(earlier()), "3.00", 300_000], [dateOf(now), "1.00", 100_000]]],
    ]);
  });
});
