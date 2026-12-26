// The frame of the Analysis screens (docs/modules/analysis/ui.md): the areas of the tab's bar with their pages at every width, the route of each
// page, the number of decisions, the third button of Live now, and the title of a session that began with a paste. Screenshots land in e2e/artifacts/.

import { mkdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { FrameLocator, Page } from "@playwright/test";
import { connectSocket } from "pomade-kit/node";
import type { JsonValue } from "pomade-kit/protocol";
import type { HostClient } from "pomade-kit/sdk";

import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { ANALYSIS_CHANGED_EVENT, ANALYSIS_CONTRADICTIONS_METHOD, ANALYSIS_SETTLE_METHOD } from "../src/shared/analysis-runs.ts";
import { DEFAULT_GRAPH_FOLDER } from "../src/shared/graph-settings.ts";
import { SESSIONS_GET_METHOD } from "../src/shared/sessions.ts";
import { SUGGESTIONS_METHOD, type Suggestions } from "../src/shared/suggestions.ts";
import { apiServed, expect, tabFrameElement, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const ARTIFACTS = fileURLToPath(new URL("./artifacts", import.meta.url));
mkdirSync(ARTIFACTS, { recursive: true });

const PASTED = "0c093000-0000-4000-8000-0000000000f1";
const AT = "2026-11-12T10:00:00.000Z";
const NOTES = "Notes of the choir evening: who sings what";
const PASTE = `<pasted_content id="d113">\n${NOTES}\n</pasted_content id="d113">`;

const signal = (id: string, value: string): object => ({ id, class: "signal", signal_type: "fact", value, confidence: "high", recurrence: 1, sources: ["0c093000-s01:s1"], status: "active" });
const link = (from: string, rel: string, to: string): object => ({ from, to, rel, evidence: null });
const lines = (all: object[]): string => all.map((one) => `${JSON.stringify(one)}\n`).join("");

async function seed(sandbox: Sandbox): Promise<void> {
  const cwd = projectFolder(sandbox, "alpha");
  await claudeSession(sandbox, PASTED, prompt(PASTE, AT, cwd) + answer({ model: "claude-opus-5-6", input: 10, at: AT, cwd, text: "Done." }));
  const folder = join(sandbox.workspace, DEFAULT_GRAPH_FOLDER);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "nodes.jsonl"), lines([{ id: "choir", class: "entity", entity_type: "project", name: "Choir" }, { id: PASTED, class: "entity", entity_type: "session", name: "Session 0c093000 (choir, 2026-11-12)" }, signal("sig-000001", "Nora sings the first voice."), signal("sig-000002", "Nora sings the second voice.")]));
  await writeFile(join(folder, "edges.jsonl"), lines([link("sig-000002", "contradicts", "sig-000001"), ...["sig-000001", "sig-000002"].flatMap((id) => [link(id, "about", "choir"), link(id, "extracted_from", PASTED)])]));
}

async function inBackendsPlace(pomade: FakePomade): Promise<HostClient> {
  const connected = await connectSocket({ env: pomade.env("backend") });
  if (connected.status !== "connected") throw new Error("the spec's backend did not connect");
  return connected.host;
}

const routeOf = (pomade: FakePomade): string | undefined => pomade.fake.appTabs.find((tab) => tab.projectId === "alpha")?.route;
const open = (pomade: FakePomade, route: string): void => void pomade.fake.openAppTab({ projectId: "alpha", route });

