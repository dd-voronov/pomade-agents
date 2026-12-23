// The Roster's card and list row of an agent provider's agent (ARCHITECTURE §3.3, T-062): over the built
// backend, with the kit's test provider reporting. Its numbers are this week's, split by role, whatever
// its sessions spent before; the agent that ran them holds the same sessions, and the header counts
// each once; a click opens Sessions filtered to it; Settings opens the page its provider named, and is not there without one; without sessions it shows zeros; two providers show
// two; and it shows only in a launch of Pomade its provider reported in. `PROVIDER_SHOTS=<folder>` also
// writes screenshots of both views at several widths.

import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { FrameLocator, Page } from "@playwright/test";
import { createTestProvider } from "pomade-kit/fake-host";

import { BUILT_BACKEND } from "../harness/app.ts";
import { spawnBackend } from "../harness/backend-process.ts";
import { startFakePomade, type FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { PROVIDER_AGENTS_METHOD } from "../src/shared/providers.ts";
import { ROSTER_LIST_METHOD } from "../src/shared/roster.ts";
import { SESSIONS_SET_STATUS_METHOD } from "../src/shared/sessions.ts";
import { rosterWindows } from "../src/ui/roster/agent-counts-model.ts";
import { expect, openWindow, tabButton, test } from "./fixtures.ts";
import { ROSTER_PROJECTS, agentSession, seedRoster } from "./roster-fixtures.ts";
import { answer, claudeSession, prompt } from "./transcripts.ts";

const SHOTS = process.env.PROVIDER_SHOTS;
if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true });

/** The tab beside the 44 px strip and the 240 px side panel of the fake Pomade's window. */
const CHROME = 284;
const DAY = 24 * 60 * 60_000;

const MATE = "0c062000-0000-4000-8000-000000000001";
const CREW = "0c062000-0000-4000-8000-000000000002";
const LOOKOUT = "0c062000-0000-4000-8000-000000000003";
const PROVIDER = createTestProvider({ projectId: "pomade", sessionIds: { firstMate: MATE, crewmate: CREW, lookout: LOOKOUT } });
/** The story's three members, each with a transcript of its own. */
const REPORTED = PROVIDER.reports.started.map(({ own: _own, ...session }) => session);

/** The local days of the week the seeded sessions spent on: its Monday, and today. */
let daysActive = 0;

/** Three sessions of `claude` the provider reports: the first mate's spent $3 three weeks ago and, this
 *  week, $1 on Monday and $1 now; the crewmate's $6 now; the lookout's ran on a model without a price.
 *  Beside them one session of `claude-coder` nobody reports. */
async function seedSessions(sandbox: Sandbox): Promise<void> {
  await seedRoster(sandbox, { sessions: false });
  const now = Date.now();
  const monday = Math.min(now - 60_000, Date.parse(rosterWindows(new Date(now)).weekFrom) + 30 * 60_000);
  daysActive = new Set([monday, now].map((at) => new Date(at).toDateString())).size;
  const cwd = join(sandbox.workspaceReal, "Projects/Pomade");
  // Opus 5.6: $20 per million output tokens; the 10 input tokens of a turn are $0.00004.
  const turn = (ago: number, output: number, model = "claude-opus-5-6"): string => {
    const at = new Date(now - ago).toISOString();
    return prompt("Go on", at, cwd) + answer({ model, input: 10, output, at, cwd });
  };
  await claudeSession(sandbox, MATE, turn(21 * DAY, 150_000) + turn(now - monday, 50_000) + turn(3000, 50_000));
  await claudeSession(sandbox, CREW, turn(2000, 300_000));
  await claudeSession(sandbox, LOOKOUT, turn(1000, 1000, "mystery-1"));
  await agentSession(sandbox, "claude-coder", "pomade", 1000, "Not the provider's");
}

