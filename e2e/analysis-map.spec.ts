// The map of the graph on the Graph page, over the built backend and a made-up graph, in the app's sandboxed frame. What is drawn is asked of the
// map itself (`MapCanvas.mapView`): how it stands and where a thing is in the window. Screenshots land in e2e/artifacts/.

import { mkdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { FrameLocator, Locator, Page } from "@playwright/test";
import { connectSocket } from "pomade-kit/node";
import { HostError, type HostClient } from "pomade-kit/sdk";

import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { madeUpLines } from "../src/backend/analysis/graph/map/test-graph.ts";
import { GRAPH_MAP_METHOD, SETTINGS_GRAPH_MAP_METHOD, SETTINGS_SET_GRAPH_MAP_METHOD, type GraphMapSettings, type SetGraphMapParams } from "../src/shared/graph-map.ts";
import { GRAPH_SEARCH_METHOD } from "../src/shared/graph-page.ts";
import { DEFAULT_GRAPH_FOLDER } from "../src/shared/graph-settings.ts";
import type { MapCanvas, MapView } from "../src/ui/analysis/graph-map/drawing/MapView.ts";
import { apiServed, expect, tabFrameElement, test } from "./fixtures.ts";

const ARTIFACTS = fileURLToPath(new URL("./artifacts", import.meta.url));
mkdirSync(ARTIFACTS, { recursive: true });

/** The test's browser draws without a graphics card: seconds here are tenths of one on a screen, and more on a computer that is busy. */
test.describe.configure({ timeout: 120_000 });
const DRAWN = { timeout: 45_000 };

const LARGEST = "tool-14";
const PIECE = "sig-000100";
const QUOTE = "Keep the swallows on the first page.";
/** Pieces and topics that are linked to nothing. */
const ORPHANS = 17;

const text = (all: readonly object[]): string => all.map((one) => `${JSON.stringify(one)}\n`).join("");
const folderOf = (sandbox: Sandbox): string => join(sandbox.workspace, DEFAULT_GRAPH_FOLDER);
async function put(sandbox: Sandbox, nodes: readonly object[], edges: readonly object[]): Promise<void> {
  await mkdir(folderOf(sandbox), { recursive: true });
  await writeFile(join(folderOf(sandbox), "nodes.jsonl"), text(nodes));
  await writeFile(join(folderOf(sandbox), "edges.jsonl"), text(edges));
}
const MADE = madeUpLines({ pieces: 600, topics: 40 });
const NODES = MADE.nodes.map((node) => ("id" in node && node.id === PIECE ? { ...node, value: "The swallows stay on the first page.", quote: QUOTE } : node));
const seed = (sandbox: Sandbox): Promise<void> => put(sandbox, NODES, MADE.edges);

const go = (pomade: FakePomade, route: string): void => void pomade.fake.openAppTab({ projectId: "alpha", route });
const canvas = (tab: FrameLocator): Locator => tab.getByTestId("map-canvas");
type State = MapView["state"];
const stateOf = (tab: FrameLocator): Promise<State> =>
  canvas(tab).evaluate((element: MapCanvas) => {
    if (element.mapView === undefined) throw new Error("no map on the canvas");
    return element.mapView.state;
  });
/** Until the map is drawn and rests. */
async function rests(tab: FrameLocator): Promise<State> {
  let before = -1;
  await expect
    .poll(
      async () => {
        const { pictures, map, gliding } = await stateOf(tab);
        const still = map !== null && !gliding && pictures === before;
        before = pictures;
        return still;
      },
      { intervals: [250], ...DRAWN },
    )
    .toBe(true);
  return stateOf(tab);
}
/** Where a named thing is in the window now; `null`: the map does not show it. */
const whereIs = (tab: FrameLocator, id: string): Promise<{ x: number; y: number } | null> => canvas(tab).evaluate((element: MapCanvas, one) => element.mapView?.whereIs(one) ?? null, id);
function sure<T>(one: T | null, what: string): T {
  if (one === null) throw new Error(`there is no ${what}`);
  return one;
}
async function clickOn(tab: FrameLocator, id: string): Promise<void> {
  await canvas(tab).click({ position: sure(await whereIs(tab, id), id) });
}
/** The first place, row by row, where the map has one of these under the pointer. */
const findA = (tab: FrameLocator, kind: "tie" | "link"): Promise<{ x: number; y: number } | null> =>
  canvas(tab).evaluate((element: MapCanvas, kind) => {
    const { width, height } = element.getBoundingClientRect();
    for (let y = 60; y < height - 100; y += 5) for (let x = 60; x < width - 420; x += 5) if (element.mapView?.hitAt({ x, y })?.is === kind) return { x, y };
    return null;
  }, kind);
/** The app's backend, played by the spec. */
async function inBackendsPlace(pomade: FakePomade): Promise<HostClient> {
  const connected = await connectSocket({ env: pomade.env("backend") });
  if (connected.status !== "connected") throw new Error("the spec's backend did not connect");
  return connected.host;
}
async function search(tab: FrameLocator, query: string, id: string): Promise<void> {
  await tab.getByTestId("map-search").fill(query);
  await tab.locator(`[data-testid="found-row"][data-id="${id}"]`).click();
}
const card = (tab: FrameLocator): Locator => tab.getByTestId("map-card");
const settingsOf = async (pomade: FakePomade): Promise<GraphMapSettings> => (await pomade.fake.callApi(SETTINGS_GRAPH_MAP_METHOD, {} as never)) as GraphMapSettings;
const setTo = (pomade: FakePomade, params: SetGraphMapParams): Promise<unknown> => pomade.fake.callApi(SETTINGS_SET_GRAPH_MAP_METHOD, params as never);
const shot = (page: Page, name: string): Promise<unknown> => tabFrameElement(page, "alpha").screenshot({ path: join(ARTIFACTS, `analysis-map-${name}.png`) });

test.describe("the map", () => {
  test.use({ seed: { into: seed }, viewport: { width: 1484, height: 860 } });
  let tab: FrameLocator;
  let problems: string[];

  test.beforeEach(async ({ page, openShell, pomade, backend }) => {
    problems = [];
    page.on("pageerror", (err) => problems.push(err.message));
    await apiServed(pomade, () => backend.output());
    tab = (await openShell(page)).tabFrame("alpha");
    go(pomade, "analysis/graph");
    await tab.getByTestId("view-map").click();
    await rests(tab);
  });

  test.afterEach(() => expect(problems).toEqual([]));

  test("is one of the page's two views, and is found again where it was left", async ({ page, pomade }) => {
    expect(await stateOf(tab)).toMatchObject({ look: "ink" });
    expect((await stateOf(tab)).areas).toBeGreaterThan(5);
    await expect(canvas(tab)).toHaveAccessibleName(/Map of the graph.*list/u);
    await shot(page, "first");

    await canvas(tab).focus();
    await page.keyboard.press("+");
    await page.keyboard.press("+");
    await page.keyboard.press("ArrowRight");
    const left = await rests(tab);
    expect(left.depth).toBeGreaterThan(1.2);
    const place = await whereIs(tab, LARGEST);

    go(pomade, "analysis/runs");
    await expect(canvas(tab)).toHaveCount(0);
    go(pomade, "analysis/graph");
    const back = await rests(tab);
    expect(back.depth).toBeCloseTo(left.depth, 3);
    const again = await whereIs(tab, LARGEST);
    expect(again?.x).toBeCloseTo(place?.x ?? NaN, 0);
    expect(again?.y).toBeCloseTo(place?.y ?? NaN, 0);

    await canvas(tab).focus();
    await page.keyboard.press("0");
    expect((await rests(tab)).depth).toBeCloseTo(0, 2);

    await tab.getByTestId("view-list").click();
    await expect(tab.getByTestId("piece-row").first()).toBeVisible();
    await expect(canvas(tab)).toHaveCount(0);
  });

  test("follows the wheel, a pinch, a drag and a double click", async ({ page }) => {
    const box = sure(await canvas(tab).boundingBox(), "canvas");
    const at = { x: box.x + box.width * 0.4, y: box.y + box.height * 0.4 };
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, -240);
    const near = await rests(tab);
    expect(near.depth).toBeGreaterThan(0.3);
    // A trackpad's pinch comes as a wheel with Ctrl.
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -60);
    await page.keyboard.up("Control");
    const nearer = await rests(tab);
    expect(nearer.depth).toBeGreaterThan(near.depth + 0.3);

    const before = await canvas(tab).evaluate((element: MapCanvas) => element.mapView?.camera.x ?? 0);
    await page.mouse.down();
    await page.mouse.move(at.x - 80, at.y, { steps: 4 });
    await page.mouse.move(at.x - 160, at.y, { steps: 4 });
    await page.mouse.up();
    expect((await rests(tab)).depth).toBeCloseTo(nearer.depth, 2);
    expect(await canvas(tab).evaluate((element: MapCanvas) => element.mapView?.camera.x ?? 0)).toBeGreaterThan(before);
    await expect(card(tab)).toHaveCount(0);

    await page.mouse.dblclick(at.x, at.y);
    expect((await rests(tab)).depth).toBeGreaterThan(nearer.depth + 0.8);
  });

  test("opens a card on a click, and closes it with Esc", async ({ page }) => {
    await clickOn(tab, LARGEST);
    await expect(card(tab)).toHaveAttribute("data-id", LARGEST);
    await expect(card(tab)).toContainText("The tool 14");
    await expect(tab.getByTestId("map-card-sum")).toContainText("pieces");
    // A click never zooms.
    expect((await rests(tab)).depth).toBeCloseTo(0, 2);
    await shot(page, "card");

    await tab.getByTestId("map-zoom-in").click();
    expect((await rests(tab)).depth).toBeGreaterThan(0.8);
    await tab.getByTestId("map-card-row").first().click();
    await expect(tab.getByTestId("map-card-text")).toBeVisible();
    await tab.getByTestId("map-card-area").click();
    await expect(card(tab)).not.toHaveAttribute("data-id", /^sig-/u);
    await page.keyboard.press("Escape");
    await expect(card(tab)).toHaveCount(0);
  });

  test("shows a link and what two areas share", async ({ page }) => {
    await canvas(tab).click({ position: sure(await findA(tab, "tie"), "strand") });
    await expect(tab.getByTestId("map-card-sum")).toContainText("linked to both");
    await expect(tab.getByTestId("map-card-row").first()).toBeVisible();
    await page.keyboard.press("Escape");

    await search(tab, "swallows", PIECE);
    await rests(tab);
    await canvas(tab).click({ position: sure(await findA(tab, "link"), "link") });
    await expect(tab.getByTestId("map-link-words")).toHaveText(/^[a-z ]+$/u);
  });

  test("goes to what is searched for, and to the list and back", async ({ page, pomade }) => {
    await canvas(tab).focus();
    await page.keyboard.press("/");
    await expect(tab.getByTestId("map-search")).toBeFocused();
    await page.keyboard.type("swallows");
    await expect(tab.getByTestId("found-row")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(card(tab)).toHaveAttribute("data-id", PIECE);
    await expect(card(tab)).toContainText(QUOTE);
    expect((await rests(tab)).depth).toBeGreaterThan(2);
    const at = await whereIs(tab, PIECE);
    const width = (await canvas(tab).boundingBox())?.width ?? 0;
    expect(at?.x).toBeGreaterThan(0);
    // The card does not cover it.
    expect(at?.x).toBeLessThan(width - 344);
    await shot(page, "piece");

    await tab.getByTestId("map-to-list").click();
    await expect(tab.getByTestId("node")).toContainText(QUOTE);
    expect(pomade.fake.appTabs.find(({ projectId }) => projectId === "alpha")?.route).toBe(`analysis/graph/${PIECE}`);
    await tab.getByTestId("show-on-map").click();
    await expect(card(tab)).toHaveAttribute("data-id", PIECE);
    await rests(tab);
    expect(await whereIs(tab, PIECE)).not.toBeNull();
  });

  test("closes up when whole kinds are hidden, later ones of them too, and the last of several picks counts", async ({ page, pomade, sandbox }) => {
    const first = await stateOf(tab);
    /** Every map that is drawn from now on. */
    const drawn = await canvas(tab).evaluateHandle((element: MapCanvas) => {
      const maps: (string | null)[] = [];
      const look = (): void => {
        const map = element.mapView?.state.map ?? null;
        if (map !== maps.at(-1)) maps.push(map);
        requestAnimationFrame(look);
      };
      look();
      return maps;
    });
    await tab.getByTestId("map-hidden").click();
    await expect(tab.getByTestId("map-hidden-list")).toContainText("Later ones of it are hidden too");
    const count = tab.getByTestId("hide-kind-tool").locator("small");
    const tools = Number(await count.textContent());
    for (const kind of ["tool", "project", "app"]) await tab.getByTestId(`hide-kind-${kind}-switch`).click();
    await expect.poll(async () => (await settingsOf(pomade)).hiddenKinds).toEqual(["tool", "project", "app"]);
    await expect.poll(async () => (await rests(tab)).map, DRAWN).not.toBe(first.map);
    await expect.poll(() => whereIs(tab, LARGEST), DRAWN).toBeNull();
    // The first pick may be drawn before the others are made, but there is not one map for each.
    expect((await drawn.jsonValue()).length).toBeLessThanOrEqual(3);

    const middle = await canvas(tab).evaluate((element: MapCanvas) => {
      const { width, height } = element.getBoundingClientRect();
      let found = 0;
      for (let y = -2; y <= 2; y += 1) for (let x = -3; x <= 3; x += 1) if (element.mapView?.hitAt({ x: width / 2 + x * 40, y: height / 2 + y * 40 })?.is === "area") found += 1;
      return found;
    });
    expect(middle).toBeGreaterThan(5);

    const newest = { id: "tool-new", class: "entity", entity_type: "tool", name: "The newest tool" };
    const its = Array.from({ length: 60 }, (_, i) => ({ from: `sig-${String(200 + i).padStart(6, "0")}`, to: newest.id, rel: "involves", evidence: null }));
    await put(sandbox, [...NODES, newest], [...MADE.edges, ...its]);
    await expect(count).toHaveText(String(tools + 1), DRAWN);
    await rests(tab);
    expect(await whereIs(tab, newest.id)).toBeNull();

    await page.keyboard.press("Escape");
    await expect(tab.getByTestId("map-hidden-list")).toHaveCount(0);
    await search(tab, "newest tool", newest.id);
    await expect(tab.getByTestId("map-absent")).toHaveText("Hidden from the map with all tools.");
    await tab.getByTestId("map-show").click();
    await expect.poll(async () => (await settingsOf(pomade)).hiddenKinds).toEqual(["project", "app"]);
    await expect(tab.getByTestId("map-absent")).toHaveCount(0);
    await expect(tab.getByTestId("map-hide")).toBeVisible();
  });

  test("hides single ones and shows them again; the user's own node is hidden from the start", async ({ pomade }) => {
    expect(await whereIs(tab, "nora")).toBeNull();
    await clickOn(tab, LARGEST);
    await tab.getByTestId("map-hide").click();
    await expect(card(tab)).toHaveCount(0);
    await expect.poll(() => whereIs(tab, LARGEST), DRAWN).toBeNull();
    await rests(tab);

    await tab.getByTestId("map-hidden").click();
    const row = (id: string): Locator => tab.locator(`[data-testid="hidden-row"][data-id="${id}"]`);
    await expect(row("nora")).toContainText("Nora");
    await row(LARGEST).getByTestId("hidden-show").click();
    await expect(row(LARGEST)).toHaveCount(0);
    await row("nora").getByTestId("hidden-show").click();
    await expect.poll(() => settingsOf(pomade)).toMatchObject({ hidden: [], user: true });
    await expect.poll(async () => (await rests(tab), whereIs(tab, "nora")), DRAWN).not.toBeNull();
    expect(await whereIs(tab, LARGEST)).not.toBeNull();

    await tab.getByTestId("hide-another").fill("tool 16");
    await tab.getByTestId("hide-another-found").locator('[data-id="tool-16"]').click();
    await expect(row("tool-16")).toBeVisible();
    await expect.poll(async () => (await settingsOf(pomade)).hidden).toEqual(["tool-16"]);
  });

  test("asks once about a node that is too large", async ({ page, openShell, pomade }) => {
    const hint = tab.getByTestId("map-hint");
    await expect(hint).toContainText("node.js is linked to half of your pieces. Hide it from the map?");
    await tab.getByTestId("map-hint-keep").click();
    await expect(hint).toHaveCount(0);
    tab = (await openShell(page)).tabFrame("alpha");
    go(pomade, "analysis/graph");
    await tab.getByTestId("view-map").click();
    await rests(tab);
    await expect(tab.getByTestId("map-hint")).toHaveCount(0);
    expect((await settingsOf(pomade)).hidden).toEqual([]);
  });

  test("shows what is linked to nothing only when it is asked for", async ({ pomade }) => {
    const button = tab.getByTestId("map-orphans");
    await expect(button).toContainText(String(ORPHANS));
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await search(tab, "Piece 3 says", "sig-000003");
    await expect(tab.getByTestId("map-absent")).toContainText("orphans are not shown");
    await tab.getByTestId("map-show").click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(tab.getByTestId("map-absent")).toHaveCount(0);
    await expect.poll(async () => (await settingsOf(pomade)).orphans).toBe(true);
  });

  test("follows Pomade's theme until a look is chosen, and keeps that one in any theme", async ({ page, pomade }) => {
    const look = async (): Promise<string> => (await stateOf(tab)).look;
    const legendMark = (): Promise<string> => tab.getByTestId("map-legend").locator("svg").first().evaluate((mark) => getComputedStyle(mark).fill);
    expect((await settingsOf(pomade)).look).toBe("auto");
    pomade.fake.setTheme("dark");
    await expect.poll(look, DRAWN).toBe("night");
    expect(await legendMark()).toBe("rgb(31, 200, 232)");
    await rests(tab);
    await shot(page, "auto-dark");
    pomade.fake.setTheme("light");
    await expect.poll(look, DRAWN).toBe("ink");
    expect(await legendMark()).toBe("rgb(0, 119, 200)");

    await setTo(pomade, { look: "night" });
    await expect.poll(look, DRAWN).toBe("night");
    await rests(tab);
    await shot(page, "night-in-light");
    await setTo(pomade, { look: "ink" });
    pomade.fake.setTheme("dark");
    await expect(tab.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect.poll(look, DRAWN).toBe("ink");
    await rests(tab);
    await shot(page, "ink-in-dark");

    // On a card, which is a surface of the page, a mark has the color that is seen there.
    await search(tab, LARGEST, LARGEST);
    await expect(card(tab).locator("svg").first()).toHaveCSS("color", "rgb(247, 168, 27)");
    await shot(page, "ink-in-dark-card");
  });

  test("is drawn in the look that is chosen in Settings, an open one at once", async ({ page, pomade }) => {
    await setTo(pomade, { look: "ink" });
    await expect.poll(async () => (await stateOf(tab)).look, DRAWN).toBe("ink");
    await rests(tab);
    await shot(page, "ink");

    go(pomade, "settings");
    const radio = (look: string): Locator => tab.getByTestId(`map-look-${look}`).getByRole("radio");
    await expect(tab.getByRole("radiogroup", { name: "Map look" }).locator("b")).toHaveText(["Auto", "Night sky", "Ink on paper"]);
    await expect(radio("ink")).toBeChecked();
    await tab.getByTestId("map-look-night").click();
    await expect(radio("night")).toBeChecked();
    await expect.poll(async () => (await settingsOf(pomade)).look).toBe("night");
    await tab.getByTestId("map-look-auto").scrollIntoViewIfNeeded();
    await shot(page, "settings");
    go(pomade, "analysis/graph");
    expect((await rests(tab)).look).toBe("night");
  });

  test("draws nothing while nothing moves, and leaves nothing behind", async ({ pomade }) => {
    const { pictures } = await rests(tab);
    await canvas(tab).evaluate(
      () =>
        new Promise<void>((done) => {
          let left = 60;
          const next = (): void => ((left -= 1) > 0 ? void requestAnimationFrame(next) : done());
          next();
        }),
    );
    expect((await stateOf(tab)).pictures).toBe(pictures);
    // Beside the canvas, which is gone after the page is left.
    const context = await canvas(tab).evaluateHandle((element: MapCanvas) => element.getContext("webgl2"));
    go(pomade, "analysis/runs");
    await expect(canvas(tab)).toHaveCount(0);
    expect(await context.evaluate((gl) => gl?.isContextLost())).toBe(true);
  });

  test("comes back by itself when the graphics card drops it", async () => {
    const before = await rests(tab);
    await canvas(tab).evaluate(
      (element: MapCanvas) =>
        new Promise<void>((done) => {
          const lose = element.getContext("webgl2")?.getExtension("WEBGL_lose_context");
          element.addEventListener("webglcontextrestored", () => done(), { once: true });
          element.addEventListener("webglcontextlost", () => setTimeout(() => lose?.restoreContext(), 50), { once: true });
          lose?.loseContext();
        }),
    );
    await expect.poll(async () => (await stateOf(tab)).pictures, DRAWN).toBeGreaterThan(before.pictures);
    expect(await rests(tab)).toMatchObject({ map: before.map, dots: before.dots });
    // Something is drawn, not only counted.
    const png = await canvas(tab).screenshot();
    expect(png.length).toBeGreaterThan(60_000);
  });

  test("has room for its card and its list when the page is narrow", async ({ page }) => {
    // The panel beside it takes 284.
    for (const width of [560, 440]) {
      await page.setViewportSize({ width: width + 284, height: 760 });
      await rests(tab);
      await search(tab, "tool 14", LARGEST);
      await expect(card(tab)).toBeVisible();
      await rests(tab);
      const stage = sure(await tab.getByTestId("map-stage").boundingBox(), "map");
      const over = sure(await card(tab).boundingBox(), "card");
      expect(over.x).toBeGreaterThanOrEqual(stage.x);
      expect(over.x + over.width).toBeLessThanOrEqual(stage.x + stage.width);
      expect(over.height).toBeLessThan(stage.height * 0.6);
      expect((await whereIs(tab, LARGEST))?.y).toBeLessThan(over.y - stage.y);
      await shot(page, `narrow-${width}`);
      await page.keyboard.press("Escape");
    }
  });
});

test.describe("with reduced motion", () => {
  test.use({ seed: { into: seed }, contextOptions: { reducedMotion: "reduce" } });

  test("another map takes the place of the one before without a glide", async ({ page, openShell, pomade, backend }) => {
    await apiServed(pomade, () => backend.output());
    const tab = (await openShell(page)).tabFrame("alpha");
    go(pomade, "analysis/graph");
    await tab.getByTestId("view-map").click();
    const { map } = await rests(tab);
    const glides = await canvas(tab).evaluateHandle((element: MapCanvas, before) => {
      const seen = { count: 0 };
      const look = (): void => {
        const state = element.mapView?.state;
        if (state !== undefined && state.map !== before && state.gliding) seen.count += 1;
        requestAnimationFrame(look);
      };
      look();
      return seen;
    }, map);
    await setTo(pomade, { hide: [LARGEST] });
    await expect.poll(async () => (await rests(tab)).map, DRAWN).not.toBe(map);
    expect((await glides.jsonValue()).count).toBe(0);
  });
});

test.describe("without what it needs", () => {
  test.use({ seed: { into: seed } });

  test("says that it cannot be drawn without WebGL2, and offers the list", async ({ page, openShell, pomade, backend }) => {
    await apiServed(pomade, () => backend.output());
    await page.addInitScript(() => {
      const had = HTMLCanvasElement.prototype.getContext as (...all: unknown[]) => unknown;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...more: unknown[]) {
        return kind === "webgl2" ? null : had.call(this, kind, ...more);
      } as typeof HTMLCanvasElement.prototype.getContext;
    });
    const tab = (await openShell(page)).tabFrame("alpha");
    go(pomade, "analysis/graph");
    await tab.getByTestId("view-map").click();
    await expect(tab.getByTestId("map-no-drawing")).toContainText("It needs WebGL2");
    await expect(tab.getByTestId("map-search")).toHaveCount(0);
    await tab.getByTestId("map-open-list").click();
    await expect(tab.getByTestId("piece-row").first()).toBeVisible();
  });

  test("says that it did not load, and offers the list", async ({ page, openShell, pomade, backend }) => {
    await apiServed(pomade, () => backend.output());
    await page.route("**/GraphMap*.js", (route) => route.abort());
    const tab = (await openShell(page)).tabFrame("alpha");
    go(pomade, "analysis/graph");
    await tab.getByTestId("view-map").click();
    await expect(tab.getByTestId("map-not-loaded")).toBeVisible();
    await tab.getByTestId("map-open-list").click();
    await expect(tab.getByTestId("piece-row").first()).toBeVisible();
  });
});

