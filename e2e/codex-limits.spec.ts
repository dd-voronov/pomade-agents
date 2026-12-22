// Codex's limits beside Claude's (ARCHITECTURE §3.9, T-052): read from the sandbox's stand-in `codex`
// (`harness/fake-codex.ts`), or from what its sessions recorded when it does not answer; in the Roster's
// header, on the cards and in Live now. One provider failing or hanging leaves the other as it is.
// `LIMITS_SHOTS=<folder>` also writes screenshots.

import { mkdirSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { FrameLocator, Page } from "@playwright/test";

import type { BackendProcess } from "../harness/backend-process.ts";
import { BUILT_IN, claudeLimits, fakeClaude, inMs, type FakeClaude } from "../harness/fake-claude.ts";
import { codexLimit, codexLimits, codexSession, fakeCodex, month, MONTH_MINUTES, rateLimitsRecord, type FakeCodex } from "../harness/fake-codex.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { LIMITS_LIST_METHOD, LIMITS_REFRESH_METHOD, isLimitsAnswer, type LimitAccount, type LimitsAnswer } from "../src/shared/limits.ts";
import { SESSIONS_LIST_METHOD, isSessionsAnswer } from "../src/shared/sessions.ts";
import { expect, test, type Shell } from "./fixtures.ts";
import { ROSTER_PROJECTS, seedRoster } from "./roster-fixtures.ts";

const SHOTS = process.env.LIMITS_SHOTS;
if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true });

/** The tab beside the 44 px strip and the 240 px side panel of the fake Pomade's window. */
const CHROME = 284;
const ME = "me@example.com";
const WORK = "me@work.example";
const CLIENT = "me@client.example";
const FOLDERS = ["claude-broken", "claude-coder", "claude-libra", "claude-personal", "claude-pm", "claude-translation-quality-evaluation-harness-agent"];
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

async function shoot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, `T-052-${name}.png`) });
}

/** The answer once it is `wanted`. */
async function limitsWhen(pomade: FakePomade, wanted: (answer: LimitsAnswer) => boolean, backend: BackendProcess): Promise<LimitsAnswer> {
  let last: unknown = null;
  await expect
    .poll(
      async () => {
        last = await pomade.fake.callApi(LIMITS_LIST_METHOD).catch((err: unknown) => String(err));
        return isLimitsAnswer(last) && wanted(last);
      },
      { message: `limits.list\n${backend.output()}`, timeout: 15_000 },
    )
    .toBe(true);
  return last as LimitsAnswer;
}
const settled = (answer: LimitsAnswer): boolean => !answer.reading && answer.checkedAt !== null;
const codexOf = (answer: LimitsAnswer): LimitAccount | undefined => answer.accounts.find((a) => a.provider === "codex");

async function readAgain(pomade: FakePomade, backend: BackendProcess): Promise<LimitsAnswer> {
  await limitsWhen(pomade, settled, backend);
  await pomade.fake.callApi(LIMITS_REFRESH_METHOD);
  return limitsWhen(pomade, settled, backend);
}

async function sessionIds(pomade: FakePomade): Promise<string[]> {
  const listed = await pomade.fake.callApi(SESSIONS_LIST_METHOD, {});
  if (!isSessionsAnswer(listed)) throw new Error("malformed sessions.list");
  return listed.sessions.map((s) => s.id).sort();
}

const alive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

async function openRoster(page: Page, openShell: (page: Page) => Promise<Shell>): Promise<{ tab: FrameLocator; panel: FrameLocator }> {
  await page.setViewportSize({ width: 856 + CHROME, height: 830 });
  const { panel, tabFrame } = await openShell(page);
  await panel.getByTestId("open-roster").click();
  return { tab: tabFrame("agents"), panel };
}

/** The roster of `roster-fixtures.ts`, every agent signed out but those `signIn` signs in. */
const seed = (signIn: (claude: FakeClaude, codex: FakeCodex, sandbox: Sandbox) => Promise<void>) => ({
  async into(sandbox: Sandbox) {
    await seedRoster(sandbox);
    const claude = await fakeClaude(sandbox);
    const codex = await fakeCodex(sandbox);
    for (const agent of [BUILT_IN, ...FOLDERS]) await claude.signedOut(agent);
    await codex.signedOut(BUILT_IN);
    await signIn(claude, codex, sandbox);
  },
});

