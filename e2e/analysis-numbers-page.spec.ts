// The Numbers page (docs/modules/analysis/ui.md): the totals beside the time before, the bars with their tooltip and their table, the projects, the
// expensive sessions, the splits, and every state, over answers given in the backend's place at a time that stands still; then over the built
// backend. Screenshots land in e2e/artifacts/.

import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { FrameLocator, Page } from "@playwright/test";
import { connectSocket } from "pomade-kit/node";
import { WORKSPACE_PROJECT_ID, type JsonValue } from "pomade-kit/protocol";
import { HostError, type HostClient } from "pomade-kit/sdk";

import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { ANALYSIS_CHANGED_EVENT } from "../src/shared/analysis-runs.ts";
import { SESSIONS_NUMBERS_METHOD, type Numbers, type NumbersAnswer, type NumbersParams, type NumbersPeriod, type NumbersWeek, type StandsOut } from "../src/shared/numbers.ts";
import { SESSIONS_GET_METHOD, SESSIONS_LIST_METHOD, SESSIONS_SET_STATUS_METHOD, type Session } from "../src/shared/sessions.ts";
import { testSession, testSummary } from "../src/shared/test-sessions.ts";
import { apiServed, expect, tabFrameElement, test } from "./fixtures.ts";
import { brokenTokens } from "./tokens-shown.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const ARTIFACTS = fileURLToPath(new URL("./artifacts", import.meta.url));
mkdirSync(ARTIFACTS, { recursive: true });

test.use({ timezoneId: "Europe/Madrid", locale: "en-US" });

/** A Friday. */
const NOW = new Date("2026-12-18T14:40:00.000Z");
const HOUR = 3_600_000;
const MIN = 60_000;

const NAMES = { quizlab: "QuizLab", garden: "Garden", atlas: "Atlas", tools: "Neighborhood tool library", bakery: "Corner bakery site", choir: "Choir planner" };
const PROJECTS = Object.entries(NAMES).map(([id, name]) => ({ id, name, root: `Projects/${id}` }));
/** Dollars per week and project, the last week last. */
const COSTS: Record<string, number[]> = {
  quizlab: [39, 64, 48.37, 17.47, 12.85, 22.34, 32.32, 137, 78.98, 26.05, 127, 59.4],
  garden: [15, 19, 25.06, 3.94, 26.47, 12.17, 13.52, 38.78, 15.55, 11.74, 0.68, 11.9],
  atlas: [16, 28, 42.54, 34.73, 34.31, 19.9, 19.74, 10.63, 40.05, 32.9, 21.96, 70],
  tools: [5, 85, 20.39, 38.56, 6.64, 16.99, 43.71, 16.54, 66.75, 18.46, 73.7, 49.75],
  bakery: [0, 3, 1.01, 6.96, 0, 19.78, 12.38, 32.24, 12.31, 25.11, 4.11, 27.2],
  choir: [13, 7, 36.38, 8.56, 34.17, 1.14, 13.48, 58.64, 9.05, 49.43, 100, 88.15],
  [WORKSPACE_PROJECT_ID]: [0, 0.4, 0.28, 0.88, 0.36, 0.24, 0.71, 0.56, 0.04, 1.59, 0.13, 4.6],
};

/** Numbers of `usd` dollars, the rest in proportion. */
const spent = (usd: number, patch: Partial<Numbers> = {}): Numbers => ({
  tokens: { input: 0, output: Math.round(usd * 1000), cacheRead: Math.round(usd * 700_000), cacheWrite: Math.round(usd * 4000) },
  costUsd: usd,
  unpricedTokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  workMs: Math.round(usd * 7.1) * MIN,
  subAgentsMs: 0,
  messages: Math.round(usd * 1.2),
  words: Math.round(usd * 45),
  sessions: Math.ceil(usd / 8),
  uncounted: 0,
  ...patch,
});
const mondayOf = (back: number): string => new Date(Date.UTC(2026, 11, 14 - 7 * back)).toISOString().slice(0, 10);

function weeksOf(costs: Record<string, number[]>, period: NumbersPeriod): NumbersWeek[] {
  const counted: Record<NumbersPeriod, (back: number) => boolean> = { "this-week": (back) => back === 0, "last-week": (back) => back === 1, "30-days": (back) => back < 5, all: () => true };
  const length = Math.max(...Object.values(costs).map((all) => all.length));
  return Array.from({ length }, (_, i): NumbersWeek => {
    const back = length - 1 - i;
    return { monday: mondayOf(back), inPeriod: counted[period](back) ? "whole" : "none", parts: Object.entries(costs).flatMap(([key, all]) => (all[i] === undefined || all[i] === 0 ? [] : [{ key, ...spent(all[i]) }])) };
  });
}

