// How an analysis is started, over the built backend with its keeper: the agent "Run now" starts with no tab, how it ends and the kind its session has, Runner's job file as the
// place of the schedule, a session that is read once more, and "how we work" from Run now to a suggestion.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { BUILT_COMMAND } from "../harness/app.ts";
import { placeShim, runCommand, shimEnv, shimHome, type CommandRun } from "../harness/command-process.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { agentRuns, orderAgent, useClaudeInShell } from "../harness/stand-in-claude.ts";
import { isAnalysisList, isAnalysisResults, isAnalysisSchedule, isForAgent, isLeads, isRunNowAnswer, isSuggestion, isSuggestions } from "../src/shared/analysis-answers.ts";
import { ANALYSIS_LEADS_METHOD, ANALYSIS_STOP_METHOD, type LeadTold, type Leads } from "../src/shared/analysis-leads.ts";
import { ANALYSIS_LIST_METHOD, ANALYSIS_RESULTS_METHOD, type AnalysisList, type AnalysisResults, type Asked, type NextPrinted, type RunStarted, type WorkAnswer } from "../src/shared/analysis-runs.ts";
import { ANALYSIS_RUN_METHOD, ANALYSIS_SCHEDULE_METHOD, type AnalysisSchedule, type RunNowAnswer } from "../src/shared/analysis-starting.ts";
import { SETTINGS_SET_LANGUAGE_METHOD } from "../src/shared/language.ts";
import { LIVE_NOW_LIST_METHOD } from "../src/shared/live-now.ts";
import { SESSIONS_GET_METHOD, SESSIONS_SET_STATUS_METHOD, type Session } from "../src/shared/sessions.ts";
import { SUGGESTIONS_FOR_AGENT_METHOD, SUGGESTIONS_METHOD, SUGGESTION_ACCEPT_METHOD, SUGGESTION_METHOD, SUGGESTION_TAKE_BACK_METHOD, type Suggestions } from "../src/shared/suggestions.ts";
import { apiServed, expect, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";
import { firstIn, readFirst } from "./given-works.ts";

const TALK = "0c090000-0000-4000-8000-0000000000f1";
const LEAD = "0c090000-0000-4000-8000-0000000000f2";
const AT = "2026-11-12T10:00:00.000Z";
const SAID = "Every question of the quiz should be read aloud before the answers show, because Nora learns by ear and not by eye.";
const FIND = { id: "s1", type: "preference", text: "The questions of a quiz are read aloud before the answers show.", confidence: "high", about: ["quizlab"], quote: "Every question of the quiz should be read aloud" };
const JOB = "Apps/pomade-runner/jobs/session-analysis.md";

const command = async (sandbox: Sandbox, appId: string, args: readonly string[], stdin?: string): Promise<CommandRun> =>
  runCommand(BUILT_COMMAND, ["analysis", ...args], { ...shimEnv(sandbox, appId, await shimHome(sandbox), null), CLAUDE_CODE_SESSION_ID: LEAD }, stdin);
/** The last agent that was started, for a kind of start. */
const leadOf = async (pomade: FakePomade, what = "sessions"): Promise<LeadTold> => {
  const { leads } = (await pomade.fake.callApi(ANALYSIS_LEADS_METHOD, {})) as Leads;
  const [found] = leads.filter((one) => one.what === what).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
  if (found === undefined) throw new Error(`no agent leads ${what}`);
  return found;
};
async function told<T>(sandbox: Sandbox, appId: string, args: readonly string[], stdin?: string): Promise<T> {
  const run = await command(sandbox, appId, args, stdin);
  expect(run, args.join(" ")).toMatchObject({ code: 0, stderr: "" });
  return JSON.parse(run.stdout) as T;
}

test.use({
  seed: {
    async into(sandbox) {
      const cwd = projectFolder(sandbox, "alpha");
      await claudeSession(sandbox, TALK, prompt(SAID, AT, cwd) + answer({ model: "claude-opus-5-6", input: 10, at: AT, cwd, text: "The app reads each question aloud now." }));
      await mkdir(join(sandbox.workspace, "Knowledge"), { recursive: true });
      await useClaudeInShell(sandbox);
    },
  },
});

test("Run now starts one agent with no tab, which leads a run from its session, a Job and never analysed; a session read once more keeps both readings", async ({ backend, pomade, sandbox, manifest }) => {
  const as = <T>(args: readonly string[], stdin?: string): Promise<T> => told<T>(sandbox, manifest.id, args, stdin);
  const list = async (): Promise<AnalysisList> => (await pomade.fake.callApi(ANALYSIS_LIST_METHOD, {})) as AnalysisList;
  const get = (id: string): Promise<Session | null> => pomade.fake.callApi(SESSIONS_GET_METHOD, { id }).then((found) => (found as { session: Session }).session, () => null);
  await apiServed(pomade, () => backend.output());
  await expect.poll(async () => (await get(TALK))?.record?.status, { message: backend.output() }).toBe("finished");
  // One stream is enough here.
  await pomade.fake.callApi(SETTINGS_SET_LANGUAGE_METHOD, { project: "alpha", on: false });
  await expect(pomade.fake.callApi(ANALYSIS_RUN_METHOD, {})).rejects.toThrow("Nothing waits to be analyzed");
  await pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [TALK], status: "done" });
  await expect.poll(async () => (await list()).totals.waiting, { message: backend.output(), timeout: 15_000 }).toBe(1);

  await placeShim(sandbox, manifest.id, "pomade-agents", BUILT_COMMAND);
  const { launch, lead: started } = (await pomade.fake.callApi(ANALYSIS_RUN_METHOD, {})) as RunNowAnswer;
  expect(launch).toMatchObject({ agentId: "claude", mode: "normal", model: "sonnet" });
  expect(pomade.fake.openedAgentTabs).toEqual([]);
  const its = (await leadOf(pomade)).session ?? "";
  expect(await leadOf(pomade)).toMatchObject({ lead: started, app: manifest.id, run: null, waitsSince: null, ended: null });
  await expect.poll(async () => await get(its), { message: backend.output(), timeout: 15_000 }).toMatchObject({ kind: "job", live: "working", attribution: { projects: [], by: "launched" }, summary: { firstMessage: { text: launch.prompt } } });
  expect(await pomade.fake.callApi(LIVE_NOW_LIST_METHOD, {})).toMatchObject({ rows: [{ kind: "run", name: "Session analysis", app: manifest.id, terminal: started, project: "__workspace__", sessionId: its }] });
  expect(launch.prompt).toContain("read `Knowledge/_skills/apps/pomade-agents/analysis-run/SKILL.md` and follow it");
  await expect(pomade.fake.callApi(ANALYSIS_RUN_METHOD, {})).rejects.toThrow("begins its run in a moment");

  // The session is the analysis' own from its first message on: before its run began, and with an answer of the user's in it.
  const at = new Date().toISOString();
  await claudeSession(sandbox, LEAD, prompt(launch.prompt, at, sandbox.workspaceReal));
  await expect.poll(async () => (await get(LEAD))?.kind, { message: backend.output(), timeout: 15_000 }).toBe("job");
  await claudeSession(sandbox, LEAD, prompt(`${SAID} Go on, please.`, at, sandbox.workspaceReal));
  await expect.poll(async () => (await get(LEAD))?.summary.prompts, { message: backend.output(), timeout: 15_000 }).toBe(2);
  expect((await get(LEAD))?.kind).toBe("job");
  expect(await as<Asked>(["ask", "--session", LEAD])).toMatchObject({ sources: [{ asked: [] }] });

  /** Do all that a run gives. */
  const lead = async (args: readonly string[], verdicts: unknown[]): Promise<void> => {
    const { run, limit } = await as<RunStarted>(args);
    expect(limit).toBe(10);
    await expect(pomade.fake.callApi(ANALYSIS_RUN_METHOD, {})).rejects.toThrow(`A run is on already: run ${run}`);
    const results: Record<string, unknown> = { extract: { finds: [FIND], entities: [{ id: "quizlab", name: "QuizLab", type: "app" }] }, review: { decisions: [{ find: "s1", decision: "keep" }] }, merge: { verdicts } };
    for (const [step, result] of Object.entries(results)) {
      const given = firstIn(await as<NextPrinted>(["next", "--run", String(run)]));
      expect(given.step).toBe(step);
      await as(["hand-in", "--work", given.work, "--skill", `v${run}`], JSON.stringify(result));
    }
    await as(["end", "--run", String(run)]);
  };
  // Its own command, in its own terminal: the run is known to be of its session, though it has no tab.
  const begun = await agentRuns(sandbox, its, "pomade-agents analysis start");
  expect(begun, begun.stderr).toMatchObject({ code: 0 });
  const { run: first } = JSON.parse(begun.stdout) as RunStarted;
  await expect.poll(() => leadOf(pomade)).toMatchObject({ run: first, sources: [] });
  await agentRuns(sandbox, its, `pomade-agents analysis next --run ${first}`);
  expect((await leadOf(pomade)).sources).toEqual([{ kind: "session", id: TALK }]);
  // The user stops it: what it had been given is no failed try, and is given out again.
  await pomade.fake.callApi(ANALYSIS_STOP_METHOD, { lead: started });
  expect(await leadOf(pomade)).toMatchObject({ run: first, ended: { state: "stopped-by-you", reason: null } });
  expect(await list()).toMatchObject({ running: [], lastRun: { run: first, endedHow: "closed" }, totals: { waiting: 1 } });
  expect((await list()).items[0]?.streams.find(({ stream }) => stream === "knowledge")?.attempts ?? 0).toBe(0);
  await expect.poll(async () => (await get(its))?.live).toBe("closed");

  await lead(["start"], []);
  await expect(pomade.fake.callApi(ANALYSIS_RUN_METHOD, {})).rejects.toThrow("Nothing waits to be analyzed");

  const again = await as<RunNowAnswer>(["run", "--session", TALK, "--again"]);
  expect(again.launch.prompt).toContain(`pomade-agents analysis start --session ${TALK}`);
  // One that ends its turn without a run is ended, and says so.
  await expect.poll(async () => (await get((await leadOf(pomade)).session ?? ""))?.kind, { timeout: 15_000 }).toBe("job");
  await orderAgent(sandbox, (await leadOf(pomade)).session ?? "", "done");
  await expect.poll(async () => (await leadOf(pomade)).ended, { timeout: 20_000 }).toMatchObject({ state: "failed", reason: "the agent ended its turn without beginning a run" });
  expect(isLeads(await pomade.fake.callApi(ANALYSIS_LEADS_METHOD, {}))).toBe(true);
  await lead(["start", "--session", TALK], [{ find: "s1", verdict: "repeat", target: "sig-000001", reason: "It says the same" }]);
  const { readings, knowledge } = await as<AnalysisResults>(["results", "--session", TALK]);
  expect(readings).toMatchObject([{ number: 1, askedAt: null, skills: { extract: ["v2"] } }, { number: 2, skills: { extract: ["v3"] } }]);
  expect(knowledge.map(({ reading, verdict, signal }) => [reading, verdict, signal])).toEqual([[1, "new", "sig-000001"], [2, "repeat", "sig-000001"]]);
});