test.use({ pomadeSeed: { projects: ROSTER_PROJECTS, activeProject: "agents" } });

test.describe("Claude and Codex on one e-mail", () => {
  test.use({
    seed: seed(async (claude, codex) => {
      await claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(15, 2, 0));
      await codex.signedIn(BUILT_IN, ME, codexLimits(codexLimit(month(7))));
    }),
  });

  test("stand side by side under their own names with no Codex session running; nothing is left behind or logged", async ({ page, openShell, pomade, backend }) => {
    const answer = await limitsWhen(pomade, settled, backend);
    expect(answer.accounts.map((a) => [a.provider, a.name, a.agents, a.state]), backend.output()).toEqual([
      ["claude", "Claude", ["claude"], "ok"],
      ["codex", "Codex", ["codex"], "ok"],
    ]);
    expect(codexOf(answer)).toMatchObject({ email: ME, plan: "go", windows: [{ id: "primary", seconds: MONTH_MINUTES * 60, scope: null, usedPercent: 7 }] });

    const { tab, panel } = await openRoster(page, openShell);
    await expect(tab.getByTestId("limits-block")).toHaveText(["Claude98% left · 7 d", "Codex93% left · 16 d"]);
    await expect(tab.getByTestId("agent-card-claude-coder")).toBeVisible();
    await expect(tab.locator('[data-testid^="agent-account-"]')).toHaveCount(0);
    await panel.getByTestId("limits-account-toggle").nth(1).click();
    await expect(panel.getByTestId("limits-plan")).toHaveText("ChatGPT Go");
    await expect(panel.getByTestId("limit-window")).toHaveText([/^30 d7% used1[56] d( \d+ h)?$/]);
    await tab.getByTestId("limits-button").click();
    const row = tab.getByTestId("limits-popover").getByTestId("limits-account").nth(1);
    await expect(row).toContainText("CodexChatGPT Go");
    await expect(row.getByTestId("limits-agents")).toHaveText("codex");
    await expect(row.getByTestId("limit-window")).toHaveText([/^30 days7% usedresets \w{3} \d+ \w{3}, \d\d:\d\d$/]);
    await shoot(page, "both-open");

    const before = await sessionIds(pomade);
    await readAgain(pomade, backend);
    expect(await sessionIds(pomade)).toEqual(before);
    for (const secret of [ME, "Example-Mac", "acct-example"]) expect(backend.output()).not.toContain(secret);
  });

  test("one that hangs or fails leaves the other's numbers coming", async ({ pomade, sandbox, backend }) => {
    const [claude, codex] = [await fakeClaude(sandbox), await fakeCodex(sandbox)];
    await limitsWhen(pomade, settled, backend);
    await codex.slow(BUILT_IN, "account", 30);
    await claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(20, 3, 0));
    await pomade.fake.callApi(LIMITS_REFRESH_METHOD);
    const meanwhile = await limitsWhen(pomade, (a) => a.accounts[0]?.windows[0]?.usedPercent === 20, backend);
    expect(meanwhile.reading).toBe(true);
    expect(codexOf(meanwhile)).toMatchObject({ state: "ok", windows: [{ usedPercent: 7 }] });
    // The backend stops at once with the server still under way.
    expect(await backend.stop()).toEqual({ code: 0, signal: null, killed: false });
    const [start] = (await codex.calls()).filter((line) => line.startsWith("start")).slice(-1);
    const pid = Number(start?.split(" ")[2]);
    expect(pid).toBeGreaterThan(0);
    await expect.poll(() => alive(pid)).toBe(false);
  });

  test("without the codex command nothing is said of Codex, and Claude is as it was", async ({ page, openShell, pomade, sandbox, backend }) => {
    await limitsWhen(pomade, (a) => settled(a) && a.accounts.length === 2, backend);
    await rm(join(sandbox.home, "bin", "codex"));
    // No `codex` installed on this Mac is on this PATH.
    await writeFile(join(sandbox.home, ".zlogin"), `export PATH="$HOME/bin:/usr/bin:/bin"\n`);
    // The first round finds the program gone, the second looks for it again.
    await readAgain(pomade, backend);
    const answer = await readAgain(pomade, backend);
    expect(answer.problem).toBeNull();
    expect(answer.accounts.map((a) => a.name)).toEqual(["Claude"]);
    expect(answer.agents.some((a) => a.agent === "codex")).toBe(false);
    const { tab } = await openRoster(page, openShell);
    await tab.getByTestId("limits-button").click();
    await expect(tab.getByTestId("limits-popover")).toContainText("claude");
    await expect(tab.getByTestId("limits-popover")).not.toContainText("codex", { ignoreCase: true });
  });
});