/** The backend serves its calls: until then a provider's report has no one to take it. */
const serving = (pomade: FakePomade): Promise<void> => expect.poll(() => pomade.fake.callApi(PROVIDER_AGENTS_METHOD).then(() => true, () => false)).toBe(true);

async function rosterOf(page: Page, pomade: FakePomade): Promise<FrameLocator> {
  const shell = await openWindow(page, pomade);
  await shell.panel.getByTestId("open-roster").click();
  return shell.tabFrame("agents");
}

async function shoot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, `T-062-${name}.png`) });
}

/** The ids of the main list's cards or rows, providers' among them, in order. */
const order = (tab: FrameLocator, view: "cards" | "list"): Promise<string[]> =>
  tab
    .getByTestId(`roster-${view}-shown`)
    .locator('[data-testid^="agent-card-"], [data-testid^="provider-card-"]')
    .evaluateAll((els) => els.map((el) => (el.getAttribute("data-testid") ?? "").replace("-card-", ":")));

/** What scrolls sideways or leaves a provider's card or row. Runs in the page. */
function layoutProblems(): string[] {
  const out: string[] = [];
  for (const el of [document.documentElement, document.querySelector<HTMLElement>('[data-testid="roster-body"]')]) {
    if (el !== null && el.scrollWidth > el.clientWidth) out.push(`${el.tagName} scrolls sideways`);
  }
  for (const card of document.querySelectorAll<HTMLElement>('[data-testid^="provider-card-"]')) {
    const box = card.getBoundingClientRect();
    for (const el of card.querySelectorAll<HTMLElement>('[data-testid^="provider-sessions-"], [data-testid^="provider-settings-"], [data-testid="split-key"], [data-testid="split-part"], img')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom)) out.push(`${el.dataset.testid ?? el.tagName} leaves its card`);
    }
  }
  return out;
}