test("Run now for how we work goes from its agent to a suggestion, by the set aim, and its schedule has a job of its own", async ({ backend, pomade, sandbox, manifest }) => {
  const as = <T>(args: readonly string[], stdin?: string): Promise<T> => told<T>(sandbox, manifest.id, args, stdin);
  await apiServed(pomade, () => backend.output());
  await expect.poll(() => pomade.fake.callApi(SESSIONS_GET_METHOD, { id: TALK }).then((found) => (found as { session: Session }).session.record?.status, () => null), { message: backend.output() }).toBe("finished");
  await expect(pomade.fake.callApi(ANALYSIS_RUN_METHOD, { what: "work" })).rejects.toThrow("Nothing waits to be analyzed");
  await pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [TALK], status: "done" });
  await expect.poll(async () => (await as<Suggestions>(["suggestions"])).unread.sessions, { message: backend.output(), timeout: 15_000 }).toBe(1);
  await expect(pomade.fake.callApi(ANALYSIS_RUN_METHOD, { what: "work" })).rejects.toThrow("Nothing waits to be analyzed");
  await readFirst(as);
  expect((await as<Suggestions>(["suggestions"])).waiting).toEqual([{ project: "alpha", sessions: 1 }]);

  await mkdir(join(sandbox.workspace, "Apps/pomade-runner"), { recursive: true });
  expect(await as<AnalysisSchedule>(["schedule", "--for", "work", "--on", "--weekly", "fri@18:00", "--aim", "effort"])).toMatchObject({ sessions: { exists: false }, work: { exists: true, on: true, schedule: { weekly: { days: ["fri"], at: "18:00" } } }, aim: "effort" });
  const job = await readFile(join(sandbox.workspace, "Apps/pomade-runner/jobs/how-we-work.md"), "utf8");
  expect(job).toContain("enabled: true");
  expect(job).toContain("pomade-agents analysis start --stream work\n");

  // A project that is named is looked at though nothing stands out in it.
  const { launch } = await as<RunNowAnswer>(["run", "--for", "work", "--project", "alpha"]);
  expect(launch.prompt).toContain("read `Knowledge/_skills/apps/pomade-agents/analysis-run/SKILL.md` and follow it");
  const begun = / {4}pomade-agents analysis (.*)/.exec(launch.prompt)?.[1]?.split(" ") ?? [];
  expect(begun).toEqual(["start", "--stream", "work", "--project", "alpha"]);
  await as(["stop", "--lead", (await leadOf(pomade, "work")).lead]);
  const look = async (args: readonly string[], aim: string, suggestions: unknown[]): Promise<void> => {
    const { run, options, limit } = await as<RunStarted>(args);
    expect({ options, limit }).toEqual({ options: { optimiseFor: aim }, limit: 100 });
    await expect(pomade.fake.callApi(ANALYSIS_RUN_METHOD, { what: "work" })).rejects.toThrow(`A run is on already: run ${run}`);
    const { work } = firstIn(await as<NextPrinted>(["next", "--run", String(run)]));
    expect(await as<WorkAnswer>(["work", "--id", work])).toMatchObject({ assignment: { step: "suggest", source: { kind: "project", id: "alpha" } }, material: { optimiseFor: aim, sessions: [{ id: TALK }] } });
    await as(["hand-in", "--work", work], JSON.stringify({ suggestions }));
    await as(["end", "--run", String(run)]);
  };
  await look(begun, "effort", [{ title: "Read aloud first", text: "Have each question read aloud before the answers show.", why: "The user said it.", for: "project", strength: "strong", proof: [{ session: TALK, quote: FIND.quote }] }]);
  expect(await as<Suggestions>(["suggestions"])).toMatchObject({ suggestions: [{ optimisedFor: "effort", state: "new" }], waiting: [] });
  await expect(pomade.fake.callApi(ANALYSIS_RUN_METHOD, { what: "work" })).rejects.toThrow("Nothing waits to be analyzed");

  // Once more, with an aim of its own.
  const again = await as<RunNowAnswer>(["run", "--for", "work", "--project", "alpha", "--again", "--aim", "tokens"]);
  expect(again.sources).toMatchObject([{ asked: ["work"], why: null }]);
  await as(["stop", "--lead", (await leadOf(pomade, "work")).lead]);
  await look(/ {4}pomade-agents analysis (.*)/.exec(again.launch.prompt)?.[1]?.split(" ") ?? [], "tokens", []);
  const suggestions = await as<Suggestions>(["suggestions"]);
  expect(suggestions.totals).toEqual({ new: 1, accepted: 0, applied: 0, refused: 0 });

  // The guards of the pages take what they ask for.
  const ask = (method: string, params: object = {}): Promise<unknown> => pomade.fake.callApi(method, params as never);
  expect(isRunNowAnswer(again)).toBe(true);
  expect(isAnalysisList(await ask(ANALYSIS_LIST_METHOD))).toBe(true);
  expect(isAnalysisSchedule(await ask(ANALYSIS_SCHEDULE_METHOD))).toBe(true);
  expect(isAnalysisResults(await ask(ANALYSIS_RESULTS_METHOD, { kind: "session", id: TALK }))).toBe(true);
  expect(isSuggestions(await ask(SUGGESTIONS_METHOD))).toBe(true);
  const id = suggestions.suggestions[0]?.id;
  for (const method of [SUGGESTION_METHOD, SUGGESTION_ACCEPT_METHOD, SUGGESTION_TAKE_BACK_METHOD]) expect(isSuggestion(await ask(method, { id })), method).toBe(true);
  expect(isForAgent(await ask(SUGGESTIONS_FOR_AGENT_METHOD, { project: "alpha" }))).toBe(true);
});

