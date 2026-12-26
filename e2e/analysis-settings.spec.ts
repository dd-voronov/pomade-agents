// Settings › Analysis over the built backend: how much a run takes, the graph's folder and the language by project, as the settings file has
// them; and the order of the whole page.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { FrameLocator, Locator, Page } from "@playwright/test";

import type { FakePomade } from "../harness/fake-pomade.ts";
import { snapshotFolder, type Sandbox } from "../harness/sandbox.ts";
import { DEFAULT_GRAPH_FOLDER } from "../src/shared/graph-settings.ts";
import { apiServed, expect, test, type Shell } from "./fixtures.ts";

const SETTINGS = (sandbox: Sandbox): string => join(sandbox.workspace, "Apps/pomade-agents/settings.yaml");
const settingsText = (sandbox: Sandbox): Promise<string> => readFile(SETTINGS(sandbox), "utf8").catch(() => "");
const put = async (path: string, text: string): Promise<void> => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
};
const lines = (all: object[]): string => all.map((line) => `${JSON.stringify(line)}\n`).join("");

const NODES = [
  { id: "quizlab", class: "entity", entity_type: "app", name: "QuizLab" },
  { id: "s-one", class: "entity", entity_type: "session", name: "Session one" },
  { id: "sig-000001", class: "signal", signal_type: "fact", value: "QuizLab asks questions.", confidence: "high", recurrence: 1, sources: ["one:s1"], status: "active" },
];
const EDGES = [
  { from: "sig-000001", to: "quizlab", rel: "about" },
  { from: "sig-000001", to: "s-one", rel: "extracted_from" },
];

async function openSettings(page: Page, openShell: (page: Page) => Promise<Shell>, pomade: FakePomade, output: () => string): Promise<FrameLocator> {
  await apiServed(pomade, output);
  const tab = (await openShell(page)).tabFrame("alpha");
  pomade.fake.openAppTab({ projectId: "alpha", route: "settings" });
  await expect(tab.getByTestId("analysis-settings")).toBeVisible();
  return tab;
}

test("the page goes from the accounts to the skill folders, and says what becomes of a session that is not watched", async ({ page, openShell, pomade, backend }) => {
  const tab = await openSettings(page, openShell, pomade, backend.output);
  await expect(tab.getByRole("heading", { level: 2 })).toHaveText([/^Accounts/, /^Models by difficulty/, "Sessions to watch", "Transcript folders", "Archive", "Analysis", "Skill folders"]);
  await expect(tab.getByTestId("watched")).toContainText("A session that is not watched leaves the list and the totals, and is not analyzed. The app still keeps a copy of it.");
});

test("without Runner nothing starts by itself, and how much a run takes can still be set", async ({ page, openShell, pomade, backend, sandbox }) => {
  const tab = await openSettings(page, openShell, pomade, backend.output);
  await expect(tab.getByTestId("analysis-off")).toContainText("install Runner");
  await expect(tab.getByTestId("auto")).toBeDisabled();
  await expect(tab.getByTestId("when")).toHaveCount(0);

  const limit = tab.getByTestId("per-run");
  await expect(limit).toHaveText("At most 10");
  await limit.click();
  await expect(tab.getByTestId("per-run-menu").getByRole("menuitemradio")).toHaveText(["At most 5", "At most 10", "At most 20", "At most 40", "All that wait"]);
  await tab.getByTestId("menu-item-per-run-all").click();
  await expect(limit).toHaveText("All that wait");
  await expect(limit).toBeFocused();
  await expect.poll(() => settingsText(sandbox)).toMatch(/: all$/m);
});

const STEPS = ["lead", "extract", "review", "merge", "language", "suggest"];

test("each step has its model and a run its number of agents; what is picked is in the settings file, and what the file has shows", async ({ page, openShell, pomade, backend, sandbox }) => {
  const tab = await openSettings(page, openShell, pomade, backend.output);
  const model = (step: string): Locator => tab.getByTestId(`model-${step}`);
  for (const [i, words] of ["Sonnet", "Sonnet", "Opus", "Opus", "Opus", "Opus"].entries()) await expect(model(STEPS[i] ?? "")).toHaveText(words);
  await expect(tab.getByTestId("agents")).toHaveText("4");

  await model("language").click();
  await expect(tab.getByTestId("model-language-menu").getByRole("menuitemradio")).toHaveText(["Sonnet", "Opus", "Haiku"]);
  await tab.getByTestId("menu-item-model-language-sonnet").click();
  await expect(model("language")).toHaveText("Sonnet");
  await expect(model("language")).toBeFocused();
  await tab.getByTestId("agents").click();
  await tab.getByTestId("menu-item-agents-3").click();
  await expect(tab.getByTestId("agents")).toHaveText("3");
  await expect.poll(() => settingsText(sandbox)).toMatch(/^analysisModels:\n {2}language: sonnet$/m);
  await expect.poll(() => settingsText(sandbox)).toMatch(/^analysisAgents: 3$/m);
  await expect(model("review")).toHaveText("Opus");

  // By hand, with a model there is not.
  await writeFile(SETTINGS(sandbox), "analysisModels:\n  lead: opus\n  review: gpt\n");
  await tab.getByTestId("view-roster").click();
  await tab.getByTestId("view-settings").click();
  await expect(model("lead")).toHaveText("Opus");
  await expect(model("review")).toHaveText("Opus");
  await expect(model("language")).toHaveText("Opus");
  await expect(tab.getByTestId("agents")).toHaveText("4");
  await expect(tab.getByTestId("analysis-settings-off")).toContainText("its analysisModels.review is none of sonnet, opus, haiku, so the usual is taken");
});

