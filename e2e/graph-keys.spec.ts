// The keys in the Graph's search and the ways there (T-106), over the built backend: a stand-in agent takes two sessions to the graph; the numbers
// of their merge in Runs are the rows the Graph finds, and their language finds are read and copied in Runs. Screenshots land in e2e/artifacts/.

import { mkdirSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { FrameLocator, Locator, Page } from "@playwright/test";

import { BUILT_COMMAND } from "../harness/app.ts";
import { runCommand, shimEnv, shimHome } from "../harness/command-process.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import type { NextPrinted, RunStarted } from "../src/shared/analysis-runs.ts";
import { GRAPH_SEARCH_METHOD, type GraphFound } from "../src/shared/graph-page.ts";
import { SESSIONS_GET_METHOD } from "../src/shared/sessions.ts";
import { apiServed, expect, tabFrameElement, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";
import { worksIn } from "./given-works.ts";

const ARTIFACTS = fileURLToPath(new URL("./artifacts", import.meta.url));
mkdirSync(ARTIFACTS, { recursive: true });

const PLAN = "0c106000-0000-4000-8000-0000000000f1";
const LAMP = "0d106000-0000-4000-8000-0000000000f2";
const AGENT = "0e106000-0000-4000-8000-0000000000f3";
const TITLES: Record<string, string> = { [PLAN]: "Grilling the plan", [LAMP]: "Grilling the lamp" };
const SAID: Record<string, string> = {
  [PLAN]: "Every question is read aloud, and the release goes out on Fridays. Nora learns by ear, so please keep the voice slow for her and for all the others.",
  [LAMP]: "The lamp in the hall turns green. Every question is read aloud. The release goes out on Mondays now. Please make the lamp more big for the last row.",
};

const find = (id: string, text: string, quote: string): object => ({ id, type: "fact", text, confidence: "high", about: ["quizlab"], quote });
const said = (quote: string, finding: string): object => ({ type: "not-natural", language: "en", quote, line: 3, finding });
type Told = { finds: object[]; verdicts: (signalOf: (text: string) => string) => object[]; language: object[] };
const READINGS: Record<string, Told> = {
  [PLAN]: {
    finds: [find("s1", "Every question is read aloud.", "Every question is read aloud"), find("s2", "The release goes out on Fridays.", "the release goes out on Fridays"), find("s3", "Nora learns by ear.", "Nora learns by ear")],
    verdicts: () => [],
    language: [],
  },
  [LAMP]: {
    // The first two say one thing in two ways, so one piece is repeated twice.
    finds: [find("s1", "Every question is read aloud.", "Every question is read aloud"), find("s2", "Questions are spoken by the app.", "question is read aloud"), find("s3", "The release goes out on Mondays.", "The release goes out on Mondays now"), find("s4", "The lamp in the hall turns green.", "The lamp in the hall turns green")],
    verdicts: (signalOf) => [
      ...["s1", "s2"].map((id) => ({ find: id, verdict: "repeat", target: signalOf("Every question is read aloud.") })),
      { find: "s3", verdict: "replaces", target: signalOf("The release goes out on Fridays.") },
      { find: "s4", verdict: "new", reason: "Nothing is known of the lamp" },
    ],
    language: [said("Please make the lamp more big", "Please make the lamp bigger"), said("The release goes out on Mondays now", "The release now goes out on Mondays")],
  },
};

test.use({
  seed: {
    async into(sandbox) {
      const cwd = projectFolder(sandbox, "alpha");
      for (const [i, id] of [PLAN, LAMP].entries()) {
        const at = `2026-11-1${i + 2}T10:0`;
        const turn = (text: string, minute: number): string => prompt(text, `${at}${minute}:00.000Z`, cwd) + answer({ model: "claude-opus-5-6", input: 10, at: `${at}${minute}:30.000Z`, cwd, text: "Noted." });
        await claudeSession(sandbox, id, turn(TITLES[id] ?? "", 0) + turn(SAID[id] ?? "", 1));
      }
      await claudeSession(sandbox, AGENT, prompt("Analyse what is due", "2026-11-14T10:00:00.000Z", cwd));
      // The folder the graph goes into by default is inside this one.
      await mkdir(join(sandbox.workspace, "Knowledge"), { recursive: true });
    },
  },
});

const routeOf = (pomade: FakePomade): string | undefined => pomade.fake.appTabs.find(({ projectId }) => projectId === "alpha")?.route;
const rows = (tab: FrameLocator): Locator => tab.getByTestId("piece-row");
const head = (tab: FrameLocator): Locator => tab.getByTestId("list-head");
const field = (tab: FrameLocator): Locator => tab.getByTestId("graph-search");
const menu = (tab: FrameLocator): Locator => tab.getByTestId("search-menu");
/** What is said twice, for wide and for narrow, as it shows now. */
const gave = (tab: FrameLocator, session: string, what: string): Locator => tab.locator(`[data-id="${session}"] [data-testid="gave-${what}"]:visible`);

let tab: FrameLocator;

test.beforeEach(async ({ page, openShell, pomade, backend, sandbox, manifest }) => {
  test.setTimeout(90_000);
  const env = { ...shimEnv(sandbox, manifest.id, await shimHome(sandbox), null), CLAUDE_CODE_SESSION_ID: AGENT };
  const as = async <T>(args: string[], stdin?: string): Promise<T> => {
    const run = await runCommand(BUILT_COMMAND, ["analysis", ...args], env, stdin);
    expect(run, args.join(" ")).toMatchObject({ code: 0, stderr: "" });
    return JSON.parse(run.stdout) as T;
  };
  await apiServed(pomade, () => backend.output());
  for (const id of [PLAN, LAMP, AGENT]) await expect.poll(() => pomade.fake.callApi(SESSIONS_GET_METHOD, { id }).then(() => true, () => false), { message: backend.output(), timeout: 15_000 }).toBe(true);
  for (const session of [PLAN, LAMP]) {
    const { finds, verdicts, language } = READINGS[session] as Told;
    const { run } = await as<RunStarted>(["start", "--session", session]);
    const known = (await pomade.fake.callApi(GRAPH_SEARCH_METHOD, { replaced: true })) as unknown as GraphFound;
    const results: Record<string, object> = {
      extract: { finds, entities: [{ id: "quizlab", name: "QuizLab", type: "app" }] },
      review: { decisions: finds.map((one) => ({ find: (one as { id: string }).id, decision: "keep" })) },
      merge: { verdicts: verdicts((text) => known.items.find((one) => one.text === text)?.id ?? "") },
      language: { finds: language },
    };
    for (let next = await as<NextPrinted>(["next", "--run", String(run)]); next.then === "do"; next = await as<NextPrinted>(["next", "--run", String(run)])) {
      for (const { work, step } of worksIn(next)) expect(await as(["hand-in", "--work", work], JSON.stringify(results[step]))).toMatchObject({ ok: true });
    }
    await as(["end", "--run", String(run)]);
  }
  await page.clock.install();
  await page.setViewportSize({ width: 1760, height: 900 });
  tab = (await openShell(page)).tabFrame("alpha");
  await go(pomade, "analysis/runs");
});

async function go(pomade: FakePomade, route: string): Promise<void> {
  void pomade.fake.openAppTab({ projectId: "alpha", route });
  await expect(tab.getByTestId(route.startsWith("analysis/graph") ? "graph" : "runs")).toBeVisible();
}
async function openSteps(session: string): Promise<void> {
  const details = tab.locator(`[data-id="${session}"]`).getByTestId("run-details");
  await expect(details).toBeVisible();
  if ((await details.getAttribute("aria-expanded")) === "false") await details.click();
  await expect(details).toHaveAttribute("aria-expanded", "true");
}
async function shoot(page: Page, name: string): Promise<void> {
  const frame = tabFrameElement(page, "alpha");
  for (const width of [1440, 980, 560]) {
    await frame.evaluate((el, px) => void Object.assign(el.style, { width: `${px}px`, flex: "none" }), width);
    await expect.poll(() => tab.locator("body").evaluate((of) => of.scrollWidth - of.clientWidth), `${name} at ${width}`).toBe(0);
    await frame.screenshot({ path: `${ARTIFACTS}/keys-${name}-${width}.png`, animations: "disabled" });
  }
  await frame.evaluate((el) => void Object.assign(el.style, { width: "", flex: "" }));
}

test("the numbers of the merge in Runs are the rows found in the Graph, in the same tab", async ({ page, pomade }) => {
  await openSteps(PLAN);
  await openSteps(LAMP);
  await expect(tab.locator(`[data-id="${LAMP}"]`).getByTestId("step").filter({ hasText: "Merge" }).locator("td").nth(1)).toHaveText("1 new · 2 repeats of 1 piece · 1 replaced an older one");
  await shoot(page, "runs");
  const cases: [session: string, outcome: string, words: string, title: string, found: number][] = [
    [PLAN, "new", "3 new", `New from ${TITLES[PLAN]}`, 3],
    [LAMP, "new", "1 new", `New from ${TITLES[LAMP]}`, 1],
    [LAMP, "repeat", "2 repeats of 1 piece", `Repeats from ${TITLES[LAMP]}`, 1],
    [LAMP, "replaces", "1 replaced an older one", `Replaced an older one from ${TITLES[LAMP]}`, 1],
  ];
  for (const [session, outcome, words, title, found] of cases) {
    await openSteps(session);
    await expect(gave(tab, session, outcome)).toHaveText(words);
    await gave(tab, session, outcome).click();
    await expect.poll(() => routeOf(pomade)).toBe(`analysis/graph?session-id=${session}&outcome=${outcome}`);
    await expect(head(tab)).toHaveText(`${title}${found}`);
    await expect(rows(tab)).toHaveCount(found);
    await expect(tab.getByTestId("chip-session-id")).toContainText(TITLES[session] ?? "");
    await go(pomade, "analysis/runs");
  }
  expect(pomade.fake.appTabs).toHaveLength(1);

  // The same link again does not stand under what was filtered meanwhile.
  await go(pomade, "analysis/graph");
  await field(tab).fill("nothing like it");
  await expect(rows(tab)).toHaveCount(0);
  await go(pomade, "analysis/runs");
  await openSteps(LAMP);
  await gave(tab, LAMP, "replaces").click();
  await expect(rows(tab)).toHaveCount(1);

  // One that is marked as wrong since is left out, and the page says so.
  await go(pomade, `analysis/graph?session-id=${PLAN}&outcome=new`);
  await rows(tab).filter({ hasText: "Nora learns by ear." }).click();
  await expect.poll(() => routeOf(pomade)).toMatch(new RegExp(`^analysis/graph/sig-\\d+\\?session-id=${PLAN}&outcome=new$`));
  await tab.getByTestId("mark-wrong").click();
  await tab.getByTestId("wrong-save").click();
  await expect(head(tab)).toHaveText(`New from ${TITLES[PLAN]}2`);
  await expect(tab.getByTestId("graph-left-out")).toHaveText("1 marked as wrong is left out. Show it");
  await tab.getByTestId("node-close").click();
  await shoot(page, "left-out");
  await tab.getByTestId("graph-left-out").getByRole("button").click();
  await expect(head(tab)).toHaveText(`New from ${TITLES[PLAN]}, marked as wrong1`);
  await expect(rows(tab)).toHaveText(/Nora learns by ear\./);
});

test("keys become chips among the words, stay in the route, and give their place to one another", async ({ page, pomade }) => {
  await go(pomade, "analysis/graph");
  await field(tab).click();
  await expect(menu(tab).getByRole("option")).toHaveText([/^session-name:/, /^session-id:/, /^outcome:/]);
  await shoot(page, "menu");
  await tab.getByTestId("search-option-session-name").click();
  await expect(field(tab)).toHaveValue("session-name:");
  await expect(menu(tab).getByRole("option")).toHaveText([/^Grilling the lamp/, /^Grilling the plan/]);
  await page.keyboard.type("grilling");
  await expect(menu(tab).getByRole("option")).toHaveText(["All 2 with “grilling” in their name5 pieces", /^Grilling the lamp.*3 pieces$/, /^Grilling the plan.*3 pieces$/]);
  await expect(head(tab)).toHaveText("All from 2 sessions named “grilling”5");
  await shoot(page, "sessions");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(tab.getByTestId("chip-session-name")).toHaveText("session-name:grilling");
  await expect(field(tab)).toHaveValue("");
  await expect.poll(() => routeOf(pomade)).toBe("analysis/graph?session-name=grilling");

  // A name with a space in quotes, with an outcome and words beside it.
  await page.keyboard.press("Backspace");
  await expect(tab.getByTestId("chip-session-name")).toHaveCount(0);
  await page.keyboard.type('session-name:"the lamp" outcome:repeat aloud');
  await expect(tab.getByTestId("chip-session-name")).toHaveText("session-name:the lamp");
  await expect(tab.getByTestId("chip-outcome")).toHaveText("outcome:repeat");
  await expect(head(tab)).toHaveText("Repeats from the session named “the lamp” with “aloud”1");
  await expect(rows(tab)).toHaveText(/Every question is read aloud\./);
  await shoot(page, "chips");
  await page.reload();
  await expect(tab.getByTestId("chip-session-name")).toHaveText("session-name:the lamp");
  await expect(head(tab)).toHaveText("Repeats from the session named “the lamp”1");

  // An id takes the place of the name; pasted whole it needs no more.
  await field(tab).fill(`session-id:${PLAN}`);
  await expect(tab.getByTestId("chip-session-id")).toHaveText("session:Grilling the plan");
  await expect(tab.getByTestId("chip-session-id")).toHaveAttribute("title", `Grilling the plan\nsession-id:${PLAN}`);
  await expect(tab.getByTestId("chip-session-name")).toHaveCount(0);
  await expect(tab.getByTestId("graph-nothing")).toHaveText("Nothing in the graph matches.");
  await tab.getByTestId("chip-x-outcome").click();
  await expect(head(tab)).toHaveText("All from Grilling the plan3");
  // The page's own button in the bar leaves the search as it is, and so does the map.
  await tab.getByTestId("page-analysis-graph").click();
  await expect.poll(() => routeOf(pomade)).toBe(`analysis/graph?session-id=${PLAN}`);

  await field(tab).fill("session-name:nobody ");
  await expect(tab.getByTestId("graph-nothing")).toHaveText("No session has “nobody” in its name.");
  await field(tab).fill("session-id:0c1060ff ");
  await expect(tab.getByTestId("graph-nothing")).toHaveText("The graph knows no session with this id.");
  await tab.getByTestId("search-clear").click();
  await expect(field(tab)).toBeFocused();
  await expect(menu(tab)).toHaveCount(0);
  await expect(head(tab)).toContainText("Added or changed last");
  await expect.poll(() => routeOf(pomade)).toBe("analysis/graph");
});

test("a click into a search with a chip shows the keys again for three seconds", async ({ page, pomade }) => {
  await go(pomade, `analysis/graph?session-id=${LAMP}`);
  await expect(tab.getByTestId("chip-session-id")).toHaveText("session:Grilling the lamp");
  await expect(menu(tab)).toHaveCount(0);
  await field(tab).click();
  await expect(menu(tab).getByRole("option")).toHaveCount(3);
  await expect(tab.getByTestId("search-option-session-name")).toContainText("Takes the place of session: Grilling the lamp");
  await expect(tab.getByTestId("search-option-session-id")).toContainText("Takes the place of session: Grilling the lamp");
  await expect(tab.getByTestId("search-option-outcome")).toContainText("What became of a find");
  await shoot(page, "again");
  await page.clock.fastForward(3000);
  await expect(menu(tab)).toHaveCount(0);

  // They stay under the pointer, and while the arrows go through them.
  await field(tab).click();
  await tab.getByTestId("search-option-session-id").hover();
  await page.clock.fastForward(20_000);
  await expect(menu(tab)).toBeVisible();
  await field(tab).hover();
  await page.clock.fastForward(3000);
  await expect(menu(tab)).toHaveCount(0);
  await field(tab).click();
  await page.keyboard.press("ArrowUp");
  await page.clock.fastForward(20_000);
  await expect(tab.getByTestId("search-option-outcome")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(field(tab)).toHaveValue("outcome:");
  await menu(tab).getByRole("option", { name: /^repeat/ }).click();
  await expect(head(tab)).toHaveText("Repeats from Grilling the lamp1");

  // Words that are there stay before the key.
  await page.keyboard.type("aloud");
  await expect(menu(tab)).toHaveCount(0);
  await field(tab).click();
  await tab.getByTestId("search-option-outcome").click();
  await expect(field(tab)).toHaveValue("aloud outcome:");
});

test("the language finds of a session are read, marked and copied over Runs", async ({ page }) => {
  await openSteps(LAMP);
  const opener = gave(tab, LAMP, "language");
  await expect(opener).toHaveText("2 finds");
  await opener.click();
  const popup = tab.getByTestId("language-popup");
  await expect(popup.getByRole("heading")).toHaveText("Grilling the lamp");
  await expect(popup.getByTestId("find")).toHaveCount(2);
  expect(await popup.getByTestId("better").first().evaluate((el) => getComputedStyle(el).userSelect)).toBe("text");
  const copy = popup.getByTestId("copy-find").first();
  await copy.click();
  await expect(copy).toHaveText("Copied");
  await shoot(page, "language");

  // What is on the clipboard is told by the field it is pasted into.
  await popup.getByTestId("mark-wrong").last().click();
  const note = popup.getByTestId("wrong-text");
  await expect(note).toBeFocused();
  await page.keyboard.press("ControlOrMeta+V");
  await expect(note).toHaveValue("Please make the lamp bigger");
  await page.keyboard.press("Escape");
  await expect(note).toHaveCount(0);
  await expect(popup).toBeVisible();
  await popup.getByTestId("mark-wrong").last().click();
  await popup.getByTestId("wrong-save").click();
  await expect(popup.getByTestId("wrong-note")).toContainText("Marked as wrong");
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.click();
  await popup.getByTestId("language-close").click();
  await expect(popup).toHaveCount(0);
});