test("the schedule is what Runner's job file says, whoever wrote it, and all else in the file stays", async ({ backend, pomade, sandbox, manifest }) => {
  const schedule = (...args: string[]): Promise<AnalysisSchedule> => told<AnalysisSchedule>(sandbox, manifest.id, ["schedule", ...args]);
  const next = async (): Promise<string | null> => ((await pomade.fake.callApi(ANALYSIS_LIST_METHOD, {})) as AnalysisList).next.sessions;
  const file = join(sandbox.workspace, JOB);
  await apiServed(pomade, () => backend.output());
  expect(await schedule()).toMatchObject({ noRunner: expect.stringContaining("install Runner"), sessions: { exists: false } });
  expect(await command(sandbox, manifest.id, ["schedule", "--on"])).toMatchObject({ code: 1, stderr: expect.stringContaining("install Runner") });

  await mkdir(join(sandbox.workspace, "Apps/pomade-runner"), { recursive: true });
  expect(await schedule()).toMatchObject({ noRunner: null, sessions: { on: false, schedule: { daily: { at: "3:00" } }, next: null }, sessionsPerRun: 10 });
  expect(await next()).toBeNull();
  expect(await schedule("--on", "--limit", "20")).toMatchObject({ sessions: { exists: true, on: true }, sessionsPerRun: 20 });
  expect(new Date((await next()) ?? "").getHours()).toBe(3);

  // The user takes another schedule in Runner, and adds words of their own.
  const theirs = (await readFile(file, "utf8")).replace(/ {2}daily:.*(\n {4}.*)*/, "  weekly: { days: [mon, wed], at: 6:30 } # after the backup").concat("\nBe brief.\n");
  await writeFile(file, theirs);
  expect(await schedule()).toMatchObject({ sessions: { on: true, schedule: { weekly: { days: ["mon", "wed"], at: "6:30" } }, words: "every Mon and Wed at 6:30" } });
  expect(await schedule("--off")).toMatchObject({ sessions: { on: false } });
  expect(await readFile(file, "utf8")).toBe(theirs.replace("enabled: true", "enabled: false"));
  expect(await schedule("--daily", "02:30")).toMatchObject({ sessions: { on: false, schedule: { daily: { at: "2:30" } } } });
  expect(await schedule("--monthly", "1,first-mon@9:00,18:00", "--limit", "all")).toMatchObject({ sessions: { schedule: { monthly: { days: [1, "first mon"], at: ["9:00", "18:00"] } }, words: "monthly on the 1st and the first Monday at 9:00 and 18:00" }, sessionsPerRun: "all" });
  expect(await readFile(file, "utf8")).toContain("\nBe brief.\n");

  await writeFile(file, "---\nkind: [\n---\n");
  expect(await command(sandbox, manifest.id, ["schedule", "--on"])).toMatchObject({ code: 1, stderr: expect.stringContaining("cannot be used") });
  expect(await readFile(file, "utf8")).toBe("---\nkind: [\n---\n");
});