const TOP: [id: string, usd: number, name: string, project: string, at: string, standsOut: StandsOut[]][] = [
  ["voices", 41.2, "Record each voice and play them together", "choir", "2026-12-15T10:00:00Z", [{ what: "compactions", count: 3 }, { what: "sub-agents", share: 0.58, costUsd: 24, count: 7 }]],
  ["repair", 33.93, "Tools that need a repair: what is missing", "tools", "2026-11-24T10:00:00Z", [{ what: "sub-agents", share: 0.59, costUsd: 20, count: 7 }]],
  ["cards", 33.35, "Cards with pictures: on a phone", "quizlab", "2026-11-22T10:00:00Z", [{ what: "messages", count: 59, usual: 11 }, { what: "sub-agents", share: 0.51, costUsd: 17, count: 8 }]],
  ["tiles", 31.4, "Map tiles stay gray offline", "atlas", "2026-12-17T10:00:00Z", [{ what: "tests", ms: 114 * MIN, workMs: 262 * MIN }]],
  ["solo", 28.62, "Who sings the solo: small fixes", "choir", "2026-12-10T10:00:00Z", [{ what: "compactions", count: 3 }, { what: "messages", count: 56, usual: 11 }]],
  ["practice", 28.45, "Practice only what went wrong: agree the plan", "quizlab", "2026-12-09T10:00:00Z", [{ what: "messages", count: 58, usual: 11 }, { what: "tools", ms: 70 * MIN, workMs: 100 * MIN }]],
  ["lending", 27.8, "Lending rules: who may borrow what, for how long, and what happens when it comes back late", "tools", "2026-12-15T12:00:00Z", [{ what: "compactions", count: 4 }, { what: "messages", count: 41, usual: 11 }]],
  ["timer", 27.14, "Show how long a question took: tidy up", "quizlab", "2026-11-19T10:00:00Z", [{ what: "model", model: "claude-fable-5-2", share: 0.71, costUsd: 19 }]],
  ["shuffle", 26.84, "Shuffle the answers: on a phone", "quizlab", "2026-11-21T10:00:00Z", [{ what: "messages", count: 51, usual: 11 }]],
  ["aloud", 26.2, "Read a question aloud: agree the plan", "quizlab", "2026-12-11T10:00:00Z", []],
];
const SESSIONS: Session[] = TOP.map(([id, usd, name, project, at]) =>
  testSession({ id, summary: testSummary({ id, costUsd: usd, lastActiveAt: at }), record: { id, provider: "claude-code", agent: "claude", status: "finished", name }, attribution: { projects: [project], by: "folder", sharedFolder: false } }),
);