test.describe("Codex only", () => {
  test.use({
    seed: seed(async (_claude, codex) => {
      const fresh = { used: 0, minutes: MONTH_MINUTES, resets: inMs(MONTH_MINUTES * 60_000) };
      await codex.signedIn(BUILT_IN, ME, codexLimits(codexLimit(fresh)));
    }),
  });

  test("a window that has not started says so; a second limit stands beside it and never for it", async ({ page, openShell, pomade, sandbox, backend }) => {
    const answer = await limitsWhen(pomade, settled, backend);
    expect(answer.accounts).toMatchObject([{ name: "Codex", windows: [{ usedPercent: 0, resetsAt: null }] }]);
    const { tab, panel } = await openRoster(page, openShell);
    await expect(tab.getByTestId("limits-block")).toHaveText(["Codex100% left"]);
    await panel.getByTestId("limits-account-toggle").click();
    await expect(panel.getByTestId("limit-window")).toHaveText("30 d0% usednot started");
    await tab.getByTestId("limits-button").click();
    await expect(tab.getByTestId("limit-note")).toHaveText("not started");
    await shoot(page, "not-started");

    const codex = await fakeCodex(sandbox);
    await codex.signedIn(BUILT_IN, ME, codexLimits(codexLimit(month(7)), [codexLimit(month(95), null, "codex_spark", "Spark")]));
    await readAgain(pomade, backend);
    await expect(tab.getByTestId("limits-brief")).toHaveText("93% left · 16 d");
    await expect(tab.getByTestId("limit-window")).toHaveText([/^30 days7% used/, /^Spark, 30 days95% used/]);
    await codex.signedIn(BUILT_IN, ME, codexLimits(codexLimit(month(7))));
    await readAgain(pomade, backend);
    await expect(tab.getByTestId("limit-window")).toHaveCount(1);
    await shoot(page, "codex-only");
  });
});

test.describe("four accounts", () => {
  test.use({
    seed: seed(async (claude, codex) => {
      const thursday = { used: 77, resets: inMs(2 * DAY + 22 * HOUR) };
      await claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(38, thursday, { ...thursday, used: 40 }));
      await claude.signedIn("claude-coder", { email: WORK, plan: "team" }, claudeLimits(8, 12, 0));
      await claude.signedIn("claude-pm", { email: CLIENT, plan: "pro" }, claudeLimits(86, { used: 35, resets: inMs(3 * DAY + 21 * HOUR) }, 10));
      await codex.signedIn(BUILT_IN, ME, codexLimits(codexLimit(month(15, 2.9))));
    }),
  });

  test("Codex comes last and keeps its name; its card names its account as the others do", async ({ page, openShell, pomade, backend }) => {
    await limitsWhen(pomade, settled, backend);
    const { tab, panel } = await openRoster(page, openShell);
    await expect(tab.getByTestId("limits-brief").filter({ visible: true }).first()).toHaveText("23% left · 3 d");
    await expect(panel.getByTestId("limits-account-toggle")).toHaveText([`${ME}23% left · 3 d`, `${WORK}88% left · 7 d`, `${CLIENT}14% left · 2 h`, "Codex85% left · 3 d"]);
    await expect(tab.getByTestId("agent-account-claude")).toHaveText(`${ME}23% left · 3 d`);
    await expect(tab.getByTestId("agent-account-codex")).toHaveText("Codex85% left · 3 d");
    await tab.getByTestId("limits-button").click();
    await expect(tab.getByTestId("limits-popover").getByTestId("limits-account")).toHaveCount(4);
    await shoot(page, "four-open");
    await page.keyboard.press("Escape");
    await tab.getByTestId("agent-card-codex").scrollIntoViewIfNeeded();
    await shoot(page, "four-codex-card");
  });
});

