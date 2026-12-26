// The pages of the analysis inside a real Pomade, as a person goes through them: what they start works with no tab, what they show comes from
// the app's backend in Pomade's runtime, a file is dropped into the app's frame by the browser itself, and a link leads from one tab of Pomade to
// another. What the pages show in every state is for the specs over the fake Pomade. The agents are the full-screen stand-in.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, type FrameLocator, type Locator } from "@playwright/test";

import { readManifest } from "../../harness/app.ts";
import type { AnalysisList, RunStarted, WorkTold } from "../../src/shared/analysis-runs.ts";
import { ANALYSIS_LIST_METHOD } from "../../src/shared/analysis-runs.ts";
import { DEFAULT_GRAPH_FOLDER } from "../../src/shared/graph-settings.ts";
import { SESSIONS_LIST_METHOD, isSessionsAnswer } from "../../src/shared/sessions.ts";
import { SUGGESTIONS_METHOD, type Suggestions } from "../../src/shared/suggestions.ts";
import { Desk, type Started } from "./desk.ts";

const ALOUD = "I am agree with the plan, but every question of the quiz should be read aloud, because Nora learns by ear and not by eye.";
const SILENT = "In the reading room the quiz must stay silent, so no question of it may be read aloud there, whatever we said before about it.";
const LETTER = "Dear Nora,\n\nthe quiz is ready, and it depend from you when we begin.\n";
const APP = readManifest().id;

test.describe.configure({ mode: "serial" });