/** What the backend answers of the made-up sessions. */
function numbersOf({ period, project }: NumbersParams): NumbersAnswer {
  const costs = project === undefined ? COSTS : { yours: COSTS[project] ?? [], crew: [0, 11, 0, 12, 0, 16, 3, 5, 12, 6, 9, 0], job: [0, 1, 0, 0, 1, 1, 0.5, 0, 0, 0, 0.5, 1] };
  const weeks = weeksOf(costs, period);
  const rows = Object.keys(costs).map((key): [string, number] => [key, weeks.flatMap(({ inPeriod, parts }) => (inPeriod === "none" ? [] : parts.filter((part) => part.key === key))).reduce((sum, { costUsd }) => sum + (costUsd ?? 0), 0)]);
  const all = rows.reduce((sum, [, usd]) => sum + usd, 0);
  const models = { "claude-opus-5-6": 0.6, "claude-sonnet-5-6": 0.26, "gpt-5.5-codex": 0.13, "claude-haiku-5-5": 0.01 };
  const agents = { claude: 0.56, "claude-coder": 0.18, codex: 0.13, "claude-writer": 0.08, "claude-research": 0.05 };
  const before: Record<NumbersPeriod, { from: string; to: string } | null> = {
    "this-week": { from: "2026-12-06T23:00:00.000Z", to: "2026-12-11T14:45:00.000Z" },
    "last-week": { from: "2026-11-29T23:00:00.000Z", to: "2026-12-06T23:00:00.000Z" },
    "30-days": { from: "2026-10-19T22:00:00.000Z", to: "2026-11-18T14:45:00.000Z" },
    all: null,
  };
  const span = before[period];
  return {
    epoch: "spec",
    revision: 1,
    indexing: false,
    period: { from: null, to: "2026-12-18T14:45:00.000Z" },
    total: spent(all),
    before: span === null ? null : { ...span, total: spent(all / 2.42) },
    undated: null,
    split: project === undefined ? "project" : "kind",
    weeks,
    projects: project === undefined ? rows.sort(([, a], [, b]) => b - a).map(([id, usd]) => ({ project: id, ...spent(usd) })) : [],
    expensive: TOP.filter(([, , , of]) => project === undefined || of === project).map(([id, usd, , , , standsOut]) => ({ id, ...spent(usd, { sessions: 1 }), whole: { tokens: spent(usd).tokens, costUsd: usd }, standsOut })),
    leftOut: { sessions: 14, costUsd: 138.2 },
    models: Object.entries(models).map(([model, share]) => ({ model, ...spent(all * share) })),
    agents: Object.entries(agents).map(([agent, share]) => ({ agent, ...spent(all * share) })),
    tools: [
      { name: "Bash", calls: 3803, failed: 12, ms: 39.3 * HOUR },
      { name: "Read", calls: 6041, failed: 0, ms: 2 * HOUR },
      { name: "Edit", calls: 3326, failed: 3, ms: 1.7 * HOUR },
      { name: "Grep", calls: 2224, failed: 0, ms: 1.5 * HOUR },
    ],
    uncounted: { waiting: 0, failed: 0, withoutCopy: 0, behind: 0 },
  };
}

const nothing = (params: NumbersParams): NumbersAnswer => {
  const zero = spent(0);
  const before = numbersOf(params).before;
  return { ...numbersOf(params), total: zero, before: before === null ? null : { ...before, total: zero }, weeks: weeksOf({ quizlab: Array<number>(params.period === "all" ? 1 : 12).fill(0) }, params.period), projects: [], expensive: [], leftOut: { sessions: 0, costUsd: 0 }, models: [], agents: [], tools: [] };
};

interface Stub {
  host: HostClient;
  answer: (params: NumbersParams) => NumbersAnswer | Promise<NumbersAnswer>;
}

const stubbed = test.extend<{ stub: Stub }>({
  pomadeSeed: { projects: PROJECTS, activeProject: "quizlab" },
  stub: async ({ page, pomade }, use) => {
    await page.clock.setFixedTime(NOW);
    const connected = await connectSocket({ env: pomade.env("backend") });
    if (connected.status !== "connected") throw new Error("the spec's backend did not connect");
    const { host } = connected;
    const stub: Stub = { host, answer: numbersOf };
    await host.api.serve({
      [SESSIONS_NUMBERS_METHOD]: async (params) => (await stub.answer(params as NumbersParams)) as JsonValue,
      [SESSIONS_LIST_METHOD]: () => ({ epoch: "spec", revision: 1, full: true, indexing: false, recordsOff: null, sessions: SESSIONS, removed: [] }),
      [SESSIONS_GET_METHOD]: (params) => {
        const session = SESSIONS.find(({ id }) => id === (params as { id: string }).id);
        if (session === undefined) throw new HostError("not-found", "no such session");
        return { session, problem: null } as unknown as JsonValue;
      },
    });
    await use(stub);
    host.close();
  },
});

interface Opened {
  tab: FrameLocator;
  /** `act`: what to do once the page has its size. */
  shoot: (name: string, width?: number, act?: () => Promise<void>) => Promise<void>;
}

