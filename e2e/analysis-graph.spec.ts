// The Graph page of the Analysis, over the built backend and a made-up graph: the list with its search, filters and groups, a piece and a topic
// with their neighbors, marking as wrong, and what the page says of a graph it cannot show. Screenshots land in e2e/artifacts/.

import { appendFileSync, mkdirSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { FrameLocator, Locator, Page } from "@playwright/test";
import { connectSocket } from "pomade-kit/node";
import { HostError, type HostClient } from "pomade-kit/sdk";

import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { ANALYSIS_MARK_METHOD, type Mark } from "../src/shared/analysis-runs.ts";
import { GRAPH_CHANGED_EVENT, GRAPH_NODE_METHOD, GRAPH_SEARCH_METHOD, type GraphFound } from "../src/shared/graph-page.ts";
import { DEFAULT_GRAPH_FOLDER } from "../src/shared/graph-settings.ts";
import { SESSIONS_GET_METHOD } from "../src/shared/sessions.ts";
import { apiServed, expect, tabFrameElement, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const ARTIFACTS = fileURLToPath(new URL("./artifacts", import.meta.url));
mkdirSync(ARTIFACTS, { recursive: true });

const MAP = "0c095000-0000-4000-8000-0000000000f1";
const OLD = "0c095000-0000-4000-8000-0000000000f2";
const AT = "2026-11-12T10:00:00.000Z";
/** How many are only about Nora: more than a page, and than a thousand. */
const OF_NORA = 1100;

type Told = Record<string, unknown>;
const pad = (n: number): string => `sig-${String(n).padStart(6, "0")}`;
const signal = (n: number, value: string, more: Told = {}): Told => ({ id: pad(n), class: "signal", signal_type: "fact", value, confidence: "high", recurrence: 1, sources: ["0c095000-s01:s1"], status: "active", ...more });
const entity = (id: string, entity_type: string, name: string): Told => ({ id, class: "entity", entity_type, name });
const link = (from: number | string, rel: string, to: number | string, evidence: string | null = null): Told => ({ from: typeof from === "number" ? pad(from) : from, to: typeof to === "number" ? pad(to) : to, rel, evidence });
const lines = (all: Told[]): string => all.map((one) => `${JSON.stringify(one)}\n`).join("");

const LONG = "Map tiles for the offline map are cut in the browser, because the tile server lets one device have only two hundred tiles in an hour, and a whole city takes about nine hundred of them at the zoom that walkers use.";
const NODES = [
  entity("quizlab", "app", "QuizLab"),
  entity("offline-map", "concept", "Offline map"),
  entity("tiles", "tool", "Tile cutter"),
  entity("nora", "persona", "Nora"),
  entity("omar", "persona", "Omar"),
  entity("kiln", "tool", "Kiln"),
  entity(MAP, "session", "Session 0c095000 (alpha, 2026-11-12)"),
  entity(OLD, "session", "An old talk about maps"),
  signal(1, LONG, { signal_type: "technical", said: "2026-11-12", quote: "Two hundred an hour, then it answers 429. Cut them here.", projects: ["alpha"] }),
  signal(2, "The offline map is loaded whole before the walk begins.", { signal_type: "decision", said: "2026-11-10", quote: "Load all of it before we go out.", projects: ["alpha"], recurrence: 3, why: "Nothing can be fetched down there, and people find that out too late.", refused: ["fetching it on the way: it stays grey for minutes", "a printed one"], once: true }),
  signal(3, "The offline map is loaded piece by piece while walking.", { signal_type: "decision", said: "2026-10-02", projects: ["alpha"], status: "superseded" }),
  signal(4, "Walkers have no network for most of the way.", { signal_type: "insight", said: "2026-11-11", quote: "There is no signal in the valley.", projects: ["alpha", "beta"] }),
  signal(5, "Walkers have a network nearly everywhere.", { said: "2026-11-09", projects: ["beta"] }),
  signal(6, "Nora prefers one button over a menu with two entries.", { signal_type: "preference", confidence: "med", projects: [] }),
  signal(7, "Release notes are written for people, not for git.", { signal_type: "correction" }),
  signal(8, "The lamp in the hall is left on.", {}),
  signal(9, "The tile cutter runs on Windows.", { said: "2026-11-08", projects: ["alpha"], status: "disputed" }),
  ...Array.from({ length: OF_NORA }, (_, i) => signal(100 + i, `Nora read page ${i + 1} of the book.`, { signal_type: i % 4 === 0 ? "idea" : "remark", projects: i % 2 === 0 ? ["beta"] : [] })),
];
const EDGES = [
  ...[1, 2, 4, 5, 9].map((n) => link(n, "extracted_from", MAP)),
  ...[3, 6, 7, 8].map((n) => link(n, "extracted_from", OLD)),
  link(2, "extracted_from", OLD),
  ...[1, 2, 3, 9].map((n) => link(n, "about", "offline-map")),
  link(1, "about", "tiles"),
  link(4, "about", "quizlab"),
  link(5, "about", "quizlab"),
  link(6, "about", "nora"),
  link(7, "about", "quizlab"),
  link(8, "about", OLD),
  link(2, "supersedes", 3),
  link(4, "supports", 2),
  link(5, "contradicts", 4),
  link("offline-map", "part_of", "quizlab", pad(1)),
  link("offline-map", "uses", "tiles", pad(1)),
  ...Array.from({ length: OF_NORA }, (_, i) => [link(100 + i, "about", "nora"), link(100 + i, "extracted_from", OLD)]).flat(),
];

const graphOf = (sandbox: Sandbox): string => join(sandbox.workspace, DEFAULT_GRAPH_FOLDER);
async function seed(sandbox: Sandbox): Promise<void> {
  const cwd = projectFolder(sandbox, "alpha");
  await claudeSession(sandbox, MAP, prompt("Load the map before the walk", AT, cwd) + answer({ model: "claude-opus-5-6", input: 10, at: AT, cwd, text: "Done." }));
  await mkdir(graphOf(sandbox), { recursive: true });
  await writeFile(join(graphOf(sandbox), "nodes.jsonl"), lines(NODES));
  await writeFile(join(graphOf(sandbox), "edges.jsonl"), lines(EDGES));
}

async function inBackendsPlace(pomade: FakePomade): Promise<HostClient> {
  const connected = await connectSocket({ env: pomade.env("backend") });
  if (connected.status !== "connected") throw new Error("the spec's backend did not connect");
  return connected.host;
}

const routeOf = (pomade: FakePomade): string | undefined => pomade.fake.appTabs.find((tab) => tab.projectId === "alpha")?.route;
const go = (pomade: FakePomade, route: string): void => void pomade.fake.openAppTab({ projectId: "alpha", route });

const rows = (tab: FrameLocator): Locator => tab.getByTestId("piece-row");
const rowOf = (tab: FrameLocator, n: number): Locator => tab.locator(`[data-testid="piece-row"][data-id="${pad(n)}"]`);
const node = (tab: FrameLocator): Locator => tab.getByTestId("node");
async function pick(tab: FrameLocator, filter: string, option: string): Promise<void> {
  await tab.getByTestId(`filter-${filter}`).click();
  await tab.getByRole("menuitemradio", { name: option }).or(tab.getByRole("menuitemcheckbox", { name: option })).or(tab.getByRole("menuitem", { name: option })).first().click();
}

test.describe("a graph", () => {
  test.use({ seed: { into: seed } });
  let tab: FrameLocator;

  test.beforeEach(async ({ page, openShell, pomade, backend }) => {
    await apiServed(pomade, backend.output);
    await expect.poll(() => pomade.fake.callApi(SESSIONS_GET_METHOD, { id: MAP }).then(() => true, () => false), { message: backend.output(), timeout: 15_000 }).toBe(true);
    await page.setViewportSize({ width: 1500, height: 900 });
    tab = (await openShell(page)).tabFrame("alpha");
    go(pomade, "analysis/graph");
    await expect(rows(tab).first()).toBeVisible();
  });

  test("is one list, newest change first, that says which folder it is of and grows as it is scrolled", async ({ pomade }) => {
    await expect(tab.getByTestId("graph-folder")).toContainText(`${NODES.filter((one) => one.class === "signal").length.toLocaleString("en-US")} pieces`);
    await expect(tab.getByTestId("graph-folder").locator("code")).toHaveText(`${DEFAULT_GRAPH_FOLDER}/`);
    await expect(tab.getByTestId("list-head")).toHaveText(/^Added or changed last1,108$/);
    // All changed on the day of the session, the last one in the graph first.
    await expect(rows(tab).first()).toHaveAttribute("data-id", pad(5));
    await expect(rows(tab).first()).toContainText("Load the map before the walk");
    await expect(rowOf(tab, 9)).toHaveCount(0);
    await expect(rows(tab)).toHaveCount(50);
    await tab.getByTestId("graph-list").evaluate((list) => list.scrollTo(0, list.scrollHeight));
    await expect(rows(tab)).toHaveCount(100);
    // The first ones stand where they stood.
    await expect(rows(tab).first()).toHaveAttribute("data-id", pad(5));

    await tab.getByTestId("graph-folder").click();
    await expect.poll(() => routeOf(pomade)).toBe("settings");
  });

  test("is searched by words and by a topic, and filtered; the filters are kept while a session is read", async ({ pomade }) => {
    await tab.getByTestId("graph-search").fill("offline map");
    await expect(tab.getByTestId("topic-row")).toContainText(["Offline map"]);
    await expect(tab.getByTestId("topic-row").first()).toContainText("Topic · 3 pieces".replace(" · ", ""));
    await expect(rows(tab)).toHaveCount(3);
    await expect(rowOf(tab, 2).locator("mark").first()).toHaveText(/offline/i);
    await expect(rowOf(tab, 3)).toContainText("Replaced");
    await expect(tab.getByTestId("list-head")).toHaveText("Found4");

    await pick(tab, "type", "Decision");
    await expect(rows(tab)).toHaveCount(2);
    await pick(tab, "project", "alpha");
    await expect(rows(tab)).toHaveCount(2);
    await rowOf(tab, 2).click();
    await node(tab).getByTestId("session-link").first().click();
    await expect.poll(() => routeOf(pomade)).toMatch(new RegExp(`^sessions/${MAP}`));
    go(pomade, "analysis/graph");
    await expect(tab.getByTestId("graph-search")).toHaveValue("offline map");
    await expect(rows(tab)).toHaveCount(2);

    await tab.getByTestId("graph-clear").click();
    await expect(tab.getByTestId("list-head")).toContainText("Added or changed last");
    await pick(tab, "period", "No date");
    await tab.getByTestId("graph-search").fill("lamp");
    await expect(rowOf(tab, 8)).toBeVisible();
    await expect(rowOf(tab, 8)).toContainText("No date");
    await expect(rowOf(tab, 8)).toContainText("no project");
    await tab.getByTestId("graph-search").fill("offline map");
    await expect(rows(tab)).toHaveCount(0);

    await tab.getByTestId("graph-clear").click();
    await tab.getByTestId("graph-search").fill("printed");
    await expect(rows(tab)).toHaveCount(1);
    await expect(rowOf(tab, 2)).toBeVisible();
    await tab.getByTestId("graph-search").fill("zebra");
    await expect(tab.getByTestId("graph-nothing")).toHaveText("Nothing in the graph matches.");
    await tab.getByTestId("graph-search").press("Escape");
    await expect(tab.getByTestId("graph-search")).toHaveValue("");
    await expect(rows(tab).first()).toBeVisible();
  });

  test("gives all of a person, however many, through the filters", async ({ pomade }) => {
    const found = (await pomade.fake.callApi(GRAPH_SEARCH_METHOD, { topic: "nora" })) as unknown as GraphFound;
    expect(found.total).toBe(OF_NORA + 1);
    await tab.getByTestId("graph-search").fill("Nora");
    await tab.getByTestId("topic-row").click();
    await expect(tab.getByTestId("node-text")).toHaveText("Nora");
    await expect(tab.getByTestId("node-sum")).toHaveText("1,101 pieces: 1 preference, 275 ideas, 825 remarks");
    const about = tab.getByTestId("about-row");
    await expect(about).toHaveCount(50);
    for (let more = 100; more <= 200; more += 50) {
      await node(tab).evaluate((panel) => panel.scrollTo(0, panel.scrollHeight));
      await expect.poll(() => about.count()).toBeGreaterThanOrEqual(more);
    }
    await pick(tab, "type", "Preference");
    await expect(about).toHaveCount(1);
    await expect(node(tab)).toContainText("All about it that fits the filters, the latest first");
  });

  test("stands in groups by session and by project", async () => {
    await tab.getByTestId("graph-search").fill("map");
    await expect(rows(tab)).toHaveCount(4);
    await pick(tab, "group", "Session");
    await expect(tab.getByTestId("filter-group")).toHaveText("By session");
    const groups = tab.getByTestId("group");
    await expect(groups).toHaveCount(2);
    await expect(groups.nth(1).getByRole("button", { name: "Load the map before the walk", exact: true })).toBeVisible();
    // The app does not know this one, so there is nothing to open.
    await expect(groups.filter({ hasText: "loaded piece by piece" }).getByTestId("list-head")).toContainText("An old talk about maps");
    await expect(groups.filter({ hasText: "loaded piece by piece" }).getByTestId("list-head").getByRole("button")).toHaveCount(0);
    await tab.getByTestId("graph-clear").click();
    await tab.getByTestId("graph-search").fill("walkers");
    await pick(tab, "group", "Project");
    // One of them holds for both projects and stands in both.
    await expect(rowOf(tab, 4)).toHaveCount(2);
    await expect(tab.getByTestId("group").getByTestId("list-head")).toHaveText(["Beta2", "Alpha2"]);
    await pick(tab, "group", "None");
    await expect(rowOf(tab, 4)).toHaveCount(1);
  });

  test("shows what is linked to nothing, alone and with the search", async () => {
    const orphans = tab.getByTestId("filter-orphans");
    await expect(orphans).toHaveAttribute("title", /own session does not count/);
    await orphans.click();
    await expect(orphans).toHaveAttribute("aria-pressed", "true");
    await expect(tab.getByTestId("list-head")).toHaveText("Orphans3");
    // Linked to one person alone is linked.
    await expect(rows(tab)).toHaveCount(1);
    await expect(rows(tab)).toHaveAttribute("data-id", pad(8));
    await expect(tab.getByTestId("topic-row")).toHaveText([/Kiln/, /Omar/]);
    await tab.getByTestId("graph-search").fill("kil");
    await expect(rows(tab)).toHaveCount(0);
    await expect(tab.getByTestId("topic-row")).toHaveCount(1);
    await tab.getByTestId("topic-row").click();
    await expect(node(tab)).toContainText("No piece is about it directly.");
  });

  test("opens a piece with all that is known of it, and walks to its neighbors and back", async ({ pomade }) => {
    await rowOf(tab, 2).click();
    await expect.poll(() => routeOf(pomade)).toBe(`analysis/graph/${pad(2)}`);
    await expect(rowOf(tab, 2)).toHaveAttribute("aria-current", "true");
    await expect(tab.getByTestId("node-type")).toHaveText("Decision");
    await expect(node(tab)).toContainText("“Load all of it before we go out.”");
    await expect(node(tab).getByTestId("grounds").locator("p")).toHaveText(["Why: Nothing can be fetched down there, and people find that out too late.", "Refused: fetching it on the way: it stays grey for minutes", "Refused: a printed one", "For one occasion only"]);
    await node(tab).screenshot({ path: join(ARTIFACTS, "graph-grounds.png") });
    await expect(tab.getByTestId("node-facts")).toContainText("Load the map before the walk");
    await tab.getByTestId("node-more").click();
    await expect(tab.getByTestId("node-details")).toContainText("Sure of itHigh");
    await expect(tab.getByTestId("node-details")).toContainText("An old talk about maps");
    await expect(tab.getByTestId("node-details")).toContainText("piece by piece while walking");
    await expect(tab.getByTestId("walk-back")).toHaveCount(0);

    const neighbor = (id: string): Locator => tab.locator(`[data-testid="neighbor"][data-id="${id}"]`);
    await expect(neighbor(pad(3))).toContainText("replaces");
    await expect(neighbor(pad(4))).toContainText("supported by");
    await neighbor(pad(4)).click();
    await expect.poll(() => routeOf(pomade)).toBe(`analysis/graph/${pad(4)}`);
    await expect(neighbor(pad(5))).toHaveAttribute("data-tone", "warning");
    await expect(tab.getByTestId("node-type")).toContainText("Contradicts one");
    await neighbor("quizlab").click();
    await expect(tab.getByTestId("node-text")).toHaveText("QuizLab");
    await expect(neighbor("offline-map")).toContainText("its part");
    await tab.getByTestId("walk-back").click();
    await expect(node(tab)).toHaveAttribute("data-id", pad(4));
    await tab.getByTestId("walk-back").click();
    await expect(node(tab)).toHaveAttribute("data-id", pad(2));
    await expect(tab.getByTestId("walk-back")).toHaveCount(0);
    await tab.getByTestId("node-close").click();
    await expect(node(tab)).toHaveCount(0);
    await expect.poll(() => routeOf(pomade)).toBe("analysis/graph");
    await expect(rowOf(tab, 2)).toBeFocused();
  });

  test("shows what a piece lacks as missing, and a node that is gone as gone", async ({ pomade }) => {
    go(pomade, `analysis/graph/${pad(8)}`);
    await expect(node(tab)).toContainText("No quote");
    await expect(node(tab).getByTestId("grounds")).toHaveCount(0);
    await expect(tab.getByTestId("node-facts")).toContainText("No date");
    await expect(tab.getByTestId("node-facts")).toContainText("No project");
    go(pomade, "analysis/graph/nobody");
    await expect(tab.getByTestId("node-missing")).toHaveText("The graph does not have this any more.");
  });

  test("lets a piece be marked as wrong with a note, and takes it back", async ({ pomade }) => {
    await rowOf(tab, 4).click();
    await tab.getByTestId("mark-wrong").click();
    await expect(tab.getByTestId("wrong-text")).toBeFocused();
    await tab.getByTestId("wrong-text").press("Escape");
    await expect(tab.getByTestId("wrong-text")).toHaveCount(0);
    await expect(node(tab)).toBeVisible();
    await tab.getByTestId("mark-wrong").click();
    await tab.getByTestId("wrong-text").fill("Only in the valley");
    await tab.getByTestId("wrong-text").press("Enter");
    await expect(tab.getByTestId("wrong-note")).toContainText("Marked as wrong: Only in the valley");
    await expect(tab.getByTestId("toast")).toContainText("Marked as wrong. Search leaves it out now, for agents too");
    await expect(rowOf(tab, 4)).toHaveCount(0);

    await tab.getByTestId("filter-wrong").click();
    await expect(tab.getByTestId("list-head")).toHaveText("Marked as wrong2");
    await expect(rowOf(tab, 4)).toContainText("Wrong");
    await expect(rowOf(tab, 9)).toBeVisible();
    await tab.getByTestId("wrong-undo").click();
    await expect(tab.getByTestId("wrong-note")).toHaveCount(0);
    await expect(rowOf(tab, 4)).toHaveCount(0);
    const found = (await pomade.fake.callApi(GRAPH_SEARCH_METHOD, { text: "valley" })) as unknown as GraphFound;
    expect(found.items.map(({ id }) => id)).toContain(pad(4));
  });

  test("goes by the keyboard alone", async ({ page, pomade }) => {
    await tab.getByTestId("graph-list").evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await rows(tab).first().focus();
    await page.keyboard.press("/");
    await expect(tab.getByTestId("graph-search")).toBeFocused();
    // The arrows go through the menu of the empty field as long as it is open.
    await expect(tab.getByTestId("search-menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => routeOf(pomade)).toBe(`analysis/graph/${pad(5)}`);
    await expect(rows(tab).first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(rows(tab).nth(1)).toBeFocused();
    await expect(rows(tab).nth(1)).toHaveAttribute("aria-current", "true");
    await page.keyboard.press("ArrowUp");
    await expect(node(tab)).toHaveAttribute("data-id", pad(5));
    await page.keyboard.press("Escape");
    await expect(node(tab)).toHaveCount(0);
    await expect(rows(tab).first()).toBeFocused();
  });

  test("follows another program's change without losing place, focus or the open piece", async ({ sandbox }) => {
    await tab.getByTestId("graph-list").evaluate((list) => list.scrollTo(0, 1200));
    const row = rows(tab).nth(22);
    await row.click();
    const id = await row.getAttribute("data-id");
    const opened = tab.locator(`[data-testid="piece-row"][data-id="${id}"]`);
    await expect(node(tab)).toHaveAttribute("data-id", id ?? "");
    const before = (await opened.boundingBox())?.y;
    appendFileSync(join(graphOf(sandbox), "nodes.jsonl"), lines([entity("oboe", "tool", "Oboe")]));
    appendFileSync(join(graphOf(sandbox), "nodes.jsonl"), lines([signal(9000, "The oboe is tuned first.")]));
    appendFileSync(join(graphOf(sandbox), "edges.jsonl"), lines([link(9000, "about", "oboe"), link(9000, "extracted_from", OLD)]));
    await expect(tab.getByTestId("graph-folder")).toContainText("1,110 pieces", { timeout: 15_000 });
    await expect.poll(async () => (await opened.boundingBox())?.y).toBe(before);
    await expect(node(tab)).toHaveAttribute("data-id", id ?? "");
    await expect(opened).toBeFocused();
  });

  test("fits every width", async ({ page, pomade }) => {
    const frame = tabFrameElement(page, "alpha");
    const shoot = async (name: string): Promise<void> => {
      await page.mouse.move(0, 0);
      await expect(tab.getByTestId("toast")).toHaveCount(0);
      await frame.screenshot({ path: `${ARTIFACTS}/analysis-graph-${name}.png`, animations: "disabled" });
    };
    const states: [name: string, ready: () => Promise<void>][] = [
      ["list", async () => {}],
      ["piece", async () => { go(pomade, `analysis/graph/${pad(2)}`); await expect(node(tab)).toHaveAttribute("data-id", pad(2)); }],
      ["long", async () => { go(pomade, `analysis/graph/${pad(1)}`); await expect(node(tab)).toHaveAttribute("data-id", pad(1)); }],
      ["contradicts", async () => { go(pomade, `analysis/graph/${pad(4)}`); await expect(node(tab)).toHaveAttribute("data-id", pad(4)); }],
      ["missing", async () => { go(pomade, `analysis/graph/${pad(8)}`); await expect(node(tab)).toHaveAttribute("data-id", pad(8)); }],
      ["topic", async () => { go(pomade, "analysis/graph/offline-map"); await expect(tab.getByTestId("about-row")).toHaveCount(3); }],
      ["wrong", async () => { go(pomade, `analysis/graph/${pad(9)}`); await expect(tab.getByTestId("wrong-note")).toBeVisible(); }],
      ["search", async () => { go(pomade, "analysis/graph"); await tab.getByTestId("graph-search").fill("map"); await expect(tab.getByTestId("list-head")).toContainText("Found"); }],
      ["by-project", async () => { await pick(tab, "group", "Project"); await expect(tab.getByTestId("group").first()).toBeVisible(); }],
      ["by-session", async () => { await pick(tab, "group", "Session"); await expect(tab.getByTestId("group").first()).toContainText("An old talk about maps"); }],
      ["orphans", async () => { await tab.getByTestId("graph-clear").click(); await pick(tab, "group", "None"); await tab.getByTestId("filter-orphans").click(); await expect(tab.getByTestId("list-head")).toContainText("Orphans"); }],
    ];
    for (const [name, ready] of states) {
      await frame.evaluate((el: HTMLElement) => void (el.style.width = ""));
      await ready();
      for (const width of [null, 760, 560, 440]) {
        await frame.evaluate((el, px) => void (el.style.width = px === null ? "" : `${px}px`), width);
        await expect.poll(() => tab.getByTestId("graph").evaluate((of) => of.scrollWidth - of.clientWidth), `${name} at ${width ?? "full width"}`).toBe(0);
        const cut = await tab.getByTestId("graph").evaluate((of) => [...of.querySelectorAll("button:has(> [data-part='label'])")].filter((one) => one.getBoundingClientRect().right > of.getBoundingClientRect().right).length);
        expect(cut, `${name} at ${width ?? "full width"}`).toBe(0);
        await shoot(`${name}-${width ?? "wide"}`);
      }
    }
    // One at a time where there is no room for two.
    go(pomade, `analysis/graph/${pad(2)}`);
    await expect(node(tab)).toBeVisible();
    await expect(tab.getByTestId("graph-list")).toBeHidden();
    await tab.getByTestId("to-list").click();
    await expect(tab.getByTestId("graph-list")).toBeVisible();
    await expect(tab.getByTestId("filter-wrong")).toHaveAccessibleName("Wrong");
  });
});

test.describe("a graph that cannot be shown", () => {
  const shows = async (page: Page, openShell: (page: Page) => Promise<{ tabFrame(id: string): FrameLocator }>, pomade: FakePomade): Promise<FrameLocator> => {
    await page.setViewportSize({ width: 1200, height: 700 });
    const tab = (await openShell(page)).tabFrame("alpha");
    go(pomade, "analysis/graph");
    return tab;
  };

  test("a folder with other things in it is refused with the reason, and the way to Settings", async ({ page, openShell, pomade, backend, sandbox }) => {
    await mkdir(graphOf(sandbox), { recursive: true });
    await writeFile(join(graphOf(sandbox), "letter.txt"), "Dear Nora");
    await apiServed(pomade, backend.output);
    const tab = await shows(page, openShell, pomade);
    await expect(tab.getByTestId("graph-refused")).toContainText("This folder cannot be used");
    await expect(tab.getByTestId("graph-refused")).toContainText("The app reads and writes nothing there.");
    await expect(tab.getByTestId("graph-folder")).toHaveAttribute("data-bad", "");
    await tabFrameElement(page, "alpha").screenshot({ path: `${ARTIFACTS}/analysis-graph-refused.png` });
    await tab.getByTestId("graph-settings").click();
    await expect.poll(() => routeOf(pomade)).toBe("settings");
  });

  test("one that is still empty says what comes there", async ({ page, openShell, pomade, backend, sandbox }) => {
    await rm(graphOf(sandbox), { recursive: true, force: true });
    await apiServed(pomade, backend.output);
    const tab = await shows(page, openShell, pomade);
    await expect(tab.getByTestId("graph-empty")).toContainText("The graph is empty");
    await tabFrameElement(page, "alpha").screenshot({ path: `${ARTIFACTS}/analysis-graph-empty.png` });
    await tab.getByTestId("graph-runs").click();
    await expect.poll(() => routeOf(pomade)).toBe("analysis/runs");
  });

  test("with no backend it says so", async ({ page, openShell, pomade }) => {
    const tab = await shows(page, openShell, pomade);
    await expect(tab.getByTestId("graph")).toContainText(/graph/i);
    await expect(tab.getByTestId("graph-search")).toHaveCount(0);
  });
});

test("a mark that is refused is told and goes back; one that is taken holds while the graph has it and the app does not yet", async ({ page, openShell, pomade }) => {
  const host = await inBackendsPlace(pomade);
  const row = { id: pad(1), text: "The oboe is tuned first.", type: "fact", date: null, dateFrom: null, why: null, refused: [], once: false, projects: null, status: "active", session: null, sessionCount: 0, topics: [], contradicts: false, outcome: null, change: { what: "added", at: null, atFrom: null }, matches: { text: [], quote: [] }, group: null };
  const seen = { folder: { path: "/Users/me/Graphs/Main", shown: "Graphs/Main" }, state: "ready", problem: null, signals: 1, entities: 0, links: 0, startedOver: false, databaseProblem: null, next: null };
  let node = { kind: "signal", ...row, quote: null, note: null, vaultRef: null, confidence: "high", recurrence: 1, sessions: [], replaces: [], replacedBy: [], mark: null as Mark | null };
  const none = { items: [], more: 0 };
  let asked = 0;
  let marking = (): Promise<unknown> => Promise.reject(new HostError("io-error", "The graph is being changed by another program."));
  await host.api.serve({
    [GRAPH_SEARCH_METHOD]: () => ({ ...seen, topic: null, topics: [], topicsTotal: 0, sessions: [], sessionsTotal: 0, items: [row], total: 1, groups: [], leftOut: { replaced: 0, disputed: 0 }, choices: { projects: [], types: [{ type: "fact", signals: 1 }] } }) as never,
    [GRAPH_NODE_METHOD]: () => ({ ...seen, node: ((asked += 1), node), neighbours: { linked: none, topics: none, alike: none, latest: none, links: [] } }) as never,
    [ANALYSIS_MARK_METHOD]: () => marking() as never,
  });
  try {
    const tab = (await openShell(page)).tabFrame("alpha");
    go(pomade, "analysis/graph");
    await rows(tab).click();
    await tab.getByTestId("mark-wrong").click();
    await tab.getByTestId("wrong-save").click();
    await expect(tab.getByTestId("toast")).toContainText("It was not marked. The graph is being changed by another program.");
    await expect(tab.getByTestId("wrong-note")).toHaveCount(0);
    await expect(tab.getByTestId("mark-wrong")).toBeFocused();

    /** Every note that shows, so that one that goes for a moment is seen. */
    const notes = await tab.getByTestId("node").evaluateHandle((panel) => {
      const seen: (string | null)[] = [];
      new MutationObserver(() => {
        const now = panel.querySelector('[data-testid="wrong-note"] span')?.textContent ?? null;
        if (now !== seen.at(-1)) seen.push(now);
      }).observe(panel, { childList: true, subtree: true, characterData: true });
      return seen;
    });
    marking = async () => {
      node = { ...node, status: "disputed" };
      const before = asked;
      await host.events.publish(GRAPH_CHANGED_EVENT, { epoch: "spec", revision: 2 });
      await expect.poll(() => asked).toBeGreaterThan(before);
      await new Promise((done) => setTimeout(done, 100));
      const mark = { note: "Only in the valley", markedAt: AT };
      node = { ...node, mark };
      return { mark, signal: node.id, status: node.status };
    };
    await tab.getByTestId("mark-wrong").click();
    await tab.getByTestId("wrong-text").fill("Only in the valley");
    await tab.getByTestId("wrong-text").press("Enter");
    await expect(tab.getByTestId("toast")).toContainText("Marked as wrong. Search leaves it out now, for agents too");
    await expect(tab.getByTestId("wrong-undo")).toBeFocused();
    expect(await notes.jsonValue()).toEqual([null, "Marked as wrong: Only in the valley Undo"]);
  } finally {
    host.close();
  }
});