test.describe("with sessions", () => {
  test.use({ seed: { into: seedSessions }, pomadeSeed: { projects: ROSTER_PROJECTS, activeProject: "agents" } });

  test("the card and the row show this week's cost, days and split by role; claude's numbers hold the same sessions and the header counts each once", async ({ page, pomade, backend }) => {
    await page.setViewportSize({ width: 1600 + CHROME, height: 960 });
    await serving(pomade);
    await PROVIDER.reportAgent(pomade.fake);
    expect(await PROVIDER.reportSessions(pomade.fake, REPORTED)).toEqual([]);
    const tab = await rosterOf(page, pomade);
    const card = tab.getByTestId("provider-card-harbor");
    await expect(card, backend.output()).toBeVisible();

    await expect(tab.getByTestId("provider-name-harbor")).toHaveText("Harbor");
    await expect(tab.getByTestId("provider-role-harbor")).toHaveText("Works on tasks in small crews");
    await expect(tab.getByTestId("provider-week-harbor")).toHaveText("3 sessions · ~$8.00");
    await expect(tab.getByTestId("provider-days-harbor")).toHaveText(`${daysActive} this week`);
    await expect(tab.getByTestId("provider-last-harbor")).toHaveText(/^(now|1m)$/);
    await expect(tab.getByTestId("provider-runs-on-harbor")).toHaveText("Runs on the Claude agent, with its settings");
    await expect(tab.getByTestId("provider-also-harbor")).toHaveText("Its sessions also count under Claude.");
    await expect(card.getByTestId("split-key")).toHaveText(["First mates~$2.00", "Crewmates~$6.00", "Lookouts1 session"]);
    // The bar: the crewmates' part three times the first mates', and none for what has no known cost.
    const parts = await card.getByTestId("split-part").evaluateAll((els) => els.map((el) => ({ role: el.getAttribute("data-role"), tint: el.getAttribute("data-tint"), width: el.getBoundingClientRect().width })));
    expect(parts.map((p) => [p.role, p.tint])).toEqual([["first-mate", "purple"], ["crewmate", "accent"]]);
    expect((parts[1]?.width ?? 0) / (parts[0]?.width ?? 1)).toBeCloseTo(3, 1);

    // The same three sessions are claude's, once; claude-coder's own is the fourth of the header.
    await expect(tab.getByTestId("agent-week-claude")).toHaveText("3 sessions · ~$8.00");
    await expect(tab.getByTestId("roster-week")).toHaveAttribute("data-sessions", "4");
    await expect(tab.getByTestId("roster-week")).toHaveText(/^This week: 4 sessions · ~\$8\.0\d$/);
    // Nothing starts or edits it, it names no settings page, and no menu offers it.
    await expect(card.getByRole("button")).toHaveText(["Harbor", "Claude", "Sessions"]);
    expect(JSON.stringify(await pomade.fake.callApi(ROSTER_LIST_METHOD))).not.toContain("arbor");

    // A session that no longer counts leaves the card without a reload.
    await pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [LOOKOUT], status: "done-skip" });
    await expect(tab.getByTestId("provider-week-harbor")).toHaveText("2 sessions · ~$8.00");
    await expect(card.getByTestId("split-key")).toHaveText(["First mates~$2.00", "Crewmates~$6.00"]);
    await pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [LOOKOUT], status: "done" });
    await expect(tab.getByTestId("provider-week-harbor")).toHaveText("3 sessions · ~$8.00");

    await tab.getByTestId("roster-view-list").click();
    await expect(tab.getByTestId("provider-split-harbor")).toHaveText("First mates ~$2.00 · Crewmates ~$6.00 · Lookouts 1 session");
    await expect(tab.getByTestId("provider-week-harbor")).toHaveText("3 sessions~$8.00");
    await expect(tab.getByTestId("provider-days-harbor")).toHaveText(`${daysActive} day${daysActive === 1 ? "" : "s"} active`);
    await expect(tab.getByTestId("provider-runs-on-harbor")).toHaveText("runs on Claude");

    for (const view of ["cards", "list"] as const) {
      await tab.getByTestId(`roster-view-${view}`).click();
      for (const width of [1600, 1094, 700, 560, 400, 356]) {
        await page.setViewportSize({ width: width + CHROME, height: 960 });
        await expect.poll(() => tab.locator("body").evaluate(layoutProblems), { message: `${view}, tab ${width} px wide` }).toEqual([]);
        await shoot(page, `${view}-${width}`);
      }
    }
  });

  test("a click on the card, the row or a button opens the Workspace's Sessions filtered to the provider; the agent's name opens the agent", async ({ page, pomade, backend }) => {
    await page.setViewportSize({ width: 1600 + CHROME, height: 960 });
    await serving(pomade);
    await PROVIDER.reportAgent(pomade.fake);
    await PROVIDER.reportSessions(pomade.fake, REPORTED);
    const tab = await rosterOf(page, pomade);
    const opened = (): unknown[] => pomade.fake.openedTabs.filter((t) => t.kind === "app" && t.route.startsWith("sessions")).map((t) => (t.kind === "app" ? [t.projectId, t.route] : null));
    const target = ["__workspace__", "sessions?startedBy=harbor"];
    let clicks = 0;
    for (const view of ["cards", "list"] as const) {
      await tab.getByTestId(`roster-view-${view}`).click();
      await expect(tab.getByTestId("provider-week-harbor"), backend.output()).toContainText("3 sessions");
      for (const part of ["provider-week-harbor", "provider-name-harbor", "provider-sessions-harbor"]) {
        await tab.getByTestId(part).click();
        clicks += 1;
        await expect.poll(opened, { message: `${view}: ${part}` }).toEqual(Array.from({ length: clicks }, () => target));
        await tabButton(page, pomade, "agents").click();
      }
    }
    await tab.getByTestId("provider-agent-harbor-claude").click();
    await expect(tab.getByTestId("agent-name")).toHaveText("Claude");
    expect(opened()).toHaveLength(clicks);
  });
});