/** The page in the tab of `projectId`, its frame as large as the page's window. */
async function opened(page: Page, pomade: FakePomade, openShell: (page: Page) => Promise<{ tabFrame: (id: string) => FrameLocator }>, projectId = WORKSPACE_PROJECT_ID): Promise<Opened> {
  const { tabFrame } = await openShell(page);
  void pomade.fake.openAppTab({ projectId, route: "numbers" });
  const frame = tabFrameElement(page, projectId);
  const tab = tabFrame(projectId);
  await expect(tab.getByRole("heading", { name: "Numbers", exact: true })).toBeVisible();
  const at = (width: number | null, height: number | null): Promise<void> =>
    frame.evaluate(
      (el, [w, h]) => {
        // Over everything, so that it may be larger than its place.
        Object.assign((el as HTMLElement).style, w === null ? { position: "", width: "", height: "", inset: "", zIndex: "" } : { position: "fixed", inset: "0 auto auto 0", width: `${w}px`, height: `${h}px`, zIndex: "9" });
      },
      [width, height] as const,
    );
  return {
    tab,
    /** All of the page in one picture, checked for text that is cut without an ellipsis and for anything that sticks out. */
    async shoot(name, width = 1440, act) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await at(width, 900);
      const height = await tab.getByTestId("numbers").evaluate((el) => {
        const body = el.querySelector('[data-testid="numbers-body"]')?.parentElement;
        return body == null ? 0 : body.scrollHeight - body.clientHeight;
      });
      await page.setViewportSize({ width: 1440, height: 900 + height });
      await at(width, 900 + height);
      await act?.();
      await expect.poll(() => cutIn(tab), name).toEqual([]);
      expect(await brokenTokens(tab.getByTestId("numbers")), name).toEqual([]);
      await frame.screenshot({ path: `${ARTIFACTS}/${name}.png`, animations: "disabled" });
      await at(null, null);
    },
  };
}

const cutIn = (tab: FrameLocator): Promise<string[]> =>
  tab.getByTestId("numbers").evaluate((page) => {
    const right = page.getBoundingClientRect().right;
    return [...page.querySelectorAll("*")].flatMap((el) => {
      const style = getComputedStyle(el);
      const wide = el.closest("[class*=wide]") !== null;
      if (el.getBoundingClientRect().right > right + 1 && !wide) return [`over the edge: ${el.textContent}`];
      if (el.children.length === 0 && el.textContent !== "" && el.scrollWidth > el.clientWidth + 1 && style.display !== "inline" && style.textOverflow !== "ellipsis" && el.closest("[data-label]") === null) return [`cut: ${el.textContent}`];
      return [];
    });
  });

stubbed("shows the totals beside the time before, the weeks, the projects and the expensive sessions", async ({ page, openShell, pomade, stub: _ }) => {
  const { tab, shoot } = await opened(page, pomade, openShell);
  await expect(tab.getByTestId("page-scope")).toHaveText("All projects");
  await expect(tab.getByTestId("compared")).toHaveText("compared with the 30 days before");
  await expect(tab.getByTestId("total-cost")).toContainText("~$1,321");
  await expect(tab.getByTestId("total-cost")).toContainText("↑ 142% from ~$546");
  await expect(tab.getByTestId("total-cost")).toContainText("estimated · 6.6M (925M) tokens");
  await expect(tab.getByTestId("total-cost")).toHaveAttribute("aria-pressed", "true");
  await expect(tab.getByTestId("total-work")).toContainText("a session");
  await expect(tab.getByTestId("total-effort")).toContainText("words typed");
  await expect(tab.getByTestId("legend").getByRole("listitem")).toHaveCount(7);
  await expect(tab.getByTestId("legend").getByRole("listitem").last()).toHaveText("Workspace, no project");
  await expect(tab.getByTestId("projects").getByRole("row").nth(1)).toContainText("QuizLab");
  await expect(tab.getByTestId("top-session")).toHaveCount(10);
  await expect(tab.getByTestId("top-session").nth(2)).toContainText("Cards with pictures: on a phone59 messages of yours, more than usual, 8 sub-agents took 51% of it");
  await expect(tab.getByTestId("why-differs")).toContainText("In this time that is 14 sessions, ~$138.");
  await expect(tab.getByTestId("counting")).toHaveCount(0);
  await shoot("numbers-wide");
  await shoot("numbers-three-across", 1110);
  await shoot("numbers-560", 560);
  await shoot("numbers-440", 440);
});

