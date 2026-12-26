// The accounts' limits (ARCHITECTURE §3.9, T-051): read from the sandbox's stand-in `claude`
// (`harness/fake-claude.ts`; Codex's: `codex-limits.spec.ts`), shown in the Roster's header, on its cards and in Live now — good, signed
// out, failing, slow and malformed answers; accounts and the agents on them; what a call is given and
// what it leaves behind; the header at every width. `LIMITS_SHOTS=<folder>` also writes screenshots.

import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { FrameLocator, Page } from "@playwright/test";
import type { JsonValue } from "pomade-kit/protocol";

import { BUILT_BACKEND } from "../harness/app.ts";
import { spawnBackend, type BackendProcess } from "../harness/backend-process.ts";
import { BUILT_IN, claudeLimits, fakeClaude, inMs, usageOutput, type FakeClaude } from "../harness/fake-claude.ts";
import { fakeCodex } from "../harness/fake-codex.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { LIMITS_CHANGED_EVENT, LIMITS_LIST_METHOD, LIMITS_REFRESH_METHOD, isLimitsAnswer, type LimitsAnswer } from "../src/shared/limits.ts";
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
const HOME = "home@example.com";
/** The roster's Claude agents that are asked: all but the orphan. */
const FOLDERS = ["claude-broken", "claude-coder", "claude-libra", "claude-personal", "claude-pm", "claude-translation-quality-evaluation-harness-agent"];
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

async function shoot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, `T-051-${name}.png`) });
}

/** The answer once it is `wanted`. */
async function limitsWhen(pomade: FakePomade, wanted: (answer: LimitsAnswer) => boolean, backend?: BackendProcess): Promise<LimitsAnswer> {
  let last: unknown = null;
  await expect
    .poll(
      async () => {
        last = await pomade.fake.callApi(LIMITS_LIST_METHOD).catch((err: unknown) => String(err));
        return isLimitsAnswer(last) && wanted(last);
      },
      { message: `limits.list\n${backend?.output() ?? ""}`, timeout: 15_000 },
    )
    .toBe(true);
  return last as LimitsAnswer;
}
const settled = (answer: LimitsAnswer): boolean => !answer.reading && answer.checkedAt !== null;

async function readAgain(pomade: FakePomade): Promise<LimitsAnswer> {
  await limitsWhen(pomade, settled);
  const asked = await pomade.fake.callApi(LIMITS_REFRESH_METHOD);
  expect(asked).toMatchObject({ reading: true });
  return limitsWhen(pomade, settled);
}

async function sessionIds(pomade: FakePomade): Promise<string[]> {
  const listed = await pomade.fake.callApi(SESSIONS_LIST_METHOD, {});
  if (!isSessionsAnswer(listed)) throw new Error("malformed sessions.list");
  return listed.sessions.map((s) => s.id).sort();
}

/** What the Roster's header shows of what it may drop, and how far it runs over its own padding. */
interface HeaderParts {
  week: boolean;
  count: boolean;
  accounts: number;
  more: string;
  over: number;
}
async function headerParts(tab: FrameLocator): Promise<HeaderParts> {
  const more = tab.getByTestId("limits-more").filter({ visible: true });
  return {
    week: await tab.getByTestId("roster-week").isVisible(),
    count: await tab.getByTestId("roster-count").isVisible(),
    accounts: await tab.getByTestId("limits-block").filter({ visible: true }).count(),
    more: (await more.allTextContents()).join(""),
    over: await tab.locator("header").evaluate((head) => Math.max(...[...head.children].filter((el) => el.getClientRects().length > 0).map((el) => el.getBoundingClientRect().right)) - head.getBoundingClientRect().right + 16),
  };
}
/** Each part goes only once the one before it has, and none comes back in a narrower tab. */
const inOrder = (parts: HeaderParts, wider: HeaderParts): boolean =>
  (!parts.week || parts.count) &&
  (!parts.count || parts.accounts === 4) &&
  parts.accounts >= 1 &&
  parts.more === (parts.accounts === 4 ? "" : `+${4 - parts.accounts}`) &&
  (wider.week || !parts.week) &&
  (wider.count || !parts.count) &&
  parts.accounts <= wider.accounts;