test.describe("a provider with a settings page", () => {
  const settings = { tab: { route: "settings" } };
  test.use({ seed: { into: seedSessions }, pomadeSeed: { projects: ROSTER_PROJECTS, activeProject: "agents", apps: { harbor: {} } } });

  test("has a Settings button on the card and the row that opens it, says only which agent it runs on, and says so when the page did not open", async ({ page, pomade, backend }) => {
    await page.setViewportSize({ width: 1600 + CHROME, height: 960 });
    await PROVIDER.reportAgent(pomade.fake);
    await PROVIDER.reportSessions(pomade.fake, REPORTED);
    const tab = await rosterOf(page, pomade);
    const button = tab.getByTestId("provider-settings-harbor");
    await expect(tab.getByTestId("provider-runs-on-harbor"), backend.output()).toHaveText("Runs on the Claude agent, with its settings");
    await expect(button).toHaveCount(0);

    await PROVIDER.reportAgent(pomade.fake, { ...PROVIDER.agent, settings });
    await expect(button).toHaveText("Settings");
    await expect(tab.getByTestId("provider-runs-on-harbor")).toHaveText("Runs on the Claude agent");
    await expect(tab.getByTestId("provider-runs-on-harbor")).toHaveAttribute("title", "Runs on the Claude agent");

    const opened = { app: "harbor", page: { tab: { route: "settings", projectId: "agents" } } };
    for (const [i, view] of (["cards", "list"] as const).entries()) {
      await tab.getByTestId(`roster-view-${view}`).click();
      await expect(button).toHaveAttribute("title", "Open Harbor’s settings");
      for (const width of [1600, 1094, 700, 560, 400, 356]) {
        await page.setViewportSize({ width: width + CHROME, height: 960 });
        await expect.poll(() => tab.locator("body").evaluate(layoutProblems), { message: `${view}, tab ${width} px wide` }).toEqual([]);
        await shoot(page, `settings-${view}-${width}`);
      }
      await page.setViewportSize({ width: 1600 + CHROME, height: 960 });
      await button.click();
      await expect.poll(() => pomade.fake.openedPages).toEqual(Array.from({ length: i + 1 }, () => opened));
    }
    // The click is the button's own: Sessions did not open.
    expect(pomade.fake.openedTabs.filter((t) => t.kind === "app" && t.route.startsWith("sessions"))).toEqual([]);
    await expect(tab.getByTestId("toast")).toHaveCount(0);

    // A page the provider's app does not have.
    await PROVIDER.reportAgent(pomade.fake, { ...PROVIDER.agent, settings: { screen: { screen: "gone" } } });
    await expect(async () => {
      await button.click();
      await expect(tab.getByTestId("toast-text")).toHaveText("Harbor’s settings were not opened.", { timeout: 500 });
    }).toPass();
    await expect(tab.getByTestId("toast")).toHaveAttribute("title", /gone/);
  });
});