stubbed("a total goes into the bars, another period keeps the numbers before until its own are there", async ({ page, openShell, pomade, stub }) => {
  const { tab, shoot } = await opened(page, pomade, openShell);
  const body = tab.getByTestId("numbers-body");
  const cost = tab.getByTestId("total-cost");
  await tab.getByTestId("total-effort").click();
  await expect(tab.getByRole("heading", { name: "Your messages per week" })).toBeVisible();
  await expect(tab.getByTestId("projects").getByRole("row").nth(1)).toContainText("QuizLab");

  let give = (): void => undefined;
  const given = new Promise<void>((resolve) => (give = resolve));
  stub.answer = async (params) => {
    await given;
    return numbersOf(params);
  };
  const scroller = body.locator("..");
  await scroller.evaluate((el) => el.scrollTo(0, 150));
  await tab.getByTestId("period-this-week").click();
  await expect(tab.getByTestId("period-this-week")).toHaveAttribute("aria-pressed", "true");
  await expect(body).toHaveAttribute("aria-busy", "true");
  await expect(cost).toContainText("~$1,321");
  await expect(tab.getByTestId("compared")).toHaveText("compared with the 30 days before");
  give();
  await expect(cost).toContainText("~$311");
  await expect(body).toHaveAttribute("aria-busy", "false");
  await expect(tab.getByTestId("compared")).toHaveText("compared with last week by Friday, 15:45");
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(150);
  await shoot("numbers-effort-this-week");
  await shoot("numbers-this-week-440", 440);

  await tab.getByTestId("period-all").click();
  await tab.getByTestId("total-work").click();
  await expect(tab.getByTestId("compared")).toHaveText("everything since the week of Sep 28");
  await expect(tab.getByTestId("total-sessions")).toContainText("since the week of Sep 28");
  await shoot("numbers-work-all");
});

stubbed("a week tells its numbers under the pointer and by the keyboard, and all weeks as a table", async ({ page, openShell, pomade, stub: _ }) => {
  const { tab, shoot } = await opened(page, pomade, openShell);
  const weeks = tab.getByTestId("week");
  const tip = tab.getByTestId("week-tip");
  await weeks.nth(4).hover();
  await expect(tip).toContainText("Week of Oct 26");
  await expect(tip).toContainText("~$34.31Atlas");
  for (const width of [1440, 560, 440]) await shoot(`numbers-tooltip-${width}`, width, () => weeks.nth(width === 440 ? 8 : 4).hover());
  await tab.getByRole("heading", { name: "Numbers", exact: true }).hover();
  await expect(tip).toHaveCount(0);

  await tab.getByTestId("weeks-table").focus();
  await page.keyboard.press("Tab");
  await expect(weeks.last()).toBeFocused();
  await expect(tip).toContainText("Week of Dec 14, so far");
  await page.keyboard.press("ArrowLeft");
  await expect(weeks.nth(10)).toBeFocused();
  await expect(weeks.nth(10)).toHaveAccessibleName(/^Week of Dec 7: ~\$328\. .*QuizLab ~\$127/);
  await expect(tip).toContainText("Week of Dec 7");
  await expect(tip).not.toContainText("so far");
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await page.keyboard.press("Home");
  await expect(weeks.first()).toBeFocused();
  // One stop for all the bars.
  await page.keyboard.press("Tab");
  await expect(tab.getByTestId("top-session").first()).toBeFocused();

  await tab.getByTestId("weeks-table").click();
  const table = tab.getByTestId("weeks").getByRole("table");
  await expect(table.getByRole("row")).toHaveCount(13);
  await expect(table.getByRole("columnheader")).toHaveCount(9);
  await expect(table.getByRole("columnheader").nth(4)).toHaveAccessibleName(/^\w/);
  await expect(table.getByRole("row").nth(1)).toContainText("Dec 14");
  await expect(table.getByRole("row").nth(1)).toContainText("~$311");
  await expect(table.getByRole("row").nth(8)).toContainText("—");
  await shoot("numbers-weeks-table");
  await shoot("numbers-weeks-table-560", 560);
  await shoot("numbers-weeks-table-440", 440, async () => {
    // The sum of a week is in sight whatever is scrolled.
    const sum = await table.getByRole("row").nth(1).getByRole("cell").last().boundingBox();
    expect((sum?.x ?? 999) + (sum?.width ?? 999)).toBeLessThanOrEqual(440);
  });
  await tab.getByTestId("weeks-table").click();
  await expect(weeks).toHaveCount(12);
});

stubbed("a project's tab splits by kind and has no projects; a session opens in the tab", async ({ page, openShell, pomade, stub: _ }) => {
  const { tab, shoot } = await opened(page, pomade, openShell, "atlas");
  await expect(tab.getByTestId("page-scope")).toHaveText("Atlas");
  await expect(tab.getByTestId("legend").getByRole("listitem")).toHaveText(["Yours", "Crew", "Job"]);
  await expect(tab.getByTestId("projects")).toHaveCount(0);
  await expect(tab.getByTestId("top-session")).toHaveText(/^~\$31\.40Map tiles stay gray offlineTests ran for 1h 54myesterday$/);
  await shoot("numbers-project");
  await tab.getByTestId("top-session").click();
  await expect.poll(() => pomade.fake.appTabs.find(({ projectId }) => projectId === "atlas")?.route).toBe("sessions/tiles");
  await expect(tab.getByTestId("detail-panel")).toContainText("Map tiles stay gray offline");
});