async function openRoster(page: Page, openShell: (page: Page) => Promise<Shell>, width = 856): Promise<{ tab: FrameLocator; panel: FrameLocator }> {
  await page.setViewportSize({ width: width + CHROME, height: 830 });
  const { panel, tabFrame } = await openShell(page);
  await panel.getByTestId("open-roster").click();
  return { tab: tabFrame("agents"), panel };
}

/** The roster of `roster-fixtures.ts`, every agent signed out but those `signIn` signs in. */
const seed = (signIn: (claude: FakeClaude) => Promise<void>) => ({
  async into(sandbox: Sandbox) {
    await seedRoster(sandbox);
    const claude = await fakeClaude(sandbox);
    for (const agent of [BUILT_IN, ...FOLDERS]) await claude.signedOut(agent);
    await (await fakeCodex(sandbox)).signedOut(BUILT_IN);
    await signIn(claude);
  },
});

test.use({ pomadeSeed: { projects: ROSTER_PROJECTS, activeProject: "agents" } });

test.describe("one account, on two agents", () => {
  test.use({
    seed: seed(async (claude) => {
      await claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(15, 2, 0));
      await claude.signedIn("claude-libra", { email: ME }, claudeLimits(15, 2, 0));
    }),
  });

  test("is one row and one read; signed-out agents say so; the header, its popover and Live now show the same shares", async ({ page, openShell, pomade, sandbox, backend }) => {
    const answer = await limitsWhen(pomade, settled, backend);
    expect(answer.accounts, backend.output()).toHaveLength(1);
    expect(answer.accounts[0]).toMatchObject({ provider: "claude", name: "Claude", email: ME, plan: "max", agents: ["claude", "claude-libra"], state: "ok" });
    expect(answer.accounts[0]?.windows.map((w) => [w.id, w.usedPercent, w.seconds, w.scope])).toEqual([
      ["session", 15, 5 * 3600, null],
      ["weekly_all", 2, 7 * 24 * 3600, null],
      ["weekly_scoped:fable", 0, 7 * 24 * 3600, { kind: "model", name: "Fable" }],
    ]);
    expect(answer.agents.filter((a) => a.state === "signed-out").map((a) => a.agent)).toEqual([...FOLDERS.filter((id) => id !== "claude-libra"), "codex"]);
    const calls = await (await fakeClaude(sandbox)).calls();
    expect(calls.filter((line) => line.startsWith("start usage"))).toHaveLength(1);

    const { tab, panel } = await openRoster(page, openShell);
    await expect(tab.getByTestId("limits-block")).toHaveText(["Claude98% left · 7 d"]);
    await expect(tab.getByTestId("limits-brief")).toHaveAttribute("title", /^Week: 2% used, 98% left\. Resets \w{3} \d+ \w{3}, \d\d:\d\d \(in 6 d 21 h\)\.$/);
    await expect(tab.getByTestId("agent-card-claude-coder")).toBeVisible();
    // With one account a card has none to tell apart.
    await expect(tab.getByTestId("agent-account-claude")).toHaveCount(0);
    await shoot(page, "now");

    await tab.getByTestId("limits-button").click();
    const popover = tab.getByTestId("limits-popover");
    await expect(popover.getByTestId("limits-account")).toHaveCount(1);
    await expect(popover.getByTestId("limits-account")).toContainText("ClaudeClaude Max");
    await expect(popover.getByTestId("limits-agents")).toHaveText("claude, claude-libra");
    await expect(popover.getByTestId("limit-window")).toHaveText([/^5 hours15% used/, /^Week2% usedresets \w{3} \d+ \w{3}, \d\d:\d\d$/, /^Fable, week0% used/]);
    await expect(popover.getByTestId("limits-signed-out")).toContainText("Not signed in: claude-broken, claude-coder, claude-personal, claude-pm");
    await expect(popover.getByTestId("limits-age")).toHaveText(/^Read (just now|1 min ago)$/);
    await shoot(page, "now-open");
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);
    await tab.getByTestId("limits-button").click();
    await tab.getByRole("heading", { name: "Roster" }).click();
    await expect(popover).toHaveCount(0);

    // Live now: the section above the Background line; the account starts folded.
    const footer = panel.getByTestId("limits-footer");
    await expect(footer.getByTestId("limits-brief")).toHaveText("98% left · 7 d");
    await expect(footer.getByTestId("limit-window")).toHaveCount(0);
    await footer.getByTestId("limits-account-toggle").click();
    await expect(footer.getByTestId("limits-plan")).toHaveText("Claude Max");
    await expect(footer.getByTestId("limits-brief")).toHaveCount(0);
    await expect(footer.getByTestId("limit-window")).toHaveText([/^5 h15% used2 h 1\d min$/, /^Week2% used6 d 21 h$/, /^Fable0% used6 d 21 h$/]);
    const status = await panel.getByTestId("backend-status").boundingBox();
    const box = await footer.boundingBox();
    expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBe(Math.round(status?.y ?? -1));
    await expect(panel.getByTestId("backend-status")).toContainText("Background: running");

    // The section folds as a whole, and stays so when the frame reloads.
    await footer.getByTestId("limits-toggle").click();
    await expect(footer.getByTestId("limits-account")).toHaveCount(0);
    await expect(footer.getByTestId("limits-refresh")).toBeVisible();
    await shoot(page, "folded");
    await page.reload();
    await expect(footer.getByTestId("limits-toggle")).toHaveAttribute("aria-expanded", "false");
    await footer.getByTestId("limits-toggle").click();
    await expect(footer.getByTestId("limits-account-toggle")).toHaveAttribute("aria-expanded", "false");
  });

  test("Not signed in stands instead of Needs login, whose setup notice stays, on the card, the row and the agent's page", async ({ page, openShell, pomade, backend }) => {
    await limitsWhen(pomade, settled, backend);
    const { tab } = await openRoster(page, openShell);
    for (const view of ["cards", "list"]) {
      await tab.getByTestId(`roster-view-${view}`).click();
      // `claude-broken` never ran a session, but its profile is unusable; the long one never ran either.
      const fresh = tab.getByTestId(`agent-card-${FOLDERS[5] ?? ""}`);
      await expect(fresh.getByTestId(`chip-not-signed-in-${FOLDERS[5] ?? ""}`)).toHaveText("Not signed in");
      await expect(fresh.getByTestId(`agent-needs-login-${FOLDERS[5] ?? ""}`)).toBeVisible();
      await expect(tab.getByTestId("chip-not-signed-in-claude-coder")).toBeVisible();
      await expect(tab.getByTestId("chip-not-signed-in-claude-libra")).toHaveCount(0);
      await expect(tab.locator('[data-testid^="chip-needs-login-"]')).toHaveCount(0);
    }
    await tab.getByTestId(`agent-name-${FOLDERS[5] ?? ""}`).click();
    await expect(tab.getByTestId("agent-chip-not-signed-in")).toBeVisible();
    await expect(tab.getByTestId("agent-chip-needs-login")).toHaveCount(0);
    await expect(tab.getByTestId("agent-needs-login")).toBeVisible();
  });

  test("a read leaves no session behind and no e-mail in the log or on disk; the frames hear limits.changed", async ({ pomade, sandbox, backend }) => {
    const heard: JsonValue[] = [];
    const answer = await limitsWhen(pomade, settled, backend);
    pomade.fake.subscribeAs("pomade-git", LIMITS_CHANGED_EVENT, heard);
    const before = await sessionIds(pomade);
    const next = await readAgain(pomade);
    expect(next.revision).toBeGreaterThan(answer.revision);
    await expect.poll(() => heard.at(-1)).toEqual({ epoch: next.epoch, revision: next.revision });
    expect(JSON.stringify(heard)).not.toContain("@");

    expect(await sessionIds(pomade)).toEqual(before);
    expect(Object.keys(await sandbox.snapshot(sandbox.home)).filter((path) => path.includes("neutral"))).toEqual([]);
    expect(backend.output()).not.toContain(ME);
    expect(backend.output()).not.toContain("org-of");
    for (const folder of [sandbox.userData, join(sandbox.workspace, "Apps")]) {
      for (const path of Object.keys(await sandbox.snapshot(folder))) {
        // The backend copies transcripts meanwhile: a temporary file it has put in place since is not there.
        const text = await readFile(join(folder, path), "utf8").catch((err: unknown) => {
          if ((err as NodeJS.ErrnoException).code === "ENOENT") return "";
          throw err;
        });
        expect(text, path).not.toContain(ME);
      }
    }
  });
});