test.describe("app-server that does not answer", () => {
  test.use({
    seed: seed(async (claude, codex, sandbox) => {
      await claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(15, 2, 0));
      await codex.refuses(BUILT_IN, "account", `no token for ${ME} on Example-Mac`);
      await codex.refuses(BUILT_IN, "limits", `no token for ${ME} on Example-Mac`);
      const at = inMs(-47 * 60_000);
      await codexSession(sandbox, at, rateLimitsRecord(at, month(7)));
    }),
  });

  test("the last reading of its sessions stands in with its age: unknown past 30 minutes, current when a session has just written one", async ({ page, openShell, pomade, sandbox, backend }) => {
    const answer = await limitsWhen(pomade, settled, backend);
    expect(answer.accounts).toMatchObject([{ name: "Claude", state: "ok" }, { name: "Codex", plan: "go", state: "unreadable", windows: [{ usedPercent: 7 }] }]);
    expect(Date.now() - Date.parse(codexOf(answer)?.readAt ?? "")).toBeGreaterThan(46 * 60_000);
    expect(backend.output()).toContain("limits: could not ask codex who it is signed in as: codex refused account/read");
    for (const secret of [ME, "Example-Mac"]) expect(backend.output()).not.toContain(secret);

    const { tab, panel } = await openRoster(page, openShell);
    await expect(tab.getByTestId("limits-block")).toHaveText(["Claude98% left · 7 d", "Codexunknown"]);
    await panel.getByTestId("limits-account-toggle").nth(1).click();
    await expect(panel.getByTestId("limits-plan")).toHaveText(/^last read /);
    await expect(panel.getByTestId("limit-window")).toHaveText("30 d7% usedunknown");
    await tab.getByTestId("limits-button").click();
    const row = tab.getByTestId("limits-popover").getByTestId("limits-account").nth(1);
    await expect(row.getByTestId("limits-agents")).toHaveText(/^Could not read since (\w{3} \d+ \w{3}, )?\d\d:\d\d$/);
    await expect(row.getByTestId("limit-window")).toHaveText("30 days7% usedunknown now");
    await shoot(page, "recorded-old");

    const at = inMs(-5 * 60_000);
    await codexSession(sandbox, at, rateLimitsRecord(at, month(11)));
    await expect
      .poll(async () => codexOf(await readAgain(pomade, backend))?.windows[0]?.usedPercent, { message: backend.output() })
      .toBe(11);
    await expect(tab.getByTestId("limits-block").nth(1)).toHaveText("Codex89% left · 16 d");
    await expect(row.getByTestId("limits-agents")).toHaveText(/^Could not read since /);
    await shoot(page, "recorded-new");
  });
});

test.describe("Codex signed out", () => {
  test.use({ seed: seed((claude) => claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(15, 2, 0))) });

  test("is Not signed in on its card and in the popover, and has no account", async ({ page, openShell, pomade, backend }) => {
    const answer = await limitsWhen(pomade, settled, backend);
    expect(codexOf(answer)).toBeUndefined();
    const { tab } = await openRoster(page, openShell);
    await expect(tab.getByTestId("chip-not-signed-in-codex")).toHaveAttribute("title", "This agent has no login; run codex login in a terminal");
    await tab.getByTestId("limits-button").click();
    await expect(tab.getByTestId("limits-signed-out")).toHaveText(/, codex$/);
    await shoot(page, "signed-out");
  });
});