stubbed("model, agent and tool are told when asked for", async ({ page, openShell, pomade, stub: _ }) => {
  const { tab, shoot } = await opened(page, pomade, openShell);
  await expect(tab.getByText("claude-opus-5-6")).toHaveCount(0);
  for (const split of ["by-model", "by-agent", "by-tool"]) await tab.getByTestId(split).click();
  await expect(tab.getByRole("row", { name: "claude-opus-5-6" })).toHaveText(/^claude-opus-5-6~\$7934\.0M \(555M\)100$/);
  await expect(tab.getByRole("row", { name: "claude-coder" })).toContainText("~$238");
  await expect(tab.getByRole("row", { name: "Run a command" })).toHaveText("Run a command3,80339h 18m");
  await shoot("numbers-splits");
  for (const width of [900, 720, 560, 440]) await shoot(`numbers-splits-${width}`, width);
  await tab.getByTestId("by-model").press("Enter");
  await expect(tab.getByText("claude-opus-5-6")).toHaveCount(0);
});

const colorOf = (tab: FrameLocator, project: string): Promise<string> =>
  tab
    .getByTestId("projects")
    .getByRole("row", { name: project })
    .locator("i")
    .evaluate((el) => getComputedStyle(el).backgroundColor);

stubbed("a project keeps its color; those without one stand together", async ({ page, openShell, pomade, stub }) => {
  const { tab, shoot } = await opened(page, pomade, openShell);
  const before = await colorOf(tab, "Garden");
  expect(new Set(await Promise.all([...Object.values(NAMES), "Workspace, no project"].map((name) => colorOf(tab, name)))).size).toBe(7);

  // Garden costs least of all now, and a year of weeks with forty more projects came.
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, i): [string, number[]] => [`project-with-a-long-name-${i}`, Array.from({ length: 60 }, (_week, w) => ((i * 7 + w) % 5) * 0.03)]));
  const long = Object.fromEntries(Object.entries(COSTS).map(([id, costs]) => [id, [...Array<number>(48).fill(id === "garden" ? 0 : 30), ...costs.map((usd) => (id === "garden" ? 0.1 : usd))]]));
  const costs = { ...long, ...many };
  stub.answer = (params) => ({ ...numbersOf(params), weeks: weeksOf(costs, "all"), projects: Object.entries(costs).map(([project, all]) => ({ project, ...spent(all.reduce((a, b) => a + b, 0)) })) });
  await tab.getByTestId("period-all").click();
  await expect(tab.getByTestId("week")).toHaveCount(60);
  expect(await colorOf(tab, "Garden")).toBe(before);
  await expect(tab.getByTestId("legend").getByRole("listitem").last()).toHaveText("Other projects");
  await expect(tab.getByTestId("legend").getByRole("listitem")).toHaveCount(8);
  await expect(tab.getByTestId("projects").getByRole("row")).toHaveCount(48);
  await shoot("numbers-many");
  await tab.getByTestId("week").nth(58).hover();
  await expect(tab.getByTestId("week-tip")).toContainText("Other projects");
  await shoot("numbers-many-440", 440, () => tab.getByTestId("week").nth(31).hover());

  await tabFrameElement(page, WORKSPACE_PROJECT_ID).evaluate((frame: HTMLIFrameElement) => {
    frame.src = frame.src;
  });
  await expect(tab.getByTestId("week").first()).toBeVisible();
  expect(await colorOf(tab, "Garden")).toBe(before);
});