test("a call runs the usage command in a neutral folder, with the agent's config folder and none of the backend's own Claude or Pomade variables", async ({ pomade, sandbox, manifest }) => {
  const claude = await fakeClaude(sandbox);
  await claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(15, 2));
  await claude.signedIn("claude-libra", { email: WORK }, claudeLimits(8, 12));
  const backend = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade, env: { CLAUDE_CONFIG_DIR: "/elsewhere/claude-other", CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "x" } });
  try {
    const answer = await limitsWhen(pomade, settled);
    expect(answer.accounts.map((a) => a.agents)).toEqual([["claude"], ["claude-libra"]]);
    const started = (await claude.calls()).filter((line) => line.startsWith("start"));
    const neutral = `${sandbox.userData}/app-state/${manifest.id}/neutral`;
    for (const line of started) expect(line).toContain(`[] ${neutral} `);
    expect(started.map((line) => line.split(" ").slice(1, 3).join(" ")).sort()).toEqual([`auth ${BUILT_IN}`, "auth claude-libra", `usage ${BUILT_IN}`, "usage claude-libra"]);
    expect(started.filter((line) => line.startsWith("start usage")).map((line) => line.slice(line.indexOf(neutral) + neutral.length + 1))).toEqual(
      Array.from({ length: 2 }, () => '-p /usage --output-format stream-json --verbose --no-session-persistence --strict-mcp-config --settings {"disableAllHooks":true}'),
    );
  } finally {
    await backend.stop();
  }
});