test("each area holds its pages and comes back where it was left; the route of each page stands", async ({ page, openShell, pomade }) => {
  const { panel, tabFrame } = await openShell(page);
  await panel.getByTestId("open-sessions").click();
  const tab = tabFrame("alpha");
  const pages = tab.getByRole("group", { name: /pages$/ }).getByRole("button");
  await expect(pages).toHaveText(["Table", "Numbers"]);
  await expect(tab.getByTestId("view-sessions")).toHaveAttribute("aria-current", "true");
  await expect(tab.getByTestId("page-sessions")).toHaveAttribute("aria-current", "page");

  await tab.getByTestId("page-numbers").click();
  await expect(tab.getByRole("heading", { name: "Numbers", exact: true })).toBeVisible();
  await expect(tab.getByTestId("page-scope")).toHaveText("Alpha");
  await expect.poll(() => routeOf(pomade)).toBe("numbers");

  await tab.getByTestId("view-roster").click();
  await expect(pages).toHaveCount(0);
  await expect(tab.getByTestId("view-roster")).toHaveAttribute("aria-current", "page");

  await tab.getByTestId("view-analysis").click();
  await expect(pages).toHaveText(["Suggestions", "Graph", "Runs"]);
  await expect(tab.getByRole("heading", { name: "Suggestions", exact: true })).toBeVisible();
  await expect.poll(() => routeOf(pomade)).toBe("analysis/suggestions");
  for (const name of ["Graph", "Runs"]) {
    await tab.getByTestId(`page-analysis-${name.toLowerCase()}`).click();
    await expect(tab.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(tab.getByTestId("page-scope")).toHaveText("All projects");
    await expect.poll(() => routeOf(pomade)).toBe(`analysis/${name.toLowerCase()}`);
  }

  await tab.getByTestId("view-sessions").click();
  await expect(tab.getByRole("heading", { name: "Numbers", exact: true })).toBeVisible();
  await tab.getByTestId("view-analysis").click();
  await expect(tab.getByRole("heading", { name: "Runs", exact: true })).toBeVisible();
  await expect.poll(() => routeOf(pomade)).toBe("analysis/runs");

  await tabFrameElement(page, "alpha").evaluate((frame: HTMLIFrameElement) => {
    frame.src = frame.src;
  });
  await expect(tab.getByRole("heading", { name: "Runs", exact: true })).toBeVisible();
});

test("a route opens its page, with a target too; one nobody knows falls back", async ({ page, openShell, pomade }) => {
  const tab = (await openShell(page)).tabFrame("alpha");
  const cases: [route: string, page: string, heading: string][] = [
    ["analysis/graph/sig-000001", "page-analysis-graph", "Graph"],
    ["analysis", "page-analysis-suggestions", "Suggestions"],
    ["analysis/runs", "page-analysis-runs", "Runs"],
    ["analysis/nothing", "page-analysis-suggestions", "Suggestions"],
    ["numbers", "page-numbers", "Numbers"],
    ["nothing", "page-sessions", "Sessions"],
  ];
  for (const [route, chosen, heading] of cases) {
    open(pomade, route);
    await expect(tab.getByTestId(chosen), route).toHaveAttribute("aria-current", "page");
    await expect(tab.getByRole("heading", { name: heading, exact: true }), route).toBeVisible();
  }
});

test("Live now's third button opens the Analysis, and a second click focuses it", async ({ page, openShell, pomade }) => {
  const { panel, tabFrame } = await openShell(page);
  await panel.getByTestId("open-analysis").click();
  await expect(tabFrame("alpha").getByRole("heading", { name: "Suggestions", exact: true })).toBeVisible();
  expect(pomade.fake.openedTabs).toEqual([{ kind: "app", projectId: "alpha", route: "analysis/suggestions" }]);
  await panel.getByTestId("open-analysis").click();
  await expect.poll(() => pomade.fake.openedTabs.length).toBe(2);
  await expect(page.locator('iframe[data-surface="tab"]')).toHaveCount(1);
});

test("the number beside Suggestions is what waits for a decision, and follows every change", async ({ page, openShell, pomade }) => {
  const totals = { new: 4, accepted: 9, applied: 0, refused: 0 };
  let pairs = 1;
  const told = (id: string): object => ({ id, type: "fact", text: id, said: null, quote: null, recurrence: 1, entities: [], sessions: [] });
  const host = await inBackendsPlace(pomade);
  await host.api.serve({
    [SUGGESTIONS_METHOD]: () => ({ suggestions: [], totals, waiting: [], unread: { sessions: 0, failed: 0, why: null }, lastRun: null, running: null }) satisfies Suggestions,
    [ANALYSIS_CONTRADICTIONS_METHOD]: () => ({ pairs: Array.from({ length: pairs }, (_, i) => [told(`a${i}`), told(`b${i}`)]) }) as JsonValue,
  });
  try {
    const tab = (await openShell(page)).tabFrame("alpha");
    open(pomade, "analysis/runs");
    const suggestions = tab.getByTestId("page-analysis-suggestions");
    await expect(suggestions).toHaveText("Suggestions5");
    await expect(suggestions).toHaveAttribute("title", "5 wait for your decision");

    totals.new = 0;
    await host.events.publish(ANALYSIS_CHANGED_EVENT, { epoch: "spec", revision: 1 });
    await expect(suggestions).toHaveText("Suggestions1");
    await expect(suggestions).toHaveAttribute("title", "1 waits for your decision");
    pairs = 0;
    await host.events.publish(ANALYSIS_CHANGED_EVENT, { epoch: "spec", revision: 2 });
    await expect(suggestions).toHaveText("Suggestions");
  } finally {
    host.close();
  }
});

test.describe("through the built backend", () => {
  test.use({ seed: { into: seed }, pomadeSeed: { agentTabs: [{ tabId: "paste", projectId: "alpha", agentId: "claude", sessionId: PASTED, state: "working", seen: true }] } });

  test.beforeEach(async ({ pomade, backend }) => {
    await apiServed(pomade, backend.output);
    await expect.poll(() => pomade.fake.callApi(SESSIONS_GET_METHOD, { id: PASTED }).then(() => true, () => false), { message: backend.output(), timeout: 15_000 }).toBe(true);
  });

  test("a contradiction in the graph counts until it is settled", async ({ page, openShell, pomade }) => {
    const tab = (await openShell(page)).tabFrame("alpha");
    open(pomade, "analysis/graph");
    const suggestions = tab.getByTestId("page-analysis-suggestions");
    await expect(suggestions).toHaveText("Suggestions1");
    await pomade.fake.callApi(ANALYSIS_SETTLE_METHOD, { holds: "sig-000002", gives: "sig-000001" });
    await expect(suggestions).toHaveText("Suggestions");
  });

  test("a session that began with a paste is called by what was pasted, and found by it", async ({ page, openShell, pomade }) => {
    const { panel, tabFrame } = await openShell(page);
    await expect(panel.getByTestId("live-row-name")).toHaveText(NOTES);
    const tab = tabFrame("alpha");
    open(pomade, "sessions");
    const row = tab.getByTestId("session-row");
    await expect(row.getByTestId("session-name")).toHaveText(NOTES);
    await tab.getByTestId("search-field").fill("choir evening: who");
    await expect(row.locator("mark")).toHaveText("choir evening: who");
    await tab.getByTestId("search-field").fill("pasted_content");
    await expect(row).toHaveCount(0);

    open(pomade, `sessions/${PASTED}/results`);
    await expect(tab.getByTestId("detail-panel")).toContainText(NOTES);
    await expect(tab.getByTestId("detail-panel")).not.toContainText("pasted_content");
    await expect(tab.getByTestId("session-results")).toHaveAttribute("data-open", "");
  });

  test("the bar fits its pages at every width, and the three buttons the panel", async ({ page, openShell, pomade, backend }) => {
    await page.setViewportSize({ width: 1500, height: 700 });
    const { panel, tabFrame } = await openShell(page);
    const frame = tabFrameElement(page, "alpha");
    const tab = tabFrame("alpha");
    open(pomade, "analysis/suggestions");
    await expect(tab.getByTestId("decisions"), backend.output()).toHaveText("1");
    const at = (width: number | null): Promise<void> =>
      frame.evaluate((el, px) => {
        el.style.width = px === null ? "" : `${px}px`;
      }, width);
    for (const [route, area] of [["sessions", "sessions"], ["roster", "roster"], ["analysis/suggestions", "analysis"]] as const) {
      open(pomade, route);
      await expect(tab.getByTestId(`view-${area}`)).toHaveAttribute("aria-current", /./);
      for (const width of [null, 760, 560, 440]) {
        await at(width);
        await expect.poll(() => tab.getByRole("navigation").evaluate((bar) => bar.scrollWidth - bar.clientWidth), `${route} at ${width ?? "full width"}`).toBe(0);
        // The last area and its pages end before the gear.
        const ends = await tab.getByRole("navigation").evaluate((bar) => [...bar.children].map((child) => child.getBoundingClientRect()).map(({ left, right }) => ({ left, right })));
        expect(ends[0]?.right).toBeLessThanOrEqual(ends[1]?.left ?? 0);
        await frame.screenshot({ path: `${ARTIFACTS}/analysis-bar-${area}-${width ?? "wide"}.png`, animations: "disabled" });
      }
    }
    await expect(tab.getByTestId("decisions")).toBeHidden();
    await at(null);
    await expect(tab.getByTestId("decisions")).toBeVisible();
    await shootPanel(page, panel);
  });
});

/** Live now from a wide panel to the least width Pomade allows; the buttons stand in one row down to 240 px. */
async function shootPanel(page: Page, panel: FrameLocator): Promise<void> {
  const frame = page.getByTestId("panel-frame-agents");
  for (const width of [420, 280, 240, 160]) {
    await frame.evaluate((el, px) => {
      // A panel wider than its place lies over the tab, which would hide its end.
      Object.assign(el.style, { width: `${px}px`, position: "relative", zIndex: "1" });
    }, width);
    const boxes = await panel.getByRole("navigation").getByRole("button").evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ top, right }) => ({ top, right })));
    expect(boxes).toHaveLength(3);
    expect(new Set(boxes.map((box) => box.top)).size === 1, `one row at ${width}`).toBe(width >= 240);
    expect(Math.max(...boxes.map((box) => box.right))).toBeLessThanOrEqual(width);
    await frame.screenshot({ path: `${ARTIFACTS}/analysis-panel-${width}.png`, animations: "disabled" });
  }
}