test.describe("the graph's folder", () => {
  test.use({
    seed: {
      async into(sandbox) {
        await put(join(sandbox.workspace, "Mine/graph/nodes.jsonl"), lines(NODES));
        await put(join(sandbox.workspace, "Mine/graph/edges.jsonl"), lines(EDGES));
        await put(join(sandbox.workspace, "Mine/letters/letter.txt"), "Dear Nora");
      },
    },
  });

  test("another one is taken with Undo, a refused one is told beside the field until it is mended, and the usual one is a click away", async ({ page, openShell, pomade, backend, sandbox }) => {
    const before = await snapshotFolder(join(sandbox.workspace, "Mine"));
    const tab = await openSettings(page, openShell, pomade, backend.output);
    const path = tab.getByTestId("graph-folder-path");
    const holds = tab.getByTestId("graph-folder-holds");
    const change = tab.getByTestId("change-graph-folder");
    const typed = tab.getByTestId("graph-folder-typed");
    const tip = tab.getByTestId("graph-folder-tip");
    const toast = tab.getByTestId("toast-text");
    await expect(path).toHaveText(`${DEFAULT_GRAPH_FOLDER}/`);
    await expect(holds).toHaveText("Empty");

    await change.click();
    await expect(typed).toBeFocused();
    await expect(tab.getByTestId("usual-graph-folder")).toHaveCount(0);
    await typed.fill("Mine/letters");
    await typed.press("Enter");
    await expect(tip).toContainText("it is not empty (it holds letter.txt)");
    await expect(tip).toHaveRole("alert");
    await expect(typed).toHaveValue("Mine/letters");
    await expect(path).toHaveText(`${DEFAULT_GRAPH_FOLDER}/`);
    // The page hears of changes meanwhile; the reason stays.
    await put(join(sandbox.workspace, DEFAULT_GRAPH_FOLDER, "nodes.jsonl"), lines(NODES));
    await put(join(sandbox.workspace, DEFAULT_GRAPH_FOLDER, "edges.jsonl"), lines(EDGES));
    await expect(holds).toHaveText("1 piece");
    await expect(tip).toContainText("letter.txt");

    await typed.fill("Mine/graph");
    await expect(tip).not.toContainText("letter.txt");
    await tab.getByTestId("graph-folder-use").click();
    await expect(path).toHaveText("Mine/graph/");
    await expect(toast).toHaveText("The graph folder is Mine/graph/ now. Nothing was moved.");
    await expect(change).toBeFocused();
    expect(await settingsText(sandbox)).toContain("graphFolder: Mine/graph");
    await tab.getByTestId("toast-undo").click();
    await expect(path).toHaveText(`${DEFAULT_GRAPH_FOLDER}/`);
    expect(await settingsText(sandbox)).not.toContain("graphFolder");

    await change.click();
    await typed.fill("Mine/graph");
    await typed.press("Enter");
    await expect(path).toHaveText("Mine/graph/");
    await change.click();
    await tab.getByTestId("usual-graph-folder").click();
    await expect(path).toHaveText(`${DEFAULT_GRAPH_FOLDER}/`);
    await expect(toast).toContainText(`The graph folder is ${DEFAULT_GRAPH_FOLDER}/ now.`);

    await change.click();
    await typed.fill("Mine/letters");
    await typed.press("Escape");
    await expect(typed).toHaveCount(0);
    await expect(change).toBeFocused();
    expect(await snapshotFolder(join(sandbox.workspace, "Mine"))).toEqual(before);
  });
});