test.describe("several accounts", () => {
  test.use({
    seed: seed(async (claude) => {
      const thursday = { used: 77, resets: inMs(2 * DAY + 22 * HOUR) };
      await claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(38, thursday, { ...thursday, used: 40 }));
      await claude.signedIn("claude-libra", { email: ME }, claudeLimits(38, thursday, { ...thursday, used: 40 }));
      await claude.signedIn("claude-coder", { email: WORK, plan: "team" }, claudeLimits(8, 12, 0));
      await claude.signedIn("claude-pm", { email: CLIENT, plan: "pro" }, claudeLimits(86, { used: 35, resets: inMs(3 * DAY + 21 * HOUR) }, 10));
      await claude.signedIn("claude-personal", { email: HOME }, claudeLimits(4, { used: 15, resets: inMs(2 * DAY + 21 * HOUR) }));
    }),
  });

  test("each shows separately under its e-mail, a card names its agent's, and a short limit nearly gone stands for its account", async ({ page, openShell, pomade, backend }) => {
    await limitsWhen(pomade, settled, backend);
    const { tab, panel } = await openRoster(page, openShell);
    await expect(tab.getByTestId("limits-brief")).toHaveText(["23% left · 3 d", "88% left · 7 d", "85% left · 3 d", "14% left · 2 h"]);
    await expect(tab.getByTestId("agent-account-claude")).toHaveText(`${ME}23% left · 3 d`);
    await expect(tab.getByTestId("agent-account-claude-coder")).toHaveText(`${WORK}88% left · 7 d`);
    await expect(tab.getByTestId("agent-account-claude-broken")).toHaveText("—");
    await expect(tab.getByTestId("agent-account-codex")).toHaveText("—");
    await panel.getByTestId("limits-account-toggle").first().click();
    await expect(panel.getByTestId("limit-window")).toHaveCount(3);
    await shoot(page, "four-unfold");
    await tab.getByTestId("limits-button").click();
    await expect(tab.getByTestId("limits-popover").getByTestId("limits-account")).toHaveCount(4);
    // 86 % in a little over half of the 5 hours: gone before the reset.
    await expect(tab.getByTestId("limit-window").filter({ hasText: "86%" }).getByTestId("limit-note")).toHaveText(/^runs out /);
    await shoot(page, "four-open");
  });

  test("the header keeps inside the tab at every width: This week goes first, then the count, then accounts from the end", async ({ page, openShell, pomade, backend }) => {
    await limitsWhen(pomade, settled, backend);
    const { tab } = await openRoster(page, openShell, 1616);
    await expect(tab.getByTestId("limits-brief")).toHaveCount(4);
    let last = await headerParts(tab);
    expect(last).toMatchObject({ week: true, count: true, accounts: 4 });
    for (const width of [1616, 1316, 1216, 1000, 856, 700, 566, 480, 416, 356, 316]) {
      await page.setViewportSize({ width: width + CHROME, height: 830 });
      await expect.poll(async () => (await headerParts(tab)).over, { message: `${width}px` }).toBeLessThanOrEqual(0.5);
      const parts = await headerParts(tab);
      expect(inOrder(parts, last), `${width}px: ${JSON.stringify(parts)}`).toBe(true);
      last = parts;
      await shoot(page, `four-w${width}`);
      await tab.getByTestId("limits-button").click();
      const pop = await tab.getByTestId("limits-popover").evaluate((el) => ({ left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right, window: window.innerWidth, wide: el.scrollWidth - el.clientWidth }));
      expect(pop.left, `${width}px`).toBeGreaterThanOrEqual(15.5);
      expect(pop.right, `${width}px`).toBeLessThanOrEqual(pop.window);
      expect(pop.wide, `${width}px`).toBe(0);
      await shoot(page, `four-open-w${width}`);
      await page.keyboard.press("Escape");
    }
    expect(last).toMatchObject({ week: false, count: false, accounts: 1 });
  });
});