/** Five pieces of one session, about a project or about nothing else. */
function five(isAbout: boolean): [object[], object[]] {
  const ids = [1, 2, 3, 4, 5].map((n) => `sig-00000${n}`);
  const talk = { id: "talk-1", class: "entity", entity_type: "session", name: "The order of the quizzes" };
  const quizlab = { id: "quizlab", class: "entity", entity_type: "project", name: "QuizLab" };
  return [
    [talk, ...(isAbout ? [quizlab] : []), ...ids.map((id, i) => ({ id, class: "signal", signal_type: "fact", value: `Quiz ${i + 1} keeps its order.`, confidence: "high", recurrence: 1, sources: [], status: "active" }))],
    ids.flatMap((id) => [
      { from: id, to: talk.id, rel: "extracted_from", evidence: null },
      { from: id, to: isAbout ? quizlab.id : talk.id, rel: "about", evidence: null },
    ]),
  ];
}

test.describe("a graph of five pieces", () => {
  test.use({ seed: { into: (sandbox) => put(sandbox, ...five(true)) } });

  test("is a map too", async ({ page, openShell, pomade, backend }) => {
    await apiServed(pomade, () => backend.output());
    const tab = (await openShell(page)).tabFrame("alpha");
    go(pomade, "analysis/graph");
    await tab.getByTestId("view-map").click();
    expect((await rests(tab)).dots).toBe(5);
    await clickOn(tab, "quizlab");
    await expect(card(tab)).toContainText("QuizLab");
    await shot(page, "five");
  });
});