test.describe("a folder that cannot be used", () => {
  test.use({
    seed: {
      async into(sandbox) {
        await put(join(sandbox.workspace, "Mine/letters/letter.txt"), "Dear Nora");
        await put(SETTINGS(sandbox), "graphFolder: Mine/letters\n");
      },
    },
  });

  test("says why, and goes back to the usual one", async ({ page, openShell, pomade, backend }) => {
    const tab = await openSettings(page, openShell, pomade, backend.output);
    await expect(tab.getByTestId("graph-folder-path")).toHaveText("Mine/letters/");
    await expect(tab.getByTestId("graph-folder-holds")).toHaveText("Cannot be used");
    await expect(tab.getByTestId("graph-folder-refused")).toContainText("it holds letter.txt");
    await tab.getByTestId("usual-graph-folder").click();
    await expect(tab.getByTestId("graph-folder-path")).toHaveText(`${DEFAULT_GRAPH_FOLDER}/`);
    await expect(tab.getByTestId("graph-folder-refused")).toHaveCount(0);
    await expect(tab.getByTestId("toast-undo")).toHaveCount(0);
  });
});

test.describe("language", () => {
  /** Fifty projects, twelve of them gardens. */
  const projects = Array.from({ length: 50 }, (_, i) => {
    const name = `${i % 4 === 0 && i < 48 ? "Garden" : "Quiz"} ${String(i + 1).padStart(2, "0")}`;
    return { id: `p${i + 1}`, name, root: `Projects/p${i + 1}` };
  });
  test.use({ pomadeSeed: { projects: [{ id: "alpha", name: "Alpha", root: "Projects/alpha" }, ...projects] }, seed: { into: (sandbox) => put(SETTINGS(sandbox), "languageOff: [sold-boat]\n") } });

  test("All and None are for what the search found, in one change; a change that fails is told and goes back", async ({ page, openShell, pomade, backend, sandbox }) => {
    const tab = await openSettings(page, openShell, pomade, backend.output);
    const [head, under] = [tab.getByTestId("language-head"), tab.getByTestId("language-under")];
    // A project that is gone does not count.
    await expect(head).toHaveText("On for all projects");
    const opener = tab.getByTestId("language-open");
    await opener.click();
    const search = tab.getByTestId("language-search");
    const boxes = tab.getByTestId("language-list").getByRole("checkbox");
    await expect(search).toBeFocused();
    await expect(boxes).toHaveCount(52);
    await expect(boxes.last()).toHaveText("Workspace, no project");

    await search.fill("garden");
    await expect(boxes).toHaveCount(12);
    await tab.getByTestId("language-none").click();
    await expect(head).toHaveText("On for all but 12");
    await expect(under).toHaveText("Off: Garden 01, Garden 05, Garden 09, Garden 13 and 8 more");
    await expect(tab.getByTestId("language-none")).toBeDisabled();
    await expect.poll(() => settingsText(sandbox)).toMatch(/- sold-boat\n(\s+- p\d+\n){12}/);

    // From the search down the list by keys, and one of them on again.
    await search.press("ArrowDown");
    await expect(boxes.first()).toBeFocused();
    await page.keyboard.press("Space");
    await expect(head).toHaveText("On for all but 11");
    await expect(boxes.first()).toHaveAttribute("aria-checked", "true");
    await search.fill("no such");
    await expect(tab.getByTestId("language-list")).toHaveText("No project has this name.");

    await search.fill("");
    await tab.getByTestId("language-none").click();
    await expect(head).toHaveText("Off for all projects");
    // The button that was pressed is off now, and the keys are still heard.
    await page.keyboard.press("Escape");
    await expect(tab.getByTestId("language-menu")).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect.poll(async () => (await settingsText(sandbox)).match(/^\s+- /gm)?.length).toBe(53);

    await opener.click();
    await tab.getByTestId("language-all").click();
    await expect(head).toHaveText("On for all projects");
    await expect.poll(() => settingsText(sandbox)).toMatch(/languageOff:\n\s+- sold-boat\n(?! )/);

    await backend.stop();
    await tab.getByTestId("language-alpha").click();
    await expect(tab.getByTestId("toast-text")).toContainText("The language was not changed.");
    await expect(head).toHaveText("On for all projects");
  });
});

test.describe("a settings file that cannot be read", () => {
  test.use({ seed: { into: (sandbox) => put(SETTINGS(sandbox), "languageOff: [a\n") } });

  test("is told once in the section, and nothing can be changed", async ({ page, openShell, pomade, backend }) => {
    const tab = await openSettings(page, openShell, pomade, backend.output);
    await expect(tab.getByTestId("analysis-settings-off")).toHaveCount(1);
    await expect(tab.getByTestId("analysis-settings-off")).toContainText("settings.yaml cannot be used");
    await expect(tab.getByTestId("language-head")).toHaveText("Off for now");
    await expect(tab.getByTestId("graph-folder")).toContainText("No folder");
    await expect(tab.getByTestId("graph-folder-refused")).toHaveCount(0);
    for (const id of ["per-run", "change-graph-folder", "language-open"]) await expect(tab.getByTestId(id), id).toBeDisabled();
  });
});