test.describe("the pages of the analysis in Pomade", () => {
  let desk: Desk;
  let aloud: Started;
  let silent: Started;

  /** The app's page in the tab in front. */
  const page = (): FrameLocator => desk.page.locator(`[data-testid="app-frame-${APP}"]`).filter({ visible: true }).contentFrame();
  const goTo = async (name: "suggestions" | "graph" | "runs"): Promise<FrameLocator> => {
    await page().getByTestId(`page-analysis-${name}`).click();
    await expect(page().getByTestId(name)).toBeVisible();
    return page();
  };
  const row = (id: string): Locator => page().locator(`[data-testid="run"][data-id="${id}"]`);
  const middleOf = async (at: Locator): Promise<{ x: number; y: number }> => {
    const box = await at.boundingBox();
    if (box === null) throw new Error("it is not on the page");
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const list = async (): Promise<AnalysisList> => (await desk.call(ANALYSIS_LIST_METHOD, { kinds: ["session", "document"] })) as AnalysisList;
  const frontProject = (): Promise<string | null> => desk.page.locator('[data-testid^="project-"][data-active="true"]').first().getAttribute("data-testid");

  /** The agent that a page started, once it has its message; `known` are those before it. */
  const leads: string[] = [];
  const lead = async (): Promise<string> => {
    let id: string | undefined;
    await expect
      .poll(async () => {
        const answer = await desk.call(SESSIONS_LIST_METHOD, {});
        id = isSessionsAnswer(answer) ? answer.sessions.find((one) => one.kind === "job" && one.tab === null && one.summary.firstMessage !== null && !leads.includes(one.id))?.id : undefined;
        return id !== undefined;
      }, { message: "the session of an analysis", timeout: 20_000 })
      .toBe(true);
    leads.push(id ?? "");
    return id ?? "";
  };
  const handIn = async (id: string, { work }: WorkTold, result: unknown): Promise<void> => {
    const file = join(await desk.steps(), `result-${work}.json`);
    await writeFile(file, JSON.stringify(result));
    await desk.told(id, `analysis hand-in --work ${work} --file ${file} --skill 2`);
  };

  test.beforeAll(async () => {
    desk = await Desk.open({
      claude: true,
      commands: true,
      seed: async ({ workspace }) => {
        for (const folder of ["Knowledge", "Apps/pomade-runner"]) await mkdir(join(workspace, folder), { recursive: true });
      },
    });
    for (const project of ["beta", "alpha"] as const) {
      await desk.goTo(project);
      const talk = await desk.beginAndRest(project === "alpha" ? ALOUD : SILENT);
      await desk.setStatus(talk.id, "done");
      if (project === "alpha") aloud = talk;
      else silent = talk;
    }
  });

  test.afterAll(() => desk.close());

  test("a file dropped on Runs waits beside the Done sessions; Run now starts an agent, and the rows follow its agent to the end", async () => {
    await desk.panel.getByTestId("open-analysis").click();
    await expect(page().getByTestId("suggestions")).toBeVisible();
    const runs = await goTo("runs");
    for (const { id } of [aloud, silent]) await expect(row(id)).toHaveAttribute("data-state", "waiting", { timeout: 20_000 });
    await desk.shoot("analysis-1-runs-waiting");

    // The browser drags a file of the disk over the window, as Finder does: what is under the pointer gets it, a frame too.
    const letter = join(desk.sandbox.root, "tmp", "letter.md");
    await writeFile(letter, LETTER);
    const { x, y } = await middleOf(runs.getByTestId("runs-line"));
    const browser = await desk.page.context().newCDPSession(desk.page);
    const data = { items: [], files: [letter], dragOperationsMask: 1 };
    for (const type of ["dragEnter", "dragOver"] as const) await browser.send("Input.dispatchDragEvent", { type, x, y, data });
    await expect(runs.getByTestId("drop-over")).toBeVisible();
    await browser.send("Input.dispatchDragEvent", { type: "drop", x, y, data });
    await browser.detach();
    await expect(runs.getByTestId("doc-form")).toContainText("letter.md");
    await runs.getByTestId("doc-for").fill("A friend");
    await runs.getByTestId("doc-add").click();
    await expect(row("letter.md")).toHaveAttribute("data-state", "waiting");
    expect(await readFile(join(desk.sandbox.workspace, "Apps/pomade-agents/documents/letter.md"), "utf8")).toBe(LETTER);

    const before = await desk.tabs();
    await runs.getByTestId("run-now").click();
    const id = await lead();
    // No tab is opened: the page stays in front.
    expect(await desk.tabs()).toEqual(before);
    await expect(runs.getByTestId("runs")).toBeVisible();

    const { run, waiting } = await desk.told<RunStarted>(id, "analysis start");
    expect(waiting).toBe(3);
    await expect(runs.getByTestId("last-run")).toContainText("Running since");
    let merged = 0;
    let shot = false;
    await desk.eachWork(id, run, async (given) => {
      const { step, source } = given;
      await expect(row(source.id)).toHaveAttribute("data-state", "running");
      if (!shot) await desk.shoot("analysis-2-runs-running");
      shot = true;
      const isAloud = source.id === aloud.id;
      const [text, quote] = isAloud ? ["The questions of a quiz are read aloud.", "every question of the quiz should be read aloud"] : ["No question of a quiz is read aloud in the reading room.", "no question of it may be read aloud there"];
      const results: Record<string, unknown> = {
        extract: { finds: [{ id: "s1", type: "preference", text, confidence: "high", about: ["quizlab"], quote }], entities: [{ id: "quizlab", name: "QuizLab", type: "app" }] },
        review: { decisions: [{ find: "s1", decision: "keep" }] },
        merge: { verdicts: merged === 0 ? [] : [{ find: "s1", verdict: "contradicts", target: "sig-000001" }] },
        language: { finds: source.kind === "document" ? [{ type: "mistake", language: "en", quote: "it depend from you", finding: "it depends on you" }] : isAloud ? [{ type: "mistake", language: "en", quote: "I am agree with the plan", finding: "I agree with the plan" }] : [] },
      };
      if (step === "merge") merged += 1;
      await handIn(id, given, results[step]);
    });
    await desk.told(id, `analysis end --run ${run}`);
    await desk.order(id, "done");
    for (const source of [aloud.id, silent.id, "letter.md"]) await expect(row(source)).toHaveAttribute("data-state", "analyzed");
    await expect(row(aloud.id).getByTestId("run-say")).toHaveText("1 piece · 1 language find");
    await expect(runs.getByTestId("last-run")).toHaveText(/^Last run .*: 2 sessions and 1 document( ·|$)/);
    await expect(runs.getByTestId("run-now")).toBeDisabled();
    await row("letter.md").getByTestId("run-main").click();
    await expect(row("letter.md")).toContainText("it depends on you");
    await desk.shoot("analysis-3-runs-analyzed");
  });

  test("a row opens the session's results in the project's tab, and those of another project in the app's second tab, in the same project", async () => {
    const first = await desk.page.getByTestId("tabstrip").getByRole("tab", { selected: true }).getAttribute("data-testid");
    await row(aloud.id).getByTestId("run-main").click();
    expect(await frontProject()).toBe("project-alpha");
    const panel = page().getByTestId("detail-panel");
    await expect(panel).toHaveAttribute("data-session-id", aloud.id);
    await expect(panel.getByTestId("session-results")).toContainText("The questions of a quiz are read aloud.");
    await expect(panel.getByTestId("session-results")).toContainText("I agree with the plan");
    await desk.shoot("analysis-4-results");

    await page().getByTestId("view-analysis").click();
    await row(silent.id).getByTestId("run-main").click();
    await expect(page().getByTestId("detail-panel")).toHaveAttribute("data-session-id", silent.id);
    expect(await frontProject()).toBe("project-alpha");
    await expect(page().getByTestId("session-results")).toContainText("No question of a quiz is read aloud in the reading room.");
    // The tab it came from is as it was left.
    await desk.page.getByTestId(first ?? "").click();
    await expect(page().getByTestId("runs")).toBeVisible();
  });

  test("Graph has the new pieces; one opens, is marked as wrong in the graph's file and back, and leads to its session", async () => {
    await page().getByTestId("view-analysis").click();
    const graph = await goTo("graph");
    await expect(graph.getByTestId("piece-row")).toHaveCount(2);
    // The graph has no entity for either project: they are called as in Pomade.
    await expect(graph.getByTestId("piece-row").filter({ hasText: "No question of a quiz" })).toContainText("Beta");
    const piece = graph.getByTestId("piece-row").filter({ hasText: "The questions of a quiz are read aloud." });
    await expect(piece).toContainText("Alpha");
    await piece.click();
    const node = graph.getByTestId("node");
    await expect(node.getByTestId("node-text")).toContainText("The questions of a quiz are read aloud.");
    await expect(node).toContainText("every question of the quiz should be read aloud");
    await desk.shoot("analysis-5-graph");

    const status = async (): Promise<unknown> => {
      const lines = (await readFile(join(desk.sandbox.workspace, DEFAULT_GRAPH_FOLDER, "nodes.jsonl"), "utf8")).trim().split("\n");
      return lines.map((line) => JSON.parse(line) as Record<string, unknown>).find(({ value }) => value === "The questions of a quiz are read aloud.")?.status;
    };
    await node.getByTestId("mark-wrong").click();
    await node.getByTestId("wrong-text").fill("Only for Nora");
    await node.getByTestId("wrong-save").click();
    await expect(node.getByTestId("wrong-note")).toContainText("Only for Nora");
    await expect.poll(status).toBe("disputed");
    await node.getByTestId("wrong-undo").click();
    await expect(node.getByTestId("wrong-note")).toHaveCount(0);
    await expect.poll(status).toBe("active");

    await node.getByRole("button", { name: ALOUD.slice(0, 20) }).first().click();
    await expect(page().getByTestId("detail-panel")).toHaveAttribute("data-session-id", aloud.id);
    await expect(page().getByTestId("session-results")).toHaveAttribute("data-open", "");
  });

  test("Suggestions: a run over how the work goes ends in one that is accepted, copied and applied, and a contradiction is settled", async () => {
    await page().getByTestId("view-analysis").click();
    const suggestions = await goTo("suggestions");
    await expect(suggestions.getByTestId("contradiction")).toHaveCount(1);
    await suggestions.getByTestId("optimize-run").click();
    const id = await lead();
    // In Live now an agent with no tab is called by what it does, while it does it.
    const working = desk.panel.getByTestId("live-row-name").filter({ hasText: /^(Session analysis|How we work)$/ });
    await expect(working).toHaveText(["How we work"]);
    const { run } = await desk.told<RunStarted>(id, "analysis start --stream work");
    await expect(suggestions.getByTestId("optimize-news")).toContainText("Reads");
    await desk.eachWork(id, run, (given) =>
      handIn(id, given, given.source.id === "alpha"
        ? { suggestions: [{ title: "Read aloud first", text: "Have each question read aloud before the answers show.", why: "The user said it.", for: "project", strength: "strong", proof: [{ session: aloud.id, quote: "every question of the quiz should be read aloud" }] }] }
        : { suggestions: [] }));
    await desk.told(id, `analysis end --run ${run}`);
    await desk.order(id, "done");

    await expect(working).toHaveCount(0);

    const card = suggestions.getByTestId("suggestion").filter({ hasText: "Read aloud first" });
    await card.getByTestId("card-toggle").click();
    await expect(card.getByTestId("card-body")).toContainText("every question of the quiz should be read aloud");
    await expect(suggestions.getByTestId("decisions")).toHaveText("2");
    await desk.shoot("analysis-6-suggestions");
    await card.getByTestId("accept").click();
    await suggestions.getByTestId("contradiction").getByTestId("holds").first().click();
    await expect(suggestions.getByTestId("contradiction")).toHaveCount(0);
    await expect(suggestions.getByTestId("decisions")).toHaveCount(0);

    await suggestions.getByTestId("state-accepted").click();
    // The Mac's clipboard is the user's: the browser says whether the frame may write to it, and the text is taken on its way there.
    const frame = suggestions.locator("body");
    expect(await frame.evaluate(async () => (await navigator.permissions.query({ name: "clipboard-write" as PermissionName })).state)).toBe("granted");
    await frame.evaluate(() => {
      navigator.clipboard.writeText = (text) => {
        document.body.dataset.copied = text;
        return Promise.resolve();
      };
    });
    await suggestions.getByTestId("copy-for-agent").click();
    await expect(frame).toHaveAttribute("data-copied", /pomade-agents analysis apply[\s\S]*Have each question read aloud before the answers show\./);
    await suggestions.getByTestId("apply").click();
    await suggestions.getByTestId("state-applied").click();
    await expect(suggestions.getByTestId("suggestion")).toContainText("Read aloud first");
    await expect.poll(async () => ((await desk.call(SUGGESTIONS_METHOD, {})) as Suggestions).totals).toMatchObject({ applied: 1, accepted: 0, new: 0 });
  });

  test("Numbers counts the sessions, those of the project in its tab and all in the Workspace's", async () => {
    await page().getByTestId("view-sessions").click();
    await page().getByTestId("page-numbers").click();
    await expect(page().getByTestId("total-sessions")).toContainText("1", { timeout: 20_000 });
    await expect(page().getByTestId("top-session").filter({ hasText: ALOUD.slice(0, 20) })).toBeVisible();
    await desk.shoot("analysis-7-numbers");
    await desk.goTo("__workspace__");
    await desk.sessionsTab();
    await page().getByTestId("page-numbers").click();
    // Both talks and the two that led the runs.
    await expect(page().getByTestId("total-sessions")).toContainText("4", { timeout: 20_000 });
    await desk.shoot("analysis-8-numbers-workspace");
  });

  test("Settings: another folder is the graph from then on, and the schedule is written to Runner's job", async () => {
    await mkdir(join(desk.sandbox.workspace, "Knowledge/02-Graphs/Second"), { recursive: true });
    await page().getByTestId("view-analysis").click();
    await goTo("runs");
    await page().getByTestId("runs-settings").click();
    const settings = page().getByTestId("analysis-settings");
    await settings.scrollIntoViewIfNeeded();
    await settings.getByTestId("auto").click();
    await settings.getByTestId("when-time").fill("4:30");
    await settings.getByTestId("when-time").press("Enter");
    await expect.poll(() => readFile(join(desk.sandbox.workspace, "Apps/pomade-runner/jobs/session-analysis.md"), "utf8").catch(() => "")).toMatch(/enabled: true[\s\S]*4:30/);
    await settings.getByTestId("change-graph-folder").click();
    await settings.getByTestId("graph-folder-typed").fill("Knowledge/02-Graphs/Second");
    await settings.getByTestId("graph-folder-use").click();
    await expect(settings.getByTestId("graph-folder-path")).toContainText("Knowledge/02-Graphs/Second");
    await desk.shoot("analysis-9-settings");

    await page().getByTestId("view-analysis").click();
    await expect(page().getByTestId("next-run")).toContainText("4:30");
    const graph = await goTo("graph");
    await expect(graph.getByTestId("graph-empty")).toBeVisible();
    // What was read counts as read, whichever graph it went into.
    expect((await list()).totals).toMatchObject({ analysed: 3, waiting: 0 });
  });
});