stubbed("says how many sessions are not counted yet, and follows the counting", async ({ page, openShell, pomade, stub }) => {
  let waiting = 12;
  stub.answer = (params) => ({ ...numbersOf(params), uncounted: { waiting, failed: 1, withoutCopy: 2, behind: 0 } });
  const { tab, shoot } = await opened(page, pomade, openShell);
  await expect(tab.getByTestId("counting")).toHaveText("12 sessions not counted yet");
  await expect(tab.getByTestId("why-differs")).toContainText("Of 3 sessions only the cost is known");
  await shoot("numbers-counting-440", 440);
  const top = (): Promise<number | undefined> => tab.getByTestId("total-cost").boundingBox().then((box) => box?.y);
  const was = await top();
  waiting = 0;
  await page.clock.setFixedTime(new Date(NOW.getTime() + MIN));
  await stub.host.events.publish(ANALYSIS_CHANGED_EVENT, { epoch: "spec", revision: 1 });
  await expect(tab.getByTestId("counting")).toHaveCount(0);
  expect(await top()).toBe(was);
});

stubbed("reads, refuses and has nothing to tell", async ({ page, openShell, pomade, stub }) => {
  stub.answer = () => new Promise(() => undefined);
  const { tab, shoot } = await opened(page, pomade, openShell);
  await expect(tab.getByTestId("reading")).toBeVisible();
  await expect(tab.getByTestId("period-all")).toBeVisible();

  stub.answer = nothing;
  await tab.getByTestId("period-this-week").click();
  await expect(tab.getByTestId("total-cost")).toContainText("~$0.00");
  await expect(tab.getByTestId("total-work")).toContainText("no session");
  await expect(tab.getByTestId("total-sessions")).toContainText("nothing before");
  await expect(tab.getByText("No session in this time.")).toHaveCount(2);
  await expect(tab.getByTestId("why-differs")).toContainText("There is none in this time.");
  await shoot("numbers-nothing");

  // What was there of another period does not stand for this one when its answer does not come.
  stub.answer = () => {
    throw new HostError("io-error", "The price table is broken.");
  };
  await tab.getByTestId("period-all").click();
  await expect(tab.getByTestId("unanswered")).toContainText("The price table is broken.");
  await expect(tab.getByTestId("numbers-body")).toHaveCount(0);
  await shoot("numbers-refused");

  // The stores are still being walked through: nothing found yet is not nothing there.
  stub.answer = (params) => ({ ...nothing(params), indexing: true });
  await tab.getByTestId("period-last-week").click();
  await expect(tab.getByTestId("reading")).toBeVisible();
});

stubbed("says so while the backend is away", async ({ page, openShell, pomade }) => {
  const { tab } = await opened(page, pomade, openShell);
  await expect(tab.getByTestId("unanswered")).toBeVisible();
});

test.describe("over the built backend", () => {
  const LONG = "0c098000-0000-4000-8000-000000000001";
  const SKIPPED = "0c098000-0000-4000-8000-000000000002";
  const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();

  test.use({
    seed: {
      async into(sandbox: Sandbox) {
        const cwd = projectFolder(sandbox, "alpha");
        const talk = (messages: number, output: number): string => Array.from({ length: messages }, (_, i) => prompt(`Question ${i + 1}`, ago(HOUR + (messages - i) * 2 * MIN), cwd) + answer({ model: "claude-opus-5-6", input: 10, output, at: ago(HOUR + (messages - i) * 2 * MIN - MIN), cwd })).join("");
        await claudeSession(sandbox, LONG, talk(24, 10_000));
        await claudeSession(sandbox, SKIPPED, talk(3, 50_000));
        for (let i = 0; i < 10; i++) await claudeSession(sandbox, `0c098000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`, talk(2, 100));
      },
    },
  });

  test("a long session has more messages than usual, a skipped one counts, and both open", async ({ page, openShell, pomade, backend }) => {
    await apiServed(pomade, backend.output);
    await expect.poll(() => pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [SKIPPED], status: "done-skip" }).then(() => true, () => false), { message: backend.output(), timeout: 15_000 }).toBe(true);
    const { tab } = await opened(page, pomade, openShell);
    const top = tab.getByTestId("top-session");
    await expect(top.first(), backend.output()).toContainText("24 messages of yours, more than usual", { timeout: 20_000 });
    await expect(top.first()).toContainText("Question 1");
    await expect(top.first()).toContainText("Alpha");
    await expect(tab.getByTestId("why-differs")).toContainText("In this time that is 1 session, ~$3.00.");
    await expect(tab.getByTestId("total-sessions")).toContainText("12");
    await top.nth(1).click();
    await expect.poll(() => pomade.fake.appTabs.find(({ projectId }) => projectId === WORKSPACE_PROJECT_ID)?.route).toBe(`sessions/${SKIPPED}`);
  });
});