test.describe("without sessions", () => {
  test.use({ seed: { into: (sandbox) => seedRoster(sandbox, { sessions: false }) }, pomadeSeed: { projects: ROSTER_PROJECTS, activeProject: "agents" } });

  test("two providers show after the built-ins with zeros, what they report as text and their icons as images", async ({ page, pomade, backend }) => {
    await page.setViewportSize({ width: 1600 + CHROME, height: 960 });
    const tab = await rosterOf(page, pomade);
    await expect(tab.getByTestId("roster-cards-shown"), backend.output()).toBeVisible();
    const agents = Number(await tab.getByTestId("roster-count").getAttribute("data-count"));
    await expect(tab.locator('[data-testid^="provider-card-"]')).toHaveCount(0);

    // They show as soon as they report.
    const other = createTestProvider({ appId: "quay" });
    const name = "<b>Quay</b> & sons";
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" onload="parent.hacked = 1"><script>window.hacked = 1</script><rect width="16" height="16" fill="currentColor"/></svg>';
    await serving(pomade);
    await PROVIDER.reportAgent(pomade.fake);
    await other.reportAgent(pomade.fake, { id: "quay-hands", name, role: "Loads <i>and</i> unloads. ".repeat(7).trim(), icon: svg });
    await expect.poll(() => order(tab, "cards")).toEqual(["agent:claude", "provider:harbor", "provider:quay", ...["claude-broken", "claude-coder", "claude-libra", "claude-personal", "claude-pm"].map((id) => `agent:${id}`), expect.stringMatching(/^agent:claude-translation/), "agent:claude-writer"]);
    await expect(tab.getByTestId("roster-count")).toHaveAttribute("data-count", String(agents + 2));

    await expect(tab.getByTestId("provider-name-quay")).toHaveText(name);
    await expect(tab.getByTestId("provider-week-harbor")).toHaveText("0 sessions");
    await expect(tab.getByTestId("provider-days-harbor")).toHaveText("0 this week");
    await expect(tab.getByTestId("provider-last-harbor")).toHaveText("never");
    await expect(tab.getByTestId("provider-runs-on-harbor")).toHaveText("Pomade app");
    await expect(tab.getByTestId("provider-also-harbor")).toHaveText("");
    await expect(tab.getByTestId("provider-split-harbor")).toHaveCount(0);
    const quay = tab.getByTestId("provider-card-quay");
    expect(await quay.getByTestId("provider-icon").evaluate((el) => (el instanceof HTMLImageElement ? [el.src.startsWith("data:image/svg+xml,"), el.naturalWidth > 0] : null))).toEqual([true, true]);
    expect(await quay.evaluate((el) => [el.querySelectorAll("b, i, script").length, "hacked" in window])).toEqual([0, false]);
    await expect.poll(() => tab.locator("body").evaluate(layoutProblems)).toEqual([]);
    await shoot(page, "cards-two-empty");

    await tab.getByTestId("roster-view-list").click();
    await expect.poll(async () => (await order(tab, "list")).slice(0, 3)).toEqual(["agent:claude", "provider:harbor", "provider:quay"]);
    await expect(tab.getByTestId("provider-split-harbor")).toHaveText("Works on tasks in small crews");
    await expect(tab.getByTestId("provider-week-harbor")).toHaveText("—");
    await shoot(page, "list-two-empty");
  });
});

test("the card is absent in a launch of Pomade the provider has not reported in, its sessions still the agent's, and comes with its report", async ({ page, sandbox, manifest }) => {
  await seedSessions(sandbox);
  const launch = (startId: string): Promise<FakePomade> =>
    startFakePomade({ manifest, socketPath: sandbox.socketPath, appKey: sandbox.appKey, host: { projects: ROSTER_PROJECTS, activeProject: "agents", workspaceRoot: sandbox.workspace, startId } });
  const first = await launch("launch-1");
  let backend = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade: first });
  try {
    await expect.poll(() => first.backendCount(), { message: backend.output() }).toBe(1);
    await serving(first);
    await PROVIDER.reportAgent(first.fake);
    await PROVIDER.reportSessions(first.fake, REPORTED);
    await expect((await rosterOf(page, first)).getByTestId("provider-week-harbor")).toHaveText("3 sessions · ~$8.00");
  } finally {
    await backend.stop();
    await first.close();
  }

  const second = await launch("launch-2");
  backend = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade: second });
  try {
    await expect.poll(() => second.backendCount(), { message: backend.output() }).toBe(1);
    const tab = await rosterOf(page, second);
    await expect(tab.getByTestId("agent-week-claude")).toHaveText("3 sessions · ~$8.00");
    await expect(tab.getByTestId("provider-card-harbor")).toHaveCount(0);
    await PROVIDER.reportAgent(second.fake);
    await expect(tab.getByTestId("provider-week-harbor")).toHaveText("3 sessions · ~$8.00");
  } finally {
    await backend.stop();
    await second.close();
  }
});
