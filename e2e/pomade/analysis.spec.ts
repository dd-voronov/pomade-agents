// The analysis of sessions inside a real Pomade: Pomade's runtime runs its database, Pomade's shim the command its agents go by, and the
// app's own keeper the agent that "Run now" starts, with no tab until "Open". A session is Done, that agent leads a run to its end from its
// terminal, the finds land in the knowledge graph, and a run over how the work goes ends in a suggestion. The agents are the full-screen stand-in, which records what Pomade
// hands it as Claude Code does.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, test } from "@playwright/test";

import { readManifest } from "../../harness/app.ts";
import { readRunRecord } from "../../src/backend/core/run-record.ts";
import { ANALYSIS_LEADS_METHOD, ANALYSIS_STOP_METHOD, type LeadTold, type Leads } from "../../src/shared/analysis-leads.ts";
import { ANALYSIS_LIST_METHOD, type AnalysisList, type AnalysisResults, type Asked, type NextPrinted, type RunStarted } from "../../src/shared/analysis-runs.ts";
import { ANALYSIS_RUN_METHOD, type RunNowAnswer } from "../../src/shared/analysis-starting.ts";
import { DEFAULT_GRAPH_FOLDER } from "../../src/shared/graph-settings.ts";
import type { DocumentsTold, LanguageFinds } from "../../src/shared/language.ts";
import { SESSIONS_OPEN_METHOD, SESSIONS_SET_STATUS_METHOD, type Session } from "../../src/shared/sessions.ts";
import type { Suggestions } from "../../src/shared/suggestions.ts";
import { AGENT, Desk, type Started } from "./desk.ts";

const SAID = "I am agree with the plan, but every question of the quiz should be read aloud, because Nora learns by ear and not by eye.";
const LETTER = "Dear Nora,\n\nthe quiz is ready, and it depend from you when we begin.\n";
const SKILLS = "Knowledge/_skills/apps/pomade-agents";

/** What the sub-agents of the run hand in, by the step and the kind of source. */
const RESULTS: Record<string, unknown> = {
  "extract session": { finds: [{ id: "s1", type: "preference", text: "The questions of a quiz are read aloud.", confidence: "high", about: ["quizlab"], quote: "every question of the quiz should be read aloud" }], entities: [{ id: "quizlab", name: "QuizLab", type: "app" }] },
  "review session": { decisions: [{ find: "s1", decision: "keep" }] },
  "merge session": { verdicts: [] },
  "language session": { finds: [{ type: "mistake", language: "en", quote: "I am agree with the plan", finding: "I agree with the plan", habit: "to be with a verb" }] },
  "language document": { finds: [{ type: "mistake", language: "en", quote: "it depend from you", finding: "it depends on you", habit: "preposition after a verb" }] },
};

const APP_ID = readManifest().id;

test.describe.configure({ mode: "serial" });