test("a session that is not Done and still being written is read as far as its whole lines go, and the rest when it is asked again", async ({ backend, pomade, sandbox, manifest }) => {
  const as = <T>(args: readonly string[], stdin?: string): Promise<T> => told<T>(sandbox, manifest.id, args, stdin);
  const get = (): Promise<Session | null> => pomade.fake.callApi(SESSIONS_GET_METHOD, { id: TALK }).then((found) => (found as { session: Session }).session, () => null);
  await apiServed(pomade, () => backend.output());
  await expect.poll(async () => (await get())?.record?.status, { message: backend.output() }).toBe("finished");
  await pomade.fake.callApi(SETTINGS_SET_LANGUAGE_METHOD, { project: "alpha", on: false });
  await expect.poll(() => pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [TALK], status: "active" }).then(() => true, () => false)).toBe(true);
  const cwd = projectFolder(sandbox, "alpha");
  const line = prompt("And the answers are read aloud too.", AT, cwd).trimEnd();
  const half = Math.floor(line.length / 2);
  await claudeSession(sandbox, TALK, line.slice(0, half));

  /** What a run over the named session reads, found empty. */
  const read = async (): Promise<{ from: number; through: number; text: string }> => {
    const { run } = await as<RunStarted>(["start", "--session", TALK]);
    const { work } = firstIn(await as<NextPrinted>(["next", "--run", String(run)]));
    const { assignment, files } = await as<WorkAnswer>(["work", "--id", work]);
    await as(["hand-in", "--work", work], JSON.stringify({ finds: [] }));
    await as(["end", "--run", String(run)]);
    return { from: assignment.piece.from, through: assignment.piece.through, text: files["text.txt"] ?? "" };
  };
  const first = await read();
  expect(first).toMatchObject({ from: 1, text: expect.stringContaining(SAID) });
  expect(first.text).not.toContain("And the answers");
  await claudeSession(sandbox, TALK, `${line.slice(half)}\n`);
  const second = await read();
  expect(second).toMatchObject({ from: first.through + 1, through: first.through + 1, text: expect.stringContaining("And the answers are read aloud too.") });
  expect((await as<AnalysisList>(["list"])).totals).toMatchObject({ waiting: 0, analysed: 1 });
  expect((await get())?.record?.status).toBe("active");
});