test.describe("limits running low", () => {
  test.use({
    seed: seed(async (claude) => {
      await claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(93, { used: 78, resets: inMs(3 * DAY) }, 100));
      await claude.signedIn("claude-coder", { email: WORK }, claudeLimits(100, 46, 31));
    }),
  });

  test("the 5 hours stand for the account, a used-up limit says when it is back, and the week says when it runs out", async ({ page, openShell, pomade, backend }) => {
    await limitsWhen(pomade, settled, backend);
    const { tab } = await openRoster(page, openShell);
    await expect(tab.getByTestId("limits-brief")).toHaveText(["7% left · 2 h", "0% left · 2 h"]);
    await expect(tab.getByTestId("limits-brief").first()).toHaveAttribute("data-tone", "bad");
    await tab.getByTestId("limits-button").click();
    const rows = tab.getByTestId("limits-account");
    await expect(rows.nth(0).getByTestId("limit-note")).toHaveText([/^runs out /, /^runs out \w{3} \d+ \w{3}$/, /^back \w{3} /]);
    await expect(rows.nth(1).getByTestId("limit-note").first()).toHaveText(/^back /);
    await shoot(page, "low-open");
  });
});

test.describe("answers that are no answer", () => {
  test.use({
    seed: seed(async (claude) => {
      await claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(15, 2, 0));
    }),
  });

  test("a failing or malformed read keeps the last numbers with their age; past 30 minutes they are unknown, never zero", async ({ page, openShell, pomade, sandbox, backend }) => {
    const claude = await fakeClaude(sandbox);
    const good = await limitsWhen(pomade, settled, backend);
    const readAt = good.accounts[0]?.readAt;
    for (const [what, print] of [
      ["fails", () => claude.prints(BUILT_IN, "usage", `Error for ${ME}\n`, 1)],
      ["no percent", () => claude.prints(BUILT_IN, "usage", usageOutput({ limits: [{ kind: "session", group: "session", resets_at: inMs(HOUR), scope: null }] }))],
      ["not JSON", () => claude.prints(BUILT_IN, "usage", '{"type":"assistant","usage_report":{"rate_limits":\n')],
      ["a cost summary", () => claude.prints(BUILT_IN, "usage", usageOutput())],
    ] as const) {
      await print();
      const answer = await readAgain(pomade);
      expect(answer.accounts, what).toEqual([{ ...good.accounts[0], state: "unreadable", readAt }]);
    }
    expect(backend.output()).toContain("limits: could not read the account of claude: ");
    expect(backend.output()).not.toContain(ME);

    await page.clock.install();
    const { tab, panel } = await openRoster(page, openShell);
    await expect(tab.getByTestId("limits-brief")).toHaveText("98% left · 7 d");
    await tab.getByTestId("limits-button").click();
    await expect(tab.getByTestId("limits-agents")).toHaveText(/^Could not read since \d\d:\d\d$/);

    await page.clock.fastForward("31:00");
    await expect(tab.getByTestId("limits-brief")).toHaveText("unknown");
    await expect(tab.getByTestId("limit-note")).toHaveText(["unknown now", "unknown now", "unknown now"]);
    await expect(tab.getByTestId("limit-window").first()).toHaveAttribute("data-tone", "off");
    await shoot(page, "stale-popover");
    await panel.getByTestId("limits-account-toggle").click();
    // With its day when the 31 minutes ran past midnight.
    await expect(panel.getByTestId("limits-plan")).toHaveText(/^last read (\w{3} \d+ \w{3}, )?\d\d:\d\d$/);
    await expect(panel.getByTestId("limit-window").first()).toHaveText("5 h15% usedunknown");
    await shoot(page, "stale-open");
  });

  test("a slow read holds nothing up: other calls and the screens answer meanwhile, and Refresh joins the round", async ({ page, openShell, pomade, sandbox, backend }) => {
    const claude = await fakeClaude(sandbox);
    await limitsWhen(pomade, settled, backend);
    await claude.slow(BUILT_IN, "usage", 4);
    await claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(20, 3, 0));
    const { tab, panel } = await openRoster(page, openShell);
    await panel.getByTestId("limits-refresh").click();
    await expect(panel.getByTestId("limits-age")).toHaveText("Reading…");
    await expect(tab.getByTestId("limits-brief")).toHaveText("98% left · 7 d");
    const at = Date.now();
    expect(await pomade.fake.callApi(LIMITS_REFRESH_METHOD)).toMatchObject({ reading: true });
    await pomade.fake.callApi(SESSIONS_LIST_METHOD, {});
    expect(Date.now() - at).toBeLessThan(2000);
    await expect(tab.getByTestId("limits-brief")).toHaveText("97% left · 7 d", { timeout: 15_000 });
    await limitsWhen(pomade, settled, backend);
    const usage = (await claude.calls()).filter((line) => line.includes(` usage ${BUILT_IN} `));
    // One read at a time: each start is followed by its own end.
    expect(usage.map((line) => line.split(" ")[0])).toEqual(["start", "end", "start", "end"]);
  });

  test("the backend stops at once with a read under way", async ({ pomade, sandbox, backend }) => {
    const claude = await fakeClaude(sandbox);
    await limitsWhen(pomade, settled, backend);
    await claude.slow(BUILT_IN, "usage", 30);
    await pomade.fake.callApi(LIMITS_REFRESH_METHOD);
    await expect.poll(async () => (await claude.calls()).filter((line) => line.startsWith("start usage")).length).toBe(2);
    expect(await backend.stop()).toEqual({ code: 0, signal: null, killed: false });
  });

  test("an agent that cannot be asked keeps its account; one never asked is neither signed out nor on none", async ({ page, openShell, pomade, sandbox, backend }) => {
    const claude = await fakeClaude(sandbox);
    await limitsWhen(pomade, settled, backend);
    await claude.prints(BUILT_IN, "auth", "no idea\n", 1);
    await claude.signedIn("claude-coder", { email: "", orgId: "", plan: null }, []);
    await claude.prints("claude-coder", "auth", JSON.stringify({ loggedIn: true, authMethod: "api_key" }));
    const answer = await readAgain(pomade);
    expect(answer.agents[0]).toMatchObject({ agent: "claude", state: "account" });
    expect(answer.agents.find((a) => a.agent === "claude-coder")).toEqual({ agent: "claude-coder", state: "no-subscription", account: null });
    const { tab } = await openRoster(page, openShell);
    await tab.getByTestId("limits-button").click();
    await expect(tab.getByTestId("limits-no-subscription")).toHaveText("No subscription: claude-coder");
  });
});

test.describe("nobody signed in", () => {
  test.use({ seed: seed(() => Promise.resolve()) });

  test("the header, the popover and Live now say so", async ({ page, openShell, pomade, backend }) => {
    await limitsWhen(pomade, settled, backend);
    const { tab, panel } = await openRoster(page, openShell);
    await expect(tab.getByTestId("limits-block")).toHaveText("Limitsnot signed in");
    await tab.getByTestId("limits-button").click();
    await expect(tab.getByTestId("limits-none")).toHaveText("No agent is signed in to a subscription. Start one and run /login; its limits show here.");
    await expect(panel.getByTestId("limits-none")).toHaveText("No agent is signed in.");
    await shoot(page, "none-open");
  });
});

test("agents that cannot be asked at all are not called signed out", async ({ page, openShell, pomade, backend }) => {
  const answer = await limitsWhen(pomade, settled, backend);
  expect(answer.accounts).toEqual([]);
  expect(answer.agents.every((a) => a.state === "unknown")).toBe(true);
  expect(backend.output()).toContain("limits: could not ask claude who it is signed in as");
  const { panel } = await openShell(page);
  await expect(panel.getByTestId("limits-none")).toHaveText("The limits could not be read.");
});
