// Analysis › Suggestions (docs/modules/analysis/ui.md): deciding, applying and taking back, the contradictions, Run optimization in the head, and
// the route to one suggestion. The stand-in makes the states a real backend needs days for; the last test goes through the built backend.
// Screenshots land in e2e/artifacts/.

import { mkdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { FrameLocator, Locator, Page } from "@playwright/test";
import { HostError } from "pomade-kit/sdk";

import { BUILT_COMMAND } from "../harness/app.ts";
import { runCommand, shimEnv, shimHome } from "../harness/command-process.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { useClaudeInShell } from "../harness/stand-in-claude.ts";
import { ANALYSIS_CONTRADICTIONS_METHOD, ANALYSIS_RETRY_METHOD, ANALYSIS_SETTLE_METHOD, type NextPrinted, type RunStarted } from "../src/shared/analysis-runs.ts";
import { ANALYSIS_RUN_METHOD, ANALYSIS_SET_SCHEDULE_METHOD } from "../src/shared/analysis-starting.ts";
import { DEFAULT_GRAPH_FOLDER } from "../src/shared/graph-settings.ts";
import { SESSIONS_GET_METHOD, SESSIONS_SET_STATUS_METHOD, type Session } from "../src/shared/sessions.ts";
import { SUGGESTIONS_METHOD, SUGGESTION_ACCEPT_METHOD, SUGGESTION_APPLY_METHOD, SUGGESTION_METHOD, SUGGESTION_REFUSE_METHOD, type Suggestions } from "../src/shared/suggestions.ts";
import { apiServed, expect, tabFrameElement, test, type Shell } from "./fixtures.ts";
import { NONE_UNREAD, NOW, PROJECTS, day, runTold, sessionId, standIn, suggestion, workLead, type StandIn } from "./suggestions-stand-in.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";
import { firstIn, readFirst } from "./given-works.ts";

const ARTIFACTS = fileURLToPath(new URL("./artifacts", import.meta.url));
mkdirSync(ARTIFACTS, { recursive: true });

const PROJECT = "atlas";
const routeOf = (pomade: FakePomade, project = PROJECT): string | undefined => pomade.fake.appTabs.find((tab) => tab.projectId === project)?.route;
const byTitle = (tab: FrameLocator, title: string): Locator => tab.getByTestId("suggestion").filter({ hasText: title });
const idOf = (from: StandIn, title: string): number => from.suggestions.find((one) => one.title === title)?.id ?? 0;
const width = (page: Page, px: number | null, project = PROJECT): Promise<void> =>
  tabFrameElement(page, project).evaluate((el, value) => {
    el.style.width = value === null ? "" : `${value}px`;
  }, px);
const shoot = (page: Page, name: string): Promise<Buffer> => tabFrameElement(page, PROJECT).screenshot({ path: `${ARTIFACTS}/suggestions-${name}.png`, animations: "disabled" });

const FIXED = "Say “fixed” only after it was tried where it failed";
const ASK = "Ask the open questions one at a time, before building";

test.describe("over a stand-in for the backend", () => {
  test.use({ pomadeSeed: { projects: PROJECTS, activeProject: PROJECT }, viewport: { width: 1500, height: 900 } });
  let from: StandIn;
  let tab: FrameLocator;
  let toast: Locator;
  const open = async (page: Page, openShell: (page: Page) => Promise<Shell>, pomade: FakePomade, route = "analysis/suggestions"): Promise<void> => {
    await page.clock.setFixedTime(NOW);
    tab = (await openShell(page)).tabFrame(PROJECT);
    toast = tab.getByTestId("toast-text");
    pomade.fake.openAppTab({ projectId: PROJECT, route });
  };

  test.beforeEach(async ({ pomade }) => {
    from = await standIn(pomade);
  });

  test.afterEach(() => from.host.close());

  test("a suggestion is accepted, in the user's words too, and Undo brings it back", async ({ page, openShell, pomade }) => {
    await open(page, openShell, pomade);
    const cards = tab.getByTestId("section-waiting").getByTestId("suggestion");
    await expect(cards).toHaveCount(7);
    // The last day's first, the best proven first; the oldest day last.
    await expect(cards.last()).toContainText("Let a cheaper model");
    await expect(tab.getByTestId("state-new")).toHaveText("To decide9");
    await expect(tab.getByTestId("state-accepted")).toHaveText("To apply3");

    const first = byTitle(tab, FIXED);
    await first.getByTestId("card-toggle").click();
    await expect(first.getByTestId("card-body")).toContainText("Never call a problem fixed before");
    await expect(first.getByTestId("card-body")).toContainText("1h 54mof waiting for tests");
    await expect(first.getByTestId("card-body")).toContainText("Made Dec 18 · to optimize for my effort");
    await first.getByTestId("accept").click();
    await expect(toast).toHaveText("Accepted. It waits under To apply");
    await expect(first).toHaveCount(0);
    // The keys go on at the next card.
    await expect(byTitle(tab, ASK).getByTestId("card-toggle")).toBeFocused();
    await expect(tab.getByTestId("state-accepted")).toHaveText("To apply4");
    await tab.getByTestId("toast-undo").click();
    await expect(first).toHaveCount(1);
    await expect(tab.getByTestId("state-accepted")).toHaveText("To apply3");

    const second = byTitle(tab, ASK);
    await second.getByTestId("card-toggle").click();
    await second.getByTestId("edit").click();
    const text = second.getByTestId("rule-text");
    await expect(text).toBeFocused();
    await text.fill("Ask me one by one.");
    await text.press("Escape");
    await expect(second.getByTestId("rule")).toContainText("Before building something new");
    await second.getByTestId("edit").click();
    await text.fill("Ask me one by one.");
    // Refused by the backend: the card is back, with the reason and the user's words.
    from.failing.set(SUGGESTION_ACCEPT_METHOD, new HostError("io-error", "The disk is full"));
    await second.getByTestId("accept-edited").click();
    await expect(toast).toContainText("The disk is full");
    await expect(text).toHaveValue("Ask me one by one.");
    from.failing.clear();
    await second.getByTestId("accept-edited").click();
    await expect(second).toHaveCount(0);
    await tab.getByTestId("state-accepted").click();
    await expect(tab.getByTestId("to-apply").filter({ hasText: "Ask me one by one." })).toContainText("your text");
  });

  test("a refusal takes a reason, one's own, or none, and all are kept", async ({ page, openShell, pomade }) => {
    await open(page, openShell, pomade);
    await byTitle(tab, FIXED).getByTestId("refuse").click();
    await expect(tab.getByTestId("refuse-menu").getByRole("menuitem")).toHaveText(["Already in the docs", "Not true", "Not worth it", "Only for that one time", "Too general to help", "Another reason…", "Without a reason"]);
    await page.keyboard.press("Escape");
    await expect(tab.getByTestId("refuse-menu")).toHaveCount(0);
    await expect(byTitle(tab, FIXED).getByTestId("refuse")).toBeFocused();
    const refuse = async (title: string, item: string): Promise<void> => {
      await byTitle(tab, title).getByTestId("refuse").click();
      await tab.getByRole("menuitem", { name: item }).click();
    };
    await refuse(FIXED, "Already in the docs");
    await expect(toast).toHaveText("Refused: Already in the docs");
    await refuse(ASK, "Without a reason");
    await expect(toast).toHaveText("Refused");
    await refuse("One theme in a session", "Another reason");
    const reason = byTitle(tab, "One theme in a session").getByTestId("reason");
    await expect(reason).toBeFocused();
    await reason.press("Escape");
    await expect(reason).toHaveCount(0);
    await refuse("One theme in a session", "Another reason");
    await reason.fill("Both belong together");
    await reason.press("Enter");
    await expect(toast).toHaveText("Refused: Both belong together");
    await expect.poll(() => from.calls.filter(({ method }) => method === SUGGESTION_REFUSE_METHOD).map(({ params }) => params)).toEqual([
      { id: idOf(from, FIXED), inDocs: true }, { id: idOf(from, ASK) }, { id: idOf(from, "One theme in a session"), reason: "Both belong together" },
    ]);

    await tab.getByTestId("state-refused").click();
    const cards = tab.getByTestId("section-refused").getByTestId("suggestion");
    await expect(cards).toHaveCount(10);
    await expect(byTitle(tab, ASK).getByTestId("decided")).toHaveText(/^Refused (today, )?15:40Take it back$/);
    await tab.getByTestId("show-all").click();
    await expect(cards).toHaveCount(15);
    await expect(tab.getByTestId("show-all")).toHaveText("Show the latest 10 only");
    await byTitle(tab, ASK).getByTestId("take-back").click();
    await expect(cards).toHaveCount(14);
    await tab.getByTestId("state-new").click();
    await expect(byTitle(tab, ASK)).toHaveCount(1);
  });

  test("Apply all marks each, says how many could not be, and Undo takes back those that were", async ({ page, openShell, pomade }) => {
    from.suggestions.push(suggestion("A third for Atlas", "Name the map in each plan.", { project: "atlas", state: "accepted", since: day(18, 9, 3) }));
    // Between the two others, so that one comes after it.
    const stuck = idOf(from, "A third for Atlas");
    from.failing.set(`${SUGGESTION_APPLY_METHOD} ${stuck}`, new HostError("io-error", "The disk is full"));
    await open(page, openShell, pomade);
    await tab.getByTestId("state-accepted").click();
    const groups = tab.getByTestId("apply-group");
    await expect(groups.locator("b")).toHaveText(["Everywhere", "Atlas"]);
    const atlas = groups.nth(1);
    await expect(atlas.getByTestId("to-apply")).toHaveCount(3);
    await atlas.getByTestId("apply-all").click();
    await expect(toast).toHaveText(/1 of 3 suggestions could not be marked as applied\..*The disk is full/);
    await expect(atlas.getByTestId("to-apply")).toHaveCount(1);
    await expect(tab.getByTestId("state-applied")).toHaveText("Applied4");
    await tab.getByTestId("toast-undo").click();
    await expect(atlas.getByTestId("to-apply")).toHaveCount(3);
    await expect(tab.getByTestId("state-applied")).toHaveText("Applied2");
    // The page shows it before the backend has it.
    await expect.poll(() => from.suggestions.filter(({ state }) => state === "accepted").length).toBe(4);

    from.failing.clear();
    await atlas.getByTestId("apply-all").click();
    await expect(toast).toHaveText("Marked 3 suggestions as applied");
    await expect(groups).toHaveCount(1);
    await groups.getByTestId("apply").click();
    await expect(toast).toHaveText("Marked as applied");
    await expect(tab.getByTestId("section-accepted")).toContainText("Nothing to apply. What you accept comes here.");
    await tab.getByTestId("state-applied").click();
    await byTitle(tab, "A third for Atlas").getByTestId("take-back").click();
    await expect(toast).toHaveText("Back under To apply");
    await tab.getByTestId("state-accepted").click();
    await tab.getByTestId("take-back").click();
    await expect(tab.getByTestId("state-new")).toHaveText("To decide10");
  });

  test("a group is copied for an agent", async ({ page, openShell, pomade, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await open(page, openShell, pomade);
    await tab.getByTestId("state-accepted").click();
    const copy = tab.getByTestId("apply-group").nth(1).getByRole("button", { name: "Copy for an agent" });
    await expect(copy).toHaveAttribute("title", "Copy for an agent");
    await expect(copy).toHaveText("");
    await copy.click();
    await expect(toast).toHaveText("Copied 2 suggestions for an agent, with the proof");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("except the one test that is about loading them");
  });

  test("a group is copied by the page's own copy where the browser refuses the clipboard", async ({ page, openShell, pomade, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(() => {
      navigator.clipboard.writeText = () => Promise.reject(new Error("Document is not focused."));
    });
    await open(page, openShell, pomade);
    await tab.getByTestId("state-accepted").click();
    await tab.getByTestId("apply-group").nth(1).getByRole("button", { name: "Copy for an agent" }).click();
    await expect(toast).toHaveText("Copied 2 suggestions for an agent, with the proof");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("except the one test that is about loading them");
  });

  test("a copy that the browser refuses is not called one", async ({ page, openShell, pomade }) => {
    await page.addInitScript(() => {
      navigator.clipboard.writeText = () => Promise.reject(new Error("Document is not focused."));
      document.execCommand = () => false;
    });
    await open(page, openShell, pomade);
    await tab.getByTestId("state-accepted").click();
    await tab.getByTestId("apply-group").nth(1).getByRole("button", { name: "Copy for an agent" }).click();
    await expect(toast).toHaveText("The suggestions could not be copied. Click the page, then copy again");
  });

  test("a contradiction is settled at once; Both hold is taken back, and a refusal brings the pair back", async ({ page, openShell, pomade }) => {
    await open(page, openShell, pomade);
    const pairs = tab.getByTestId("contradiction");
    await expect(pairs).toHaveCount(2);
    await expect(pairs.first()).toContainText("Testing · Offline maps");
    await expect(pairs.last()).toContainText("No quote");
    await expect(pairs.last()).toContainText("No session");
    let release = (): void => undefined;
    from.held.set(ANALYSIS_SETTLE_METHOD, new Promise((done) => (release = done)));
    await pairs.first().getByTestId("both-hold").click();
    await expect(pairs).toHaveCount(1);
    await expect(tab.getByTestId("state-new")).toHaveText("To decide8");
    // An answer from before the step does not bring it back.
    await from.changed();
    await expect.poll(() => from.calls.filter(({ method }) => method === ANALYSIS_CONTRADICTIONS_METHOD).length).toBeGreaterThan(1);
    await expect(pairs).toHaveCount(1);
    release();
    await expect(toast).toHaveText("Both stay in the graph");
    await tab.getByTestId("toast-undo").click();
    await expect(pairs).toHaveCount(2);

    from.held.clear();
    from.failing.set(ANALYSIS_SETTLE_METHOD, new HostError("not-ready", "Another program writes to the graph"));
    const maps = pairs.filter({ hasText: "Offline maps" });
    await maps.getByTestId("holds").first().click();
    await expect(toast).toContainText("Another program writes to the graph");
    await expect(pairs).toHaveCount(2);
    from.failing.clear();
    await maps.getByTestId("holds").first().click();
    await expect(toast).toHaveText("The other piece is replaced. It stays in the graph as an old one");
    await expect(tab.getByTestId("toast-undo")).toHaveCount(0);
    await expect(pairs).toHaveCount(1);
    expect(from.calls.filter(({ method }) => method === ANALYSIS_SETTLE_METHOD).at(-1)?.params).toEqual({ holds: "sig-000004", gives: "sig-000005" });

    await pairs.getByTestId("piece").first().click();
    await expect.poll(() => routeOf(pomade)).toBe("analysis/graph/sig-000006");
  });

  test("the head: what for, when, and the run", async ({ page, openShell, pomade }) => {
    from.runs = { waiting: [{ project: "atlas", sessions: 2, failed: "Claude’s limit for the week was reached" }, { project: "tools", sessions: 1 }], unread: NONE_UNREAD, lastRun: runTold({ steps: { done: 0, failed: 1, stopped: 0, running: 0 } }), running: null };
    await open(page, openShell, pomade);
    await expect(tab.getByTestId("optimize-failed")).toHaveText("The last optimization failed (yesterday, 18:40): Claude’s limit for the week was reached.");
    await expect(tab.getByTestId("optimize-news")).toHaveText("3 new sessions since the last time");
    await expect(tab.getByTestId("aim-effort")).toHaveAttribute("aria-checked", "true");
    await tab.getByTestId("aim-effort").press("ArrowRight");
    await expect(tab.getByTestId("aim-tokens")).toBeFocused();
    await expect(tab.getByTestId("aim-tokens")).toHaveAttribute("aria-checked", "true");

    await expect(tab.getByTestId("schedule-line")).toHaveText("Runs only when you start it. Switch to run automatically");
    await tab.getByTestId("schedule").click();
    await expect(tab.getByTestId("schedule-line")).toContainText("Runs by itself");
    // The line changes before the call arrives, which is not the one to be refused.
    await expect.poll(() => from.calls.filter(({ method }) => method === ANALYSIS_SET_SCHEDULE_METHOD).length).toBe(2);
    from.failing.set(ANALYSIS_SET_SCHEDULE_METHOD, new HostError("io-error", "The job file cannot be written"));
    await tab.getByTestId("schedule").click();
    await expect(toast).toContainText("The job file cannot be written");
    await expect(tab.getByTestId("schedule-line")).toContainText("Runs by itself");
    expect(from.calls.filter(({ method }) => method === ANALYSIS_SET_SCHEDULE_METHOD).map(({ params }) => params)).toEqual([{ what: "work", aim: "tokens" }, { what: "work", on: true }, { what: "work", on: false }]);

    const run = tab.getByTestId("optimize-run");
    from.failing.set(ANALYSIS_RUN_METHOD, new HostError("not-ready", "A run is on already: run 4"));
    await run.click();
    await expect(toast).toContainText("A run is on already: run 4");
    from.failing.clear();
    await run.click();
    await expect(tab.getByTestId("optimize-news")).toHaveText("The agent starts");
    await expect(toast).toContainText("An agent works on it. “Open” shows it.");
    await expect(run).toHaveCount(0);
    expect(from.calls.filter(({ method }) => method === ANALYSIS_RETRY_METHOD)[0]?.params).toEqual({ sources: [{ kind: "project", id: "atlas" }], streams: ["work"] });
    expect(from.calls.filter(({ method }) => method === ANALYSIS_RUN_METHOD).at(-1)?.params).toEqual({ what: "work", aim: "tokens" });

    const now = runTold({ run: 2, endedAt: null, endedHow: null });
    from.runs = { ...from.runs, lastRun: now, running: now };
    await from.changed();
    from.leads = [workLead({ run: 2 })];
    await from.changed();
    await expect(tab.getByTestId("optimize-news")).toHaveText("Reads 3 sessions");
    await tab.getByTestId("open-lead").click();
    await expect.poll(() => pomade.fake.openedTabs.at(-1)).toMatchObject({ kind: "attached", session: { app: "pomade-agents", session: "lead:1" }, title: "How we work" });
    await shoot(page, "optimize-running");
    from.leads = [workLead({ run: 2, waitsSince: NOW.toISOString() })];
    await from.changed();
    await expect(tab.getByTestId("optimize-news")).toHaveText("Needs you · Reads 3 sessions");
    await shoot(page, "optimize-waits");
    await tab.getByTestId("optimize-stop").click();
    await expect(toast).toContainText("The run is stopped. What was handed in stays, and the next run takes the rest.");
    await expect(tab.getByTestId("open-lead")).toHaveCount(0);
    from.leads = [];
    from.runs = { waiting: [], unread: NONE_UNREAD, lastRun: runTold({ run: 2 }), running: null };
    await from.changed();
    await expect(tab.getByTestId("optimize-news")).toHaveText("No new sessions since the last time");
    await expect(run).toBeDisabled();

    // Those the analysis has to read first are told of apart, and alone they are nothing to run for.
    from.runs = { waiting: [{ project: "atlas", sessions: 3 }], unread: { sessions: 2, failed: 0, why: null }, lastRun: runTold({ run: 2 }), running: null };
    await from.changed();
    await expect(tab.getByTestId("optimize-news")).toHaveText("3 new sessions since the last time, 2 more not analyzed yet");
    await expect(run).toBeEnabled();
    await shoot(page, "some-unread");
    from.runs = { ...from.runs, waiting: [] };
    await from.changed();
    await expect(tab.getByTestId("optimize-news")).toHaveText("2 Done sessions are not analyzed yet: run the analysis first, in Runs");
    await expect(run).toBeDisabled();
    await shoot(page, "only-unread");
    from.runs = { ...from.runs, unread: { sessions: 2, failed: 2, why: null } };
    await from.changed();
    await expect(tab.getByTestId("optimize-news")).toHaveText("2 Done sessions are not analyzed yet: try them again in Runs");
    // A run that only noted something says so, as nothing else on the page does.
    from.runs = { ...from.runs, unread: NONE_UNREAD, lastRun: runTold({ run: 2, gave: { suggestions: 0, notes: 2, added: { suggestions: 1, notes: 0 } } }) };
    await from.changed();
    await expect(tab.getByTestId("optimize-news")).toHaveText("No new sessions. Last time: 0 suggestions, 2 notes for later, more proof for 1");
    await shoot(page, "only-notes");

    from.schedule = { ...from.schedule, noRunner: "Runner is not installed", off: null };
    await page.reload();
    await expect(tab.getByTestId("schedule")).toBeDisabled();
    await expect(tab.getByTestId("schedule")).toHaveAttribute("title", "Runner is not installed");
  });

  test("the route opens one in the state it is in, whatever the filter; one that is gone is said", async ({ page, openShell, pomade }) => {
    const target = "Refused before, number 12";
    await open(page, openShell, pomade, `analysis/suggestions/${idOf(from, target)}`);
    await expect(tab.getByTestId("state-refused")).toHaveAttribute("aria-pressed", "true");
    await expect(tab.getByTestId("suggestion")).toHaveCount(12);
    await expect(byTitle(tab, target).getByTestId("card-body")).toBeInViewport();

    await tab.getByTestId("state-new").click();
    await expect.poll(() => routeOf(pomade)).toBe("analysis/suggestions");
    await tab.getByTestId("filter-project").click();
    await tab.getByTestId("menu-item-filter-project-tools").click();
    await expect(tab.getByTestId("suggestion")).toHaveCount(4);
    await expect(tab.getByTestId("contradiction")).toHaveCount(1);
    pomade.fake.openAppTab({ projectId: PROJECT, route: `analysis/suggestions/${idOf(from, "Prices and opening times come from the shop’s list, never from the page")}` });
    await expect(byTitle(tab, "Prices and opening times").getByTestId("card-body")).toBeInViewport();
    await expect(tab.getByTestId("suggestion")).toHaveCount(7);
    // An event moves nothing: the card stays open and the list where it is.
    await from.changed();
    await expect(byTitle(tab, "Prices and opening times").getByTestId("card-body")).toBeInViewport();

    pomade.fake.openAppTab({ projectId: PROJECT, route: `analysis/suggestions/${idOf(from, "Use the small set of sample tiles in tests")}` });
    await expect(tab.locator("[data-testid=to-apply][data-target]")).toContainText("except the one test");
    pomade.fake.openAppTab({ projectId: PROJECT, route: "analysis/suggestions/999999" });
    await expect(toast).toHaveText("This suggestion is not there anymore.");
  });

  test("a proof leads to its session with what was found; one that cannot be read says so", async ({ page, openShell, pomade }) => {
    from.failing.set(`${SUGGESTION_METHOD} ${idOf(from, ASK)}`, new HostError("io-error", "The database is locked"));
    await open(page, openShell, pomade);
    await byTitle(tab, ASK).getByTestId("card-toggle").press("Enter");
    await expect(byTitle(tab, ASK).getByTestId("proof-unread")).toContainText("The database is locked");
    await byTitle(tab, FIXED).getByTestId("card-toggle").click();
    await byTitle(tab, FIXED).getByTestId("session-link").first().click();
    await expect.poll(() => routeOf(pomade)).toBe(`sessions/${sessionId("tiles")}/results`);
  });

  test("nothing yet, nothing readable, and hundreds", async ({ page, openShell, pomade }) => {
    from.suggestions = [];
    from.runs = { waiting: [], unread: NONE_UNREAD, lastRun: null, running: null };
    from.failing.set(ANALYSIS_CONTRADICTIONS_METHOD, new HostError("not-ready", "The graph’s folder is not there"));
    await open(page, openShell, pomade);
    await expect(tab.getByTestId("suggestions-empty")).toContainText("No suggestions yet");
    await expect(tab.getByTestId("section-contradictions-unread")).toContainText("The graph’s folder is not there");
    await expect(tab.getByTestId("optimize-news")).toHaveText("No session is analyzed yet");
    from.suggestions = Array.from({ length: 400 }, (_, i) => suggestion(`Suggestion ${i + 1}`, "Do it."));
    await from.changed();
    await expect(tab.getByTestId("suggestion")).toHaveCount(400);
    from.failing.set(SUGGESTIONS_METHOD, new HostError("io-error", "The database is locked"));
    await page.reload();
    await expect(tab.getByTestId("suggestions")).toContainText("The database is locked");
    await expect(tab.getByTestId("state-new")).toHaveCount(0);
  });

  test("it fits at every width", async ({ page, openShell, pomade }) => {
    await open(page, openShell, pomade);
    await expect(tab.getByTestId("suggestion")).toHaveCount(7);
    const fits = (): Promise<number> => tab.getByTestId("suggestions").evaluate((el) => Math.max(...[el, ...el.querySelectorAll("header, header > div, [data-list]")].map((one) => one.scrollWidth - one.clientWidth)));
    const all = async (name: string): Promise<void> => {
      for (const px of [null, 960, 760, 560, 440]) {
        await width(page, px);
        await expect.poll(fits, `${name} at ${px ?? "full width"}`).toBeLessThanOrEqual(0);
        await shoot(page, `${name}-${px ?? "wide"}`);
      }
      await width(page, null);
    };
    await all("decide");
    await tab.getByTestId("suggestions").locator("[data-list]").evaluate((el) => el.lastElementChild?.scrollIntoView());
    await all("contradictions");
    await byTitle(tab, FIXED).getByTestId("card-toggle").click();
    await byTitle(tab, FIXED).getByTestId("card-toggle").scrollIntoViewIfNeeded();
    await all("open");
    await byTitle(tab, FIXED).getByTestId("edit").click();
    await shoot(page, "edit-wide");
    await tab.getByTestId("rule-text").press("Escape");
    await byTitle(tab, FIXED).getByTestId("card-toggle").click();
    await byTitle(tab, FIXED).getByTestId("refuse").click();
    await shoot(page, "refuse-wide");
    await tab.getByRole("menuitem", { name: "Another reason" }).click();
    await shoot(page, "reason-wide");
    await width(page, 440);
    await shoot(page, "reason-440");
    await width(page, null);
    for (const state of ["accepted", "applied", "refused"]) {
      await tab.getByTestId(`state-${state}`).click();
      await all(state);
    }
    from.runs = { ...from.runs, waiting: [{ project: "atlas", sessions: 2, failed: "Claude’s limit for the week was reached" }], lastRun: runTold({ steps: { done: 0, failed: 1, stopped: 0, running: 0 } }) };
    from.schedule = { ...from.schedule, work: { ...from.schedule.work, on: true, schedule: { weekly: { days: ["mon", "tue", "wed", "thu"], at: "18:00" } }, words: "every Mon, Tue, Wed and Thu at 18:00" } };
    await page.reload();
    await expect(tab.getByTestId("optimize-failed")).toBeVisible();
    await expect(tab.getByTestId("schedule-line")).toContainText("Runs by itself");
    await all("failed-schedule");
    from.runs = { ...from.runs, running: runTold({ run: 2, endedAt: null, endedHow: null }) };
    await from.changed();
    await expect(tab.getByTestId("optimize-failed")).toHaveCount(0);
    await all("running");
    from.runs = { waiting: [], unread: { sessions: 14, failed: 3, why: null }, lastRun: runTold({ run: 2 }), running: null };
    await from.changed();
    await expect(tab.getByTestId("optimize-news")).toContainText("run the analysis first, in Runs");
    await all("unread");
    from.runs = { ...from.runs, unread: NONE_UNREAD, lastRun: runTold({ run: 2, gave: { suggestions: 0, notes: 2, added: { suggestions: 1, notes: 3 } } }) };
    await from.changed();
    await expect(tab.getByTestId("optimize-news")).toContainText("2 notes for later");
    await all("notes");
    from.suggestions = [];
    from.pairs = [];
    from.runs = { waiting: [], unread: NONE_UNREAD, lastRun: null, running: null };
    await from.changed();
    await expect(tab.getByTestId("suggestions-empty")).toBeVisible();
    await all("first-day");
  });
});

// ── The built backend ──

const TALK = "0c094000-0000-4000-8000-0000000000f1";
const AT = "2026-11-12T10:00:00.000Z";
const SAID = "Every question of the quiz should be read aloud before the answers show, because Nora learns by ear and not by eye.";
const lines = (all: object[]): string => all.map((one) => `${JSON.stringify(one)}\n`).join("");
const signal = (id: string, value: string): object => ({ id, class: "signal", signal_type: "fact", value, confidence: "high", recurrence: 1, sources: ["0c094000-s01:s1"], status: "active" });
const link = (one: string, rel: string, to: string): object => ({ from: one, to, rel, evidence: null });

async function seed(sandbox: Sandbox): Promise<void> {
  await useClaudeInShell(sandbox);
  const cwd = projectFolder(sandbox, "alpha");
  await claudeSession(sandbox, TALK, prompt(SAID, AT, cwd) + answer({ model: "claude-opus-5-6", input: 10, at: AT, cwd, text: "The app reads each question aloud now." }));
  const folder = join(sandbox.workspace, DEFAULT_GRAPH_FOLDER);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "nodes.jsonl"), lines([{ id: "choir", class: "entity", entity_type: "project", name: "Choir" }, { id: TALK, class: "entity", entity_type: "session", name: "Session 0c094000 (choir, 2026-11-12)" }, signal("sig-000001", "Nora sings the first voice."), signal("sig-000002", "Nora sings the second voice.")]));
  await writeFile(join(folder, "edges.jsonl"), lines([link("sig-000002", "contradicts", "sig-000001"), ...["sig-000001", "sig-000002"].flatMap((id) => [link(id, "about", "choir"), link(id, "extracted_from", TALK)])]));
}

test.describe("through the built backend", () => {
  test.use({ seed: { into: seed } });

  test("a run's suggestions are decided on the page, and a pair of the graph is settled", async ({ page, openShell, backend, pomade, sandbox, manifest }) => {
    const as = async <T>(args: readonly string[], stdin?: string): Promise<T> => {
      const run = await runCommand(BUILT_COMMAND, ["analysis", ...args], shimEnv(sandbox, manifest.id, await shimHome(sandbox), null), stdin);
      expect(run, args.join(" ")).toMatchObject({ code: 0, stderr: "" });
      return JSON.parse(run.stdout) as T;
    };
    const states = async (): Promise<Suggestions["totals"]> => (await as<Suggestions>(["suggestions"])).totals;
    await apiServed(pomade, () => backend.output());
    await expect.poll(() => pomade.fake.callApi(SESSIONS_GET_METHOD, { id: TALK }).then((found) => (found as { session: Session }).session.record?.status, () => null), { message: backend.output(), timeout: 15_000 }).toBe("finished");
    await pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [TALK], status: "done" });

    const tab = (await openShell(page)).tabFrame("alpha");
    pomade.fake.openAppTab({ projectId: "alpha", route: "analysis/suggestions" });
    await expect(tab.getByTestId("optimize-news")).toHaveText("1 Done session is not analyzed yet: run the analysis first, in Runs", { timeout: 15_000 });
    await expect(tab.getByTestId("optimize-run")).toBeDisabled();
    await readFirst(as);
    await expect(tab.getByTestId("optimize-news")).toHaveText("1 new session");
    await expect(tab.getByTestId("schedule")).toBeDisabled();
    await expect(tab.getByTestId("contradiction")).toContainText("Choir");

    await tab.getByTestId("optimize-run").click();
    await expect(tab.getByTestId("toast-text")).toHaveText("An agent works on it. “Open” shows it.");
    expect(pomade.fake.openedAgentTabs).toEqual([]);
    await tab.getByTestId("optimize-stop").click();
    await expect(tab.getByTestId("optimize-run")).toBeVisible();
    const { run } = await as<RunStarted>(["start", "--stream", "work", "--project", "alpha"]);
    await expect(tab.getByTestId("optimize-news")).toContainText("Reads 1 session");
    const { work } = firstIn(await as<NextPrinted>(["next", "--run", String(run)]));
    const proof = [{ session: TALK, quote: "Every question of the quiz should be read aloud" }];
    const told = ["Read aloud first", "Say what was tried", "Short questions"].map((title) => ({ title, text: `${title}, every time.`, why: "The user said it.", for: "project", strength: "strong", proof }));
    await as(["hand-in", "--work", work], JSON.stringify({ suggestions: told }));
    await as(["end", "--run", String(run)]);

    await expect(tab.getByTestId("suggestion")).toHaveCount(3);
    const first = byTitle(tab, "Read aloud first");
    await first.getByTestId("card-toggle").click();
    await expect(first.getByTestId("card-body")).toContainText("Every question of the quiz should be read aloud");
    await first.getByTestId("accept").click();
    await expect(tab.getByTestId("toast-text")).toHaveText("Accepted. It waits under To apply");
    await byTitle(tab, "Short questions").getByTestId("refuse").click();
    await tab.getByRole("menuitem", { name: "Without a reason" }).click();
    await expect(tab.getByTestId("toast-text")).toHaveText("Refused");
    expect(await states()).toEqual({ new: 1, accepted: 1, applied: 0, refused: 1 });

    await tab.getByTestId("state-accepted").click();
    await tab.getByTestId("apply-all").click();
    await expect(tab.getByTestId("toast-text")).toHaveText("Marked as applied");
    expect(await states()).toMatchObject({ accepted: 0, applied: 1 });
    await tab.getByTestId("toast-undo").click();
    await expect.poll(states).toMatchObject({ accepted: 1, applied: 0 });

    await tab.getByTestId("state-new").click();
    await tab.getByTestId("both-hold").click();
    await expect(tab.getByTestId("toast-text")).toHaveText("Both stay in the graph");
    await tab.getByTestId("toast-undo").click();
    await expect(tab.getByTestId("contradiction")).toHaveCount(1);
    await tab.getByTestId("holds").first().click();
    await expect(tab.getByTestId("toast-text")).toHaveText("The other piece is replaced. It stays in the graph as an old one");
    await expect(tab.getByTestId("contradiction")).toHaveCount(0);
  });
});
