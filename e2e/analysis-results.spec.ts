// What an analysis gave, in the panel of its session (docs/modules/analysis/ui.md), over the built backend: a stand-in agent takes the sessions
// through `pomade-agents analysis`, and the panel shows every state of it, opens what was found, marks it as wrong and starts an analysis; so
// does the menu of a row. Screenshots land in e2e/artifacts/.

import { mkdirSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { FrameLocator, Page } from "@playwright/test";

import { BUILT_COMMAND } from "../harness/app.ts";
import type { BackendProcess } from "../harness/backend-process.ts";
import { runCommand, shimEnv, shimHome } from "../harness/command-process.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { useClaudeInShell } from "../harness/stand-in-claude.ts";
import { ANALYSIS_LEADS_METHOD, type LeadTold, type Leads } from "../src/shared/analysis-leads.ts";
import { ANALYSIS_ASK_METHOD, ANALYSIS_LIST_METHOD, type AnalysisList, type NextPrinted, type RunStarted, type SourceState } from "../src/shared/analysis-runs.ts";
import { DEFAULT_GRAPH_FOLDER } from "../src/shared/graph-settings.ts";
import { SETTINGS_SET_LANGUAGE_METHOD } from "../src/shared/language.ts";
import { SESSIONS_GET_METHOD, SESSIONS_SET_KIND_METHOD, SESSIONS_SET_STATUS_METHOD } from "../src/shared/sessions.ts";
import { apiServed, expect, graphFrame, tabFrameElement, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";
import { worksIn, type GivenWork } from "./given-works.ts";

const ARTIFACTS = fileURLToPath(new URL("./artifacts", import.meta.url));
mkdirSync(ARTIFACTS, { recursive: true });

const idOf = (n: number): string => `0c097000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const [TALK, SECOND, LEAD] = [idOf(1), idOf(2), idOf(9)];
const AT = (minute: number): string => new Date(Date.parse("2026-11-12T10:00:00.000Z") + minute * 60_000).toISOString();

const SAID = [
  "The tiles is still grey when I am go offline. You said fixed, and on my phone it is grey. Always try it on a phone with no network first.",
  "Sixty days, and not more than four hundred megabytes. So store them by zoom and place. Blurry is fine. Grey looks broken.",
  "Please control that the old tiles are gone. Ask me before you clear anything, I said it already. One line at the bottom.",
  "The tiles is small. Later I want to select a region before a trip, like I do with music. Third time you tell me it's fixed.",
];
const find = (n: number, type: string, text: string, quote: string): object => ({ id: `s${n}`, type, text, confidence: "high", about: ["atlas"], quote });
const FINDS = [
  find(1, "decision", "Map tiles are stored on the device under their zoom level and place, never under the full web address.", "So store them by zoom and place"),
  { ...find(2, "decision", "Old tiles are removed after 60 days without use, or when the store grows over 400 MB, whichever comes first.", "Sixty days, and not more than four hundred megabytes"), why: "The phones have little room.", refused: ["30 days: a trip is planned longer ahead"] },
  find(3, "correction", "Every offline fix is tried with the network switched off on a real phone before it counts as done.", "Always try it on a phone with no network first"),
  find(4, "preference", "Nothing is deleted or cleared without asking first, every time.", "Ask me before you clear anything, I said it already"),
  find(5, "preference", "When a tile is missing, show the lower zoom level stretched and blurred, not an empty grey square.", "Blurry is fine. Grey looks broken"),
  find(6, "idea", "Let the user pick a region on the map and load it in advance for a trip.", "Later I want to select a region before a trip"),
  find(7, "fact", "The offline message is one line at the bottom of the map.", "One line at the bottom"),
];
const REVIEW = { decisions: [1, 2, 3, 4, 5, 6].map((n) => ({ find: `s${n}`, decision: "keep" })).concat([{ find: "s7", decision: "drop", reason: "Said once, in passing. It says nothing about later work." } as never]) };
const VERDICTS = [
  { find: "s2", verdict: "replaces", target: "sig-000001", reason: "It is newer" },
  { find: "s3", verdict: "contradicts", target: "sig-000002", reason: "Not both" },
  { find: "s4", verdict: "repeat", target: "sig-000003", reason: "The same" },
];
const lineOf = (quote: string): number => SAID.findIndex((text) => text.includes(quote)) * 2 + 1;
const said = (quote: string, finding: string, type: string, habit: string | null): object => ({ type, language: "en", quote, line: lineOf(quote), finding, ...(habit === null ? {} : { habit }) });
const LANGUAGE = [
  said("The tiles is still grey when I am go offline", "The tiles are still grey when I go offline", "mistake", "singular verb with a plural"),
  said("The tiles is small", "The tiles are small", "mistake", "singular verb with a plural"),
  said("Please control that the old tiles are gone", "Please check that the old tiles are gone", "not-accurate", null),
  { ...said("Third time you tell me it's fixed", "Asks again in short sentences, each with one wish", "style", null), situation: "to an agent, about work that is late" },
];

const OLD = "Old map tiles are removed after 30 days without use.";
const signal = (id: string, value: string, recurrence = 1): object => ({ id, class: "signal", signal_type: "decision", value, confidence: "high", recurrence, sources: Array.from({ length: recurrence }, (_, i) => `0c09${i}111-s01:s1`), status: "active" });
const link = (from: string, rel: string, to: string): object => ({ from, to, rel, evidence: null });
const lines = (all: object[]): string => all.map((one) => `${JSON.stringify(one)}\n`).join("");

/** Sessions beside the first two, each with enough words to be read. */
const OTHERS = [3, 4, 5, 6, 7].map(idOf);
const LONG = "Please look at how the pupils find a picture for their profile, and tell me which of the three ways is the shortest one for them to take.";

test.use({
  seed: {
    async into(sandbox) {
      const cwd = projectFolder(sandbox, "alpha");
      await useClaudeInShell(sandbox);
      const said = (texts: readonly string[]): string => texts.map((text, i) => prompt(text, AT(i * 10), cwd) + answer({ model: "claude-opus-5-6", input: 40_000, at: AT(i * 10 + 5), cwd, text: "It is done now." })).join("");
      await claudeSession(sandbox, TALK, said(SAID));
      await claudeSession(sandbox, SECOND, said(["Go on, please"]));
      for (const id of [...OTHERS, LEAD]) await claudeSession(sandbox, id, said([LONG]));
      const folder = join(sandbox.workspace, DEFAULT_GRAPH_FOLDER);
      await mkdir(folder, { recursive: true });
      const old = [signal("sig-000001", OLD), signal("sig-000002", "Try offline behavior in the browser with the network switched off there. That is enough for every fix, on every phone."), signal("sig-000003", "Nothing is deleted without asking first.", 4)];
      await writeFile(join(folder, "nodes.jsonl"), lines([{ id: "atlas", class: "entity", entity_type: "app", name: "Atlas" }, { id: "talks", class: "entity", entity_type: "session", name: "Some old talks" }, ...old]));
      await writeFile(join(folder, "edges.jsonl"), lines(["sig-000001", "sig-000002", "sig-000003"].flatMap((id) => [link(id, "about", "atlas"), link(id, "extracted_from", "talks")])));
    },
  },
});

type World = { backend: BackendProcess; pomade: FakePomade; sandbox: Sandbox; manifest: { id: string } };
type Results = Partial<Record<"extract" | "review" | "merge" | "language", object>>;
const NOTHING: Results = { extract: { finds: [], entities: [] }, review: { decisions: [] }, merge: { verdicts: [] }, language: { finds: [] } };
const ALL: Results = { extract: { finds: FINDS, entities: [{ id: "atlas", name: "Atlas", type: "app" }] }, review: REVIEW, merge: { verdicts: VERDICTS }, language: { finds: LANGUAGE } };

function world({ backend, pomade, sandbox, manifest }: World) {
  const told = async <T,>(args: readonly string[], stdin?: string): Promise<T> => {
    const run = await runCommand(BUILT_COMMAND, ["analysis", ...args], { ...shimEnv(sandbox, manifest.id, await shimHome(sandbox), null), CLAUDE_CODE_SESSION_ID: LEAD }, stdin);
    expect(run, args.join(" ")).toMatchObject({ code: 0, stderr: "" });
    return JSON.parse(run.stdout) as T;
  };
  const stateOf = async (id: string): Promise<SourceState | undefined> => ((await pomade.fake.callApi(ANALYSIS_LIST_METHOD, {})) as AnalysisList).items.find(({ source }) => source.id === id)?.state;
  const start = async (...ids: string[]): Promise<string> => String((await told<RunStarted>(["start", ...ids.flatMap((id) => ["--session", id])])).run);
  /** All that a run gives now; none: it is over. */
  const next = async (run: string): Promise<GivenWork[]> => worksIn(await told<NextPrinted>(["next", "--run", run]));
  const handIn = (work: unknown, step: string, results: Results): Promise<unknown> => told(["hand-in", "--work", String(work), "--skill", "2"], JSON.stringify(results[step as keyof Results]));
  const end = (run: string): Promise<unknown> => told(["end", "--run", run]);
  return {
    told,
    stateOf,
    start,
    next,
    handIn,
    end,
    async ready(): Promise<void> {
      await apiServed(pomade, () => backend.output());
      for (const id of [TALK, SECOND, LEAD, ...OTHERS]) {
        await expect.poll(() => pomade.fake.callApi(SESSIONS_GET_METHOD, { id }).then((found) => (found as { session: { record: { status: string } | null } }).session.record?.status, () => null), { message: backend.output(), timeout: 15_000 }).toBe("finished");
      }
    },
    async done(...ids: string[]): Promise<void> {
      await pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids, status: "done" });
      for (const id of ids) await expect.poll(() => stateOf(id), { message: backend.output(), timeout: 15_000 }).toBe("waiting");
    },
    /** All steps of the sessions, with these results. */
    async analyze(results: Results, ...ids: string[]): Promise<void> {
      const run = await start(...ids);
      for (let given = await next(run); given.length > 0; given = await next(run)) for (const { work, step } of given) await handIn(work, step, results);
      await end(run);
    },
    show(id: string, results = false): void {
      void pomade.fake.openAppTab({ projectId: "alpha", route: `sessions/${id}${results ? "/results" : ""}` });
    },
  };
}

const part = (tab: FrameLocator) => tab.getByTestId("session-results");
async function shoot(page: Page, tab: FrameLocator, name: string): Promise<void> {
  await part(tab).evaluate((box) => box.scrollIntoView({ block: "start" }));
  await tabFrameElement(page, "alpha").screenshot({ path: join(ARTIFACTS, `results-${name}.png`) });
}
/** How often the window asked the backend for `method` since the last look: the window posts what its frames say in batches. */
function asked(page: Page, method: string): () => number {
  let times = 0;
  page.on("request", (request) => void (times += (request.postData() ?? "").split(`"${method}"`).length - 1));
  return () => {
    const now = times;
    times = 0;
    return now;
  };
}

test("the results of a session are one line, open to all that was found, and each find is marked as wrong and back", async ({ page, openShell, backend, pomade, sandbox, manifest }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1500, height: 1500 });
  const at = world({ backend, pomade, sandbox, manifest });
  await at.ready();
  await at.done(TALK);
  await at.analyze(ALL, TALK);
  const quote = "Sixty days, and not more than four hundred megabytes";
  const run = String((await at.told<RunStarted>(["start", "--stream", "work", "--project", "alpha"])).run);
  await at.told(["hand-in", "--work", String((await at.next(run))[0]?.work)], JSON.stringify({ suggestions: [{ title: "Say “fixed” only after it was tried where it failed", text: "Try it there first.", why: "The user said it.", for: "project", strength: "strong", proof: [{ session: TALK, quote }] }] }));
  await at.end(run);

  const { tabFrame } = await openShell(page);
  at.show(TALK);
  const tab = tabFrame("alpha");
  const box = part(tab);
  const toggle = box.getByTestId("results-toggle");
  await expect(box.getByTestId("results-gave")).toHaveText("6 pieces · 4 language finds · 1 suggestion");
  await expect(box.getByTestId("results-when")).toHaveText(/^Analyzed today, \d\d:\d\d$/);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(box.getByTestId("group-knowledge")).toHaveCount(0);
  await shoot(page, tab, "closed");

  await toggle.click();
  await expect.poll(() => pomade.fake.appTabs.find((one) => one.projectId === "alpha")?.route).toBe(`sessions/${TALK}/results`);
  const pieces = box.getByTestId("knowledge");
  await expect(pieces).toHaveCount(4);
  await expect(pieces.getByTestId("fate")).toHaveText(["Contradicts one", "Replaced one", "New", "New"]);
  await expect(pieces.nth(0)).toContainText("The other one: Try offline behavior in the browser");
  await expect(pieces.nth(1)).toContainText(`The older one: ${OLD}`);
  await expect(pieces.nth(1).locator("blockquote")).toHaveText(`“${quote}”`);
  await expect(box.getByTestId("grounds")).toHaveCount(1);
  await expect(pieces.nth(1).getByTestId("grounds").locator("p")).toHaveText(["Why: The phones have little room.", "Refused: 30 days: a trip is planned longer ahead"]);
  await shoot(page, tab, "open");
  // The rest is read in the Graph, in a tab of its own.
  await expect(box.getByTestId("group-knowledge")).toContainText("Open full list in a new tab6 pieces");
  await expect(box.getByTestId("group-knowledge").getByRole("button", { name: /^Show all/ })).toHaveCount(0);

  const finds = box.getByTestId("find");
  await expect(finds).toHaveCount(4);
  await expect(finds.nth(0)).toContainText("Mistake");
  await expect(finds.nth(0)).toContainText("2 times so far");
  await expect(finds.nth(0).getByTestId("yours").locator("mark")).toHaveText(["is", "am"]);
  await expect(finds.nth(0).getByTestId("better").locator("mark")).toHaveText(["are"]);
  await expect(finds.filter({ hasText: "Not accurate" }).locator("mark")).toHaveText(["control", "check"]);
  await expect(finds.filter({ hasText: "Your style" }).locator("mark")).toHaveCount(0);
  const facts = box.getByTestId("group-facts");
  await expect(facts).toContainText("in 4 turns");
  await expect(facts).toContainText("4 messages");
  await expect(facts).toContainText("None ran");
  // Four turns, each of 10 tokens in, 100 out and 39,990 from the cache.
  await expect(facts.getByTestId("tokens")).toHaveText("440 (160K)");

  // Hidden until asked for.
  await expect(box.getByText("Said once, in passing.")).toHaveCount(0);
  await box.getByTestId("dropped").click();
  await expect(box.getByText("Said once, in passing.")).toBeVisible();
  await box.getByTestId("how").click();
  await expect(box.getByTestId("steps").locator("tbody tr td:first-child")).toHaveText([/^Read the session/, /^Facts/, /^Knowledge/, /^Review/, /^Merge/, /^Language/]);
  await expect(box.getByTestId("steps")).toContainText("3 new · 1 repeat · 1 replaced an older one · 1 contradicts one");
  await expect(box.getByTestId("steps")).toContainText("Reviewer 2");
  await shoot(page, tab, "everything");
  await box.getByTestId("analyze-again").evaluate((button) => button.scrollIntoView({ block: "end" }));
  await tabFrameElement(page, "alpha").screenshot({ path: join(ARTIFACTS, "results-steps.png") });

  // Marked with a note, from the keyboard: Esc closes the field and not the panel, and the focus stays where the work is.
  const first = pieces.nth(0);
  const flag = first.getByRole("button", { name: "Mark as wrong" });
  await flag.click();
  await expect(first.getByTestId("wrong-text")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(first.getByTestId("wrong-text")).toHaveCount(0);
  await expect(flag).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Only for the map");
  await shoot(page, tab, "wrong-note");
  await page.keyboard.press("Enter");
  await expect(first.getByTestId("wrong-note")).toContainText("Marked as wrong: Only for the map");
  await expect(first.getByTestId("wrong-undo")).toBeFocused();
  await expect(tab.getByRole("status")).toContainText("Marked as wrong. Search leaves it out now, for agents too");
  await shoot(page, tab, "marked");
  await finds.nth(0).getByRole("button", { name: "Mark as wrong" }).click();
  await finds.nth(0).getByTestId("wrong-save").click();
  await expect(finds.nth(0).getByTestId("wrong-note")).toHaveText(/^Marked as wrong Undo$/);
  await expect(tab.getByTestId("toast-text")).toHaveText("Marked as wrong");

  // It is kept, and the route has the part open.
  await page.reload();
  await expect(box.getByTestId("wrong-note")).toHaveCount(2);
  await expect(pieces.nth(0).getByTestId("wrong-note")).toContainText("Only for the map");
  await pieces.nth(0).getByTestId("wrong-undo").click();
  await expect(pieces.nth(0).getByTestId("wrong-note")).toHaveCount(0);
  await expect(pieces.nth(0).getByRole("button", { name: "Mark as wrong" })).toBeFocused();
  await expect(tab.getByTestId("toast-text")).toHaveText("The mark is taken back");
  await page.reload();
  await expect(box.getByTestId("wrong-note")).toHaveCount(1);
  await expect(box.getByTestId("results-gave")).toBeInViewport();
  // The card opened at the results: they stand under its head, not behind it.
  await expect(tab.getByTestId("detail-panel")).toHaveAttribute("data-scrolled", "");
  const below = (await tab.getByTestId("detail-head").evaluate((head) => head.getBoundingClientRect().bottom)) - 1;
  expect(await box.evaluate((node) => node.getBoundingClientRect().top)).toBeGreaterThan(below);

  for (const [name, width] of [["three-across", 760], ["narrow", 560], ["narrow-440", 440]] as const) {
    await page.setViewportSize({ width: width + 320, height: 1500 });
    await box.getByTestId("how").click();
    await shoot(page, tab, name);
    await box.getByTestId("steps").evaluate((steps) => steps.scrollIntoView({ block: "end" }));
    await tabFrameElement(page, "alpha").screenshot({ path: join(ARTIFACTS, `results-${name}-steps.png`) });
    // Nothing hangs out of the box, not even in the narrowest tab.
    expect(await box.evaluate((node) => [...node.querySelectorAll("*")].filter((one) => one.getBoundingClientRect().right > node.getBoundingClientRect().right + 1).map((one) => `${one.tagName} ${one.textContent}`))).toEqual([]);
    await box.getByTestId("how").click();
  }

  // Its things open where they are at home.
  const route = (): string | undefined => pomade.fake.appTabs.find((one) => one.projectId === "alpha")?.route;
  await box.getByRole("button", { name: "Say “fixed” only after it was tried where it failed" }).click();
  await expect.poll(route).toMatch(/^analysis\/suggestions\/\d+$/);
  at.show(TALK, true);
  await pieces.nth(1).getByRole("button", { name: OLD }).click();
  await expect.poll(route).toBe("analysis/graph/sig-000001");

  // A mark that is refused goes back, and the toast has the reason.
  at.show(TALK, true);
  await expect(pieces).toHaveCount(4);
  const nodes = join(sandbox.workspace, DEFAULT_GRAPH_FOLDER, "nodes.jsonl");
  const sound = await readFile(nodes);
  await appendFile(nodes, "no line of a graph\n");
  await pieces.nth(2).getByTestId("mark-wrong").click();
  await pieces.nth(2).getByTestId("wrong-save").click();
  await expect(tab.getByTestId("toast-text")).toHaveText(/^It was not marked\. .*nodes\.jsonl/);
  await expect(pieces.nth(2).getByTestId("wrong-note")).toHaveCount(0);
  await expect(pieces.nth(2).getByTestId("mark-wrong")).toBeVisible();

  // The full list is a second tab of the same project, so it comes last.
  await writeFile(nodes, sound);
  await box.getByTestId("open-full-list").click();
  await expect.poll(() => pomade.fake.appTabs.map(({ key, title, projectId, route }) => [key, title, projectId, route])).toEqual([
    [undefined, undefined, "alpha", `sessions/${TALK}/results`],
    ["graph", "Agents · Graph", "alpha", `analysis/graph?session-id=${TALK}`],
  ]);
  const list = await graphFrame(page, pomade, "alpha");
  await expect(list.getByTestId("list-head")).toHaveText(/^All from .*6$/);
  await expect(list.getByTestId("piece-row")).toHaveCount(6);
});

test("a session with no results says why, and offers what can be done", async ({ page, openShell, backend, pomade, sandbox, manifest }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1500, height: 900 });
  const at = world({ backend, pomade, sandbox, manifest });
  const [open, waits, fails, empty, job] = OTHERS as [string, string, string, string, string];
  await at.ready();
  await pomade.fake.callApi(SETTINGS_SET_LANGUAGE_METHOD, { project: "alpha", on: false });
  await pomade.fake.callApi(SESSIONS_SET_KIND_METHOD, { ids: [job], kind: "job" });

  const { tabFrame } = await openShell(page);
  const tab = tabFrame("alpha");
  const box = part(tab);
  const none = box.getByTestId("results-none");
  const now = box.getByTestId("analyze-now");
  const says = async (id: string, name: string, text: string | RegExp, ...buttons: string[]): Promise<void> => {
    at.show(id);
    await expect(box).toHaveAttribute("data-session", id);
    await expect(none).toContainText(text);
    await expect(now).toHaveText(buttons);
    await shoot(page, tab, name);
  };

  await says(job, "job", "Not analyzedA job’s session is never read.");
  await says(open, "finished", "Not analyzed yetA session is analyzed by itself once it is Done.", "Analyze now");

  // Left out only by a run over all that waits.
  await at.done(SECOND);
  await at.analyze(NOTHING);
  await says(SECOND, "skipped", "Not analyzedLeft out: you said only 3 words in it.", "Analyze now");

  await at.done(fails);
  const failed = async (): Promise<void> => {
    const run = await at.start();
    await at.told(["fail", "--work", String((await at.next(run))[0]?.work), "--reason", "The session is very long, and the agent stopped after 2 of its 9 parts"]);
    await at.end(run);
  };
  await failed();
  await says(fails, "tried-once", /Tried today, \d\d:\d\d: The session is very long.* It waits until you start it\./, "Analyze now");
  await failed();
  await failed();
  await says(fails, "failed", /The analysis failedToday, \d\d:\d\d\. Tried three times\. The session is very long/, "Try again");
  for (const width of [560, 440]) {
    await page.setViewportSize({ width: width + 320, height: 900 });
    await shoot(page, tab, `failed-${width}`);
  }
  await page.setViewportSize({ width: 1500, height: 900 });

  await at.done(waits, empty);
  await says(waits, "waits", "It waits. Sessions are analyzed only when you start it.", "Analyze now");
  await at.analyze(NOTHING, empty);
  at.show(empty, true);
  await expect(box.getByTestId("results-gave")).toHaveText("Nothing worth keeping");
  await expect(box.getByTestId("group-knowledge")).toContainText("Nothing that a later session would need.");
  await expect(box.getByTestId("group-language")).toContainText("Off for this project. Settings");
  await shoot(page, tab, "nothing");
  await box.getByRole("button", { name: "Settings" }).click();
  await expect.poll(() => pomade.fake.appTabs.find((one) => one.projectId === "alpha")?.route).toBe("settings");

  // One that is being read, by hand though it is not Done.
  await pomade.fake.callApi(ANALYSIS_ASK_METHOD, { sources: [{ kind: "session", id: open }] });
  await says(open, "asked", "You asked for it. The next run reads it first.", "Analyze now");
  const run = await at.start(open);
  const [given] = await at.next(run);
  await says(open, "running", "Being analyzed nowStep 3 of 5: Knowledge");
  await tab.locator(`[data-session-id="${open}"]`).first().click({ button: "right" });
  await expect(tab.getByRole("menuitem", { name: "Analyze now" })).toBeDisabled();
  await page.keyboard.press("Escape");
  // It goes on under the eyes.
  await at.handIn(given?.work, "extract", NOTHING);
  await expect(box.getByTestId("results-gave")).toHaveText("Nothing worth keeping");
  await at.end(run);

  // A graph folder the app cannot write in holds everything up.
  await appendFile(join(sandbox.workspace, DEFAULT_GRAPH_FOLDER, "nodes.jsonl"), "no line of a graph\n");
  await says(waits, "refused", "It waits: the graph folder cannot be used.", "Analyze now");
  await expect(now).toBeDisabled();
  await expect(now).toHaveAttribute("title", "Choose another graph folder in Settings first");
});

test("Analyze now starts an agent from the panel and from the menu of a row; while a run is on the session waits for its turn", async ({ page, openShell, backend, pomade, sandbox, manifest }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1500, height: 900 });
  const at = world({ backend, pomade, sandbox, manifest });
  const [open, , , , job] = OTHERS as [string, string, string, string, string];
  await at.ready();
  await pomade.fake.callApi(SESSIONS_SET_KIND_METHOD, { ids: [job], kind: "job" });
  const finds = asked(page, "analysis.results");
  const glances = asked(page, "analysis.glance");
  const { tabFrame } = await openShell(page);
  void pomade.fake.openAppTab({ projectId: "alpha", route: "sessions" });
  const tab = tabFrame("alpha");
  const row = (id: string) => tab.locator(`[data-session-id="${id}"]`).first();
  const item = (name: string | RegExp) => tab.getByRole("menuitem", { name });
  const leads = async (): Promise<LeadTold[]> => ((await pomade.fake.callApi(ANALYSIS_LEADS_METHOD, {})) as Leads).leads;

  await expect(row(open)).toBeVisible();
  expect(glances()).toBe(0);
  await row(open).click({ button: "right" });
  await expect(item("Analyze now")).toBeVisible();
  await tabFrameElement(page, "alpha").screenshot({ path: join(ARTIFACTS, "results-row-menu.png") });
  await item("Analyze now").click();
  await expect(tab.getByRole("status")).toContainText("An agent works on it. “Open” in Analysis › Runs shows it.");
  expect(await leads()).toMatchObject([{ what: "sessions", sources: [{ kind: "session", id: open }], ended: null }]);

  // The agent was asked for already, so the next session takes its turn.
  at.show(TALK);
  await part(tab).getByTestId("analyze-now").click();
  await expect(tab.getByRole("status")).toContainText("It is first in line. An agent was started for this already, and begins its run in a moment");
  await expect(part(tab).getByTestId("results-none")).toContainText("You asked for it.");
  expect(await leads()).toHaveLength(1);

  // Closed, the part asks for its line and nothing else; the finds are asked for when it opens.
  expect(glances()).toBeGreaterThan(0);
  await at.analyze(NOTHING, TALK);
  await expect(part(tab).getByTestId("results-gave")).toHaveText("Nothing worth keeping");
  expect(finds()).toBe(0);
  await part(tab).getByTestId("results-toggle").click();
  await expect(part(tab).getByTestId("group-facts")).toBeVisible();
  expect(finds()).toBeGreaterThan(0);
  await part(tab).getByTestId("results-toggle").click();
  await row(TALK).click({ button: "right" });
  await expect(item("Analyze again")).toBeVisible();
  await page.keyboard.press("Escape");
  await row(job).click({ button: "right" });
  await expect(item(/^Change kind/)).toBeVisible();
  await expect(item(/^Analyze/)).toHaveCount(0);
});

test("without its backend the part says so, and shows the line once it answers", async ({ page, openShell, backend, pomade, sandbox, manifest }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  const at = world({ backend, pomade, sandbox, manifest });
  await at.ready();
  const { tabFrame } = await openShell(page);
  at.show(TALK);
  const box = part(tabFrame("alpha"));
  await expect(box.getByTestId("results-none")).toBeVisible();
  await backend.stop();
  // What was known stays.
  await expect(box.getByTestId("results-none")).toContainText("A session is analyzed by itself once it is Done.");
  await box.getByTestId("analyze-now").click();
  await expect(tabFrame("alpha").getByRole("status")).toContainText("It is not analyzed. The app’s background part is not answering.");
  await expect(box.getByTestId("analyze-now")).toBeEnabled();
});