test.describe("the analysis in Pomade", () => {
  let desk: Desk;
  let talk: Started;
  /** The agent that leads, and its session. */
  let lead: { lead: string; id: string };

  const list = async (): Promise<AnalysisList> => (await desk.call(ANALYSIS_LIST_METHOD, {})) as AnalysisList;
  const runNow = async (params: Record<string, unknown> = {}): Promise<RunNowAnswer> => (await desk.call(ANALYSIS_RUN_METHOD, params)) as RunNowAnswer;
  /** What `pomade-agents <args>` answers the agent of session `id` in its terminal. */
  const told = <T>(id: string, args: string): Promise<T> => desk.told<T>(id, args);
  const session = async (id: string): Promise<Session> => {
    const found = await desk.session(id);
    if (found === null) throw new Error(`no session ${id}`);
    return found;
  };
  const leadOf = async (id: string): Promise<LeadTold | undefined> => ((await desk.call(ANALYSIS_LEADS_METHOD, {})) as Leads).leads.find(({ lead: one }) => one === id);
  /** The session of an agent the app started, once it has its first message, as it was given. */
  const begun = async ({ lead: started, launch }: RunNowAnswer): Promise<{ lead: string; id: string }> => {
    const id = (await leadOf(started))?.session ?? "";
    await expect.poll(async () => (await desk.session(id))?.summary.firstMessage?.text, { timeout: 15_000 }).toBe(launch.prompt);
    const recorded = (await readFile(transcriptOf(id), "utf8")).split("\n").find((line) => line.includes('"type":"user"')) ?? "";
    expect(JSON.parse(recorded)).toMatchObject({ message: { content: launch.prompt } });
    return { lead: started, id };
  };
  /** The tab on the agent's session, once it is there beside those of `before`. */
  const newTab = async (before: string[]): Promise<string> => {
    let found: string | undefined;
    await expect.poll(async () => (found = (await desk.tabs()).find((id) => !before.includes(id)))).toBeDefined();
    return found ?? "";
  };
  const transcriptOf = (id: string): string => join(desk.sandbox.home, ".claude/projects", desk.sandbox.workspaceReal.replace(/[^a-zA-Z0-9]/g, "-"), `${id}.jsonl`);

  test.beforeAll(async () => {
    desk = await Desk.open({ claude: true, commands: true, seed: async ({ workspace }) => void (await mkdir(join(workspace, "Knowledge"), { recursive: true })) });
    await desk.goTo("alpha");
  });

  test.afterAll(() => desk.close());

  test("the skills are in the workspace; a session marked Done has its copy and is due, and so is a document put into the folder", async () => {
    for (const name of ["run", "extract", "review", "merge", "language", "work"]) {
      expect(await readFile(join(desk.sandbox.workspace, SKILLS, `analysis-${name}`, "SKILL.md"), "utf8")).toBe(await readFile(new URL(`../../public/skills/analysis-${name}/SKILL.md`, import.meta.url), "utf8"));
    }
    await expect(runNow()).rejects.toThrow("Nothing waits to be analyzed");

    talk = await desk.beginAndRest(SAID);
    expect((await list()).items).toEqual([]);
    await desk.setStatus(talk.id, "done");
    await expect.poll(async () => (await list()).items.map(({ source, state }) => [source.id, state]), { timeout: 20_000 }).toEqual([[talk.id, "waiting"]]);
    expect(existsSync(join(desk.sandbox.workspace, "Apps/pomade-agents/sessions", AGENT, `${talk.id}.tar.gz`))).toBe(true);

    // One a person drops there by hand, in a format that macOS's own programs read.
    const documents = join(desk.sandbox.workspace, "Apps/pomade-agents/documents");
    const plain = join(desk.sandbox.root, "tmp", "letter.txt");
    await writeFile(plain, LETTER);
    execFileSync("/usr/bin/textutil", ["-convert", "docx", plain, "-output", join(documents, "letter.docx")]);
    await expect.poll(async () => (await list()).items.map(({ source, state }) => [source.id, state]), { timeout: 20_000 }).toEqual([[talk.id, "waiting"], ["letter.docx", "waiting"]]);
  });

  test("Run now starts an agent with no tab, which gets the message as it is; its session is a Job, and a second start is refused", async () => {
    const before = await desk.tabs();
    const opened = await runNow();
    expect(opened.launch).toMatchObject({ agentId: "claude", mode: "normal" });
    await expect(runNow()).rejects.toThrow("begins its run in a moment");
    lead = await begun(opened);
    expect(await session(lead.id)).toMatchObject({ kind: "job", live: "working", tab: null, attribution: { projects: [], by: "launched" } });
    expect(await desk.tabs()).toEqual(before);
  });

  test("Open shows it in a tab beside the Agents tab, a second click brings that tab to the front, and closing the tab stops nothing", async () => {
    await desk.goTo("alpha");
    await desk.panel.getByTestId("open-analysis").click();
    const page = desk.page.locator(`[data-testid="app-frame-${APP_ID}"]`).filter({ visible: true }).contentFrame();
    await page.getByTestId("page-analysis-runs").click();
    const runs = await desk.page.getByTestId("tabstrip").getByRole("tab", { selected: true }).getAttribute("data-testid");
    const before = await desk.tabs();
    await page.getByTestId("open-run").click();
    const tabId = await newTab(before);
    // The project one is in stays in front.
    await expect(desk.page.getByTestId("project-alpha")).toHaveAttribute("data-active", "true");
    await expect(desk.tab(tabId)).toHaveAttribute("data-active", "true");
    await expect(desk.page.getByTestId(`attached-status-${tabId}`)).toHaveText("Running");
    await desk.shoot("analysis-open");

    await desk.page.getByTestId(runs ?? "").click();
    await page.getByTestId("open-run").click();
    await expect(desk.tab(tabId)).toHaveAttribute("data-active", "true");
    expect(await desk.tabs()).toHaveLength(before.length + 1);
    await desk.closeDeadTab(tabId);
    expect(await leadOf(lead.lead)).toMatchObject({ ended: null });
    expect(await session(lead.id)).toMatchObject({ live: "working" });

    // So does the button in the session's details, which the backend answers.
    await desk.call(SESSIONS_OPEN_METHOD, { id: lead.id });
    const again = await newTab(before);
    await expect(desk.page.getByTestId("project-alpha")).toHaveAttribute("data-active", "true");
    await expect(desk.tab(again)).toHaveAttribute("data-active", "true");
    await desk.closeDeadTab(again);
  });

  test("that agent leads the run from its terminal, and the finds are in the graph and the database", async () => {
    const { run, streams, waiting, skillNotes } = await told<RunStarted>(lead.id, "analysis start");
    expect({ streams, waiting, skillNotes }).toEqual({ streams: ["knowledge", "language"], waiting: 2, skillNotes: [] });
    await expect(runNow()).rejects.toThrow(`A run is on already: run ${run}`);
    expect((await list()).running).toMatchObject([{ run, session: lead.id }]);

    const done: string[] = [];
    const texts: string[] = [];
    await desk.eachWork(lead.id, run, async (given, task) => {
      const step = `${given.step} ${given.source.kind}`;
      done.push(step);
      expect(task).toContain(join(desk.sandbox.workspace, SKILLS, `analysis-${given.step}`, "SKILL.md"));
      const folder = join(await desk.steps(), `${given.work}`);
      await told(lead.id, `analysis work --id ${given.work} --out ${folder}`);
      texts.push(`${step}: ${await readFile(join(folder, "text.txt"), "utf8").catch(() => "")}`);
      await writeFile(join(folder, "result.json"), JSON.stringify(RESULTS[step]));
      await told(lead.id, `analysis hand-in --work ${given.work} --file ${folder}/result.json --skill 1`);
    });
    expect(done.sort()).toEqual(Object.keys(RESULTS).sort());
    expect(texts.find((text) => text.startsWith("language session"))).toContain(SAID);
    expect(texts.find((text) => text.startsWith("language document"))).toContain("it depend from you");
    const outside = join(desk.sandbox.root, "tmp", "elsewhere");
    const refused = await desk.runs(lead.id, `pomade-agents analysis work --id 1 --out ${outside}`);
    expect(refused).toMatchObject({ code: 2, stderr: expect.stringContaining("only a path inside /tmp/pomade-analysis/") });
    expect(existsSync(outside)).toBe(false);
    await told(lead.id, `analysis end --run ${run}`);

    const nodes = (await readFile(join(desk.sandbox.workspace, DEFAULT_GRAPH_FOLDER, "nodes.jsonl"), "utf8")).trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(nodes.filter((node) => node.class === "signal")).toEqual([expect.objectContaining({ id: "sig-000001", value: "The questions of a quiz are read aloud.", recurrence: 1 })]);
    expect(await list()).toMatchObject({ totals: { analysed: 2, waiting: 0, running: 0, failed: 0 }, lastRun: { run, endedHow: "ended", steps: { done: 5 } } });
    expect(await told<AnalysisResults>(lead.id, `analysis results --session ${talk.id}`)).toMatchObject({ knowledge: [{ signal: "sig-000001", verdict: "new" }], language: [{ quote: "I am agree with the plan" }] });
    expect((await told<LanguageFinds>(lead.id, "analysis language --document letter.docx")).finds).toMatchObject([{ quote: "it depend from you" }]);
    expect((await told<DocumentsTold>(lead.id, "analysis documents")).documents).toMatchObject([{ name: "letter.docx", state: "analysed" }]);

    // The database is written by Pomade's runtime, which is Electron's.
    const pid = (await readRunRecord(join(desk.sandbox.userData, "app-state", "pomade-agents")))?.pid ?? 0;
    expect(execFileSync("/bin/ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" })).toContain("Electron.app");
    const database = new DatabaseSync(join(desk.sandbox.workspace, "Apps/pomade-agents/analysis.sqlite"), { readOnly: true });
    try {
      expect(database.prepare("SELECT (SELECT count(*) FROM finds) AS finds, (SELECT count(*) FROM language_finds) AS language, (SELECT count(*) FROM work WHERE state = 'done') AS works").get()).toEqual({ finds: 1, language: 2, works: 5 });
    } finally {
      database.close();
    }
  });

  test("its turn done, it ends by itself; the session is resumed in the Workspace, and is not analysed even when it is Done", async () => {
    await desk.order(lead.id, "done");
    await expect.poll(async () => (await leadOf(lead.lead))?.ended, { timeout: 30_000 }).toMatchObject({ state: "done", reason: null });
    await expect.poll(async () => (await session(lead.id)).live).toBe("closed");
    await expect.poll(async () => (await desk.status(lead.id))).toBe("done");
    await desk.goTo("__workspace__");
    const resumed = await desk.resume(lead.id);
    expect(await session(lead.id)).toMatchObject({ kind: "job", tab: { tabId: resumed } });
    await desk.closeTab(resumed);
    await desk.call(SESSIONS_SET_STATUS_METHOD, { ids: [lead.id], status: "done" });
    // Its copy is there and its facts are counted, so it was looked at.
    await expect.poll(async () => ((await desk.call("analysis.facts", { id: lead.id }).catch(() => null)) as { user?: unknown } | null)?.user !== undefined, { timeout: 20_000 }).toBe(true);
    expect((await list()).items.map(({ source }) => source.id).sort()).toEqual([talk.id, "letter.docx"].sort());
    expect(await desk.call("analysis.ask", { sources: [{ kind: "session", id: lead.id }] })).toMatchObject({ sources: [{ asked: [] }] } satisfies { sources: Partial<Asked["sources"][number]>[] });
    await expect(runNow()).rejects.toThrow("Nothing waits to be analyzed");
  });

  test("a run over how the work goes: an agent stopped in the middle ends its run, and the next one ends in a suggestion", async () => {
    const sources = [{ kind: "project", id: "alpha" }];
    const lost = await begun(await runNow({ what: "work", sources }));
    const stopped = await told<RunStarted>(lost.id, "analysis start --stream work --project alpha");
    await told(lost.id, `analysis next --run ${stopped.run}`);
    await expect(runNow({ what: "work", sources })).rejects.toThrow(`A run is on already: run ${stopped.run}`);
    await desk.call(ANALYSIS_STOP_METHOD, { lead: lost.lead });
    await expect.poll(async () => (await list()).lastRun).toMatchObject({ run: stopped.run, endedHow: "closed", steps: { stopped: 1 } });

    const opened = await runNow({ what: "work", sources });
    const { id } = await begun(opened);
    const command = / {4}pomade-agents (analysis start .*)/.exec(opened.launch.prompt)?.[1] ?? "";
    expect(command).toBe("analysis start --stream work --project alpha");
    const { run, options } = await told<RunStarted>(id, command);
    expect(options).toEqual({ optimiseFor: "speed" });
    const { assignments: [given] = [] } = await told<NextPrinted>(id, `analysis next --run ${run}`);
    expect(given).toMatchObject({ step: "suggest", model: "opus" });
    const file = join(await desk.steps(), "suggestions.json");
    await writeFile(file, JSON.stringify({ suggestions: [{ title: "Read aloud first", text: "Have each question read aloud before the answers show.", why: "The user said it.", for: "project", strength: "strong", proof: [{ session: talk.id, quote: "every question of the quiz should be read aloud" }] }] }));
    await told(id, `analysis hand-in --work ${given?.works[0] ?? 0} --file ${file} --skill 1`);
    expect((await told<NextPrinted>(id, `analysis next --run ${run}`)).then).toBe("end");
    await told(id, `analysis end --run ${run}`);
    expect(await told<Suggestions>(id, "analysis suggestions")).toMatchObject({ suggestions: [{ title: "Read aloud first", project: "alpha", state: "new" }], waiting: [] });
  });
});