test.describe("a graph whose pieces are linked to nothing", () => {
  test.use({ seed: { into: (sandbox) => put(sandbox, ...five(false)) } });

  test("says so, and offers to show them", async ({ page, openShell, pomade, backend }) => {
    await apiServed(pomade, () => backend.output());
    const tab = (await openShell(page)).tabFrame("alpha");
    go(pomade, "analysis/graph");
    await tab.getByTestId("view-map").click();
    await expect(tab.getByTestId("map-nothing")).toBeVisible();
    await tab.getByTestId("map-show-orphans").click();
    await expect.poll(async () => (await settingsOf(pomade)).orphans).toBe(true);
  });
});

test("a map that is still being made, or cannot be had, says so", async ({ page, openShell, pomade }) => {
  const host = await inBackendsPlace(pomade);
  const seen = { folder: { path: "/Users/me/Graphs/Main", shown: "Graphs/Main" }, state: "ready", problem: null, signals: 1, entities: 0, links: 0, startedOver: false, databaseProblem: null, next: null };
  let refuse = (): void => undefined;
  await host.api.serve({
    [GRAPH_SEARCH_METHOD]: () => ({ ...seen, topic: null, topics: [], topicsTotal: 0, sessions: [], sessionsTotal: 0, items: [], total: 0, groups: [], leftOut: { replaced: 0, disputed: 0 }, choices: { projects: [], types: [] } }) as never,
    [GRAPH_MAP_METHOD]: () => new Promise((_, no) => (refuse = () => no(new HostError("io-error", "The graph could not be read.")))) as never,
  });
  try {
    const tab = (await openShell(page)).tabFrame("alpha");
    go(pomade, "analysis/graph");
    await tab.getByTestId("view-map").click();
    await expect(tab.getByTestId("map-making")).toHaveText("Drawing the map…");
    await expect(tab.getByTestId("view-list")).toBeEnabled();
    refuse();
    await expect(tab.getByTestId("map-stage")).toContainText("The graph could not be read.");
  } finally {
    host.close();
  }
});
