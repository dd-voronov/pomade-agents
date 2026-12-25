// The runs of the analysis over the built backend (T-082): a stand-in agent takes a session from Done to the knowledge graph and the
// database through `pomade-agents analysis` alone; what an agent had when it was gone is given to the next one, and nothing is there twice.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { BUILT_BACKEND, BUILT_COMMAND } from "../harness/app.ts";
import { spawnBackend } from "../harness/backend-process.ts";
import { runCommand, shimEnv, shimHome, type CommandRun } from "../harness/command-process.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { ANALYSIS_LIST_METHOD, type AnalysisList, type AnalysisResults, type HandInAnswer, type NextAnswer, type RunStarted, type WorkAnswer } from "../src/shared/analysis-runs.ts";
import { DEFAULT_GRAPH_FOLDER } from "../src/shared/graph-settings.ts";
import { SETTINGS_SET_LANGUAGE_METHOD } from "../src/shared/language.ts";
import { SESSIONS_GET_METHOD, SESSIONS_SET_STATUS_METHOD } from "../src/shared/sessions.ts";
import { apiServed, expect, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const TALK = "0c080000-0000-4000-8000-0000000000f1";
const FIRST_AGENT = "0c080000-0000-4000-8000-0000000000f2";
const SECOND_AGENT = "0c080000-0000-4000-8000-0000000000f3";
const AT = "2026-11-12T10:00:00.000Z";
const LATER = "2026-11-12T10:05:00.000Z";
const SAID = "Every question of the quiz should be read aloud before the answers show, because Nora learns by ear and not by eye.";

const FIND = { id: "s1", type: "preference", text: "The questions of a quiz are read aloud before the answers show.", confidence: "high", about: ["quizlab"], quote: "Every question of the quiz should be read aloud" };
const RESULTS: Record<string, unknown> = {
  extract: { finds: [FIND, { ...FIND, id: "s2", type: "fact", text: "Nora learns by ear.", quote: "Nora learns by ear" }], entities: [{ id: "quizlab", name: "QuizLab", type: "app" }] },
  review: { decisions: [{ find: "s1", decision: "keep" }, { find: "s2", decision: "drop", reason: "It is known" }] },
  merge: { verdicts: [] },
};

/** `pomade-agents analysis …` as the agent of session `agent` runs it. */
async function command(sandbox: Sandbox, appId: string, agent: string, args: readonly string[], stdin?: string): Promise<CommandRun> {
  return runCommand(BUILT_COMMAND, ["analysis", ...args], { ...shimEnv(sandbox, appId, await shimHome(sandbox), null), CLAUDE_CODE_SESSION_ID: agent }, stdin);
}
async function told<T>(sandbox: Sandbox, appId: string, agent: string, args: readonly string[], stdin?: string): Promise<T> {
  const run = await command(sandbox, appId, agent, args, stdin);
  expect(run, args.join(" ")).toMatchObject({ code: 0, stderr: "" });
  return JSON.parse(run.stdout) as T;
}

test.use({
  seed: {
    async into(sandbox) {
      const cwd = projectFolder(sandbox, "alpha");
      const turn = { model: "claude-opus-5-6", input: 10, at: LATER, cwd };
      await claudeSession(sandbox, TALK, prompt(SAID, AT, cwd) + answer({ ...turn, text: "The app reads each question aloud now." }));
      for (const id of [FIRST_AGENT, SECOND_AGENT]) await claudeSession(sandbox, id, prompt("Analyse what is due", AT, cwd) + answer(turn));
      // The folder the graph goes into by default is inside this one.
      await mkdir(join(sandbox.workspace, "Knowledge"), { recursive: true });
    },
  },
});

test("a session goes from Done to the graph and the database through the command, a step of an agent that is gone with it", async ({ backend, pomade, sandbox, manifest }) => {
  const as = <T>(agent: string, args: readonly string[], stdin?: string): Promise<T> => told<T>(sandbox, manifest.id, agent, args, stdin);
  const list = async (): Promise<AnalysisList> => (await pomade.fake.callApi(ANALYSIS_LIST_METHOD, {})) as AnalysisList;
  await apiServed(pomade, () => backend.output());
  for (const id of [TALK, FIRST_AGENT, SECOND_AGENT]) {
    await expect.poll(() => pomade.fake.callApi(SESSIONS_GET_METHOD, { id }).then((found) => (found as { session: { record: { status: string } | null } }).session.record?.status, () => null), { message: backend.output() }).toBe("finished");
  }
  // One stream is enough here; the other has a spec of its own.
  await pomade.fake.callApi(SETTINGS_SET_LANGUAGE_METHOD, { project: "alpha", on: false });
  // Nothing is due by itself of what was there before.
  expect((await list()).items).toEqual([]);
  await pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [TALK], status: "done" });
  await expect.poll(async () => (await list()).items.map(({ source, state }) => [source.id, state]), { message: backend.output(), timeout: 15_000 }).toEqual([[TALK, "waiting"]]);

  // The first agent gets the extraction, and is gone in the middle of it.
  const first = await as<RunStarted>(FIRST_AGENT, ["start"]);
  expect(first).toMatchObject({ streams: ["knowledge", "language"], waiting: 1 });
  const lost = (await as<NextAnswer>(FIRST_AGENT, ["next", "--run", String(first.run)])).assignment;
  expect(lost).toMatchObject({ step: "extract", source: { kind: "session", id: TALK } });
  await expect.poll(async () => (await list()).items[0]).toMatchObject({ state: "running", streams: [{ step: "extract", piece: { part: 1, parts: 1 } }] });
  pomade.fake.emitEvent("agentTab.exited", { tabId: "tab-gone", projectId: "alpha", agentId: "claude", sessionId: FIRST_AGENT, reason: "crash" });
  await expect.poll(async () => (await list()).lastRun, { message: backend.output() }).toMatchObject({ endedHow: "closed", steps: { stopped: 1 } });

  // The second one gets the same piece, and does all the steps from files, the app ending between two of them.
  const second = await as<RunStarted>(SECOND_AGENT, ["start"]);
  const next = (): Promise<NextAnswer> => as(SECOND_AGENT, ["next", "--run", String(second.run)]);
  /** Get the next step, which is `name`, with its files in a folder. */
  const get = async (name: string): Promise<{ id: string; folder: string }> => {
    const { assignment } = await next();
    expect(assignment).toMatchObject({ step: name, skill: `analysis-${name}`, piece: { number: 1 } });
    const id = String(assignment?.work);
    const folder = join(sandbox.root, "tmp", `work-${id}`);
    await as(SECOND_AGENT, ["work", "--id", id, "--out", folder]);
    expect((JSON.parse(await readFile(join(folder, "work.json"), "utf8")) as WorkAnswer).assignment).toEqual(assignment);
    return { id, folder };
  };
  /** Hand in what is right, and once more. */
  const handIn = async (name: string, { id, folder }: { id: string; folder: string }): Promise<void> => {
    const file = join(folder, "result.json");
    await writeFile(file, JSON.stringify(RESULTS[name]));
    expect(await as<HandInAnswer>(SECOND_AGENT, ["hand-in", "--work", id, "--file", file, "--skill", "v1"])).toMatchObject({ ok: true });
    expect(await as<HandInAnswer>(SECOND_AGENT, ["hand-in", "--work", id, "--file", file])).toMatchObject({ ok: true, already: true });
  };

  const extract = await get("extract");
  expect(await readFile(join(extract.folder, "text.txt"), "utf8")).toContain(`L1 10:00 USER: ${SAID}`);
  const wrong = await command(sandbox, manifest.id, SECOND_AGENT, ["hand-in", "--work", extract.id], JSON.stringify({ finds: [{ ...FIND, quote: "Nobody said this", type: "hunch" }] }));
  expect(wrong).toMatchObject({ code: 8, stdout: "" });
  expect(wrong.stderr).toContain("a quote that is not in the text");
  expect(wrong.stderr.split("\n- ")).toHaveLength(3);
  expect((await command(sandbox, manifest.id, FIRST_AGENT, ["hand-in", "--work", String(lost?.work)], JSON.stringify(RESULTS.extract))).code).toBe(9);
  await handIn("extract", extract);

  const review = await get("review");
  await backend.stop();
  const again = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade });
  await expect.poll(() => pomade.fake.callApi(SESSIONS_GET_METHOD, { id: TALK }).then(() => true, () => false), { message: again.output(), timeout: 15_000 }).toBe(true);
  await handIn("review", review);
  await handIn("merge", await get("merge"));
  expect(await next()).toEqual({ assignment: null, running: 0, then: "end" });
  await as(SECOND_AGENT, ["end", "--run", String(second.run)]);

  const nodes = (await readFile(join(sandbox.workspace, DEFAULT_GRAPH_FOLDER, "nodes.jsonl"), "utf8")).trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
  expect(nodes.filter((node) => node.class === "signal")).toEqual([expect.objectContaining({ value: FIND.text, quote: FIND.quote, said: "2026-11-12T10:00Z", sources: ["0c080000-s01:s1"], recurrence: 1 })]);
  const results = await as<AnalysisResults>(SECOND_AGENT, ["results", "--session", TALK]);
  expect(results).toMatchObject({
    item: { state: "analysed", streams: [{ counts: { finds: 2, kept: 1, added: 1, repeated: 0 } }] },
    facts: { user: { messages: 1 } },
    knowledge: [{ find: "s1", decision: "keep", verdict: "new", signal: "sig-000001" }, { find: "s2", decision: "drop", decisionReason: "It is known", signal: null }],
    steps: [{ step: "extract", state: "stopped" }, { step: "extract", state: "done", skill: "v1" }, { step: "review", state: "done" }, { step: "merge", state: "done" }],
  });
  expect(await as(SECOND_AGENT, ["mark", "--find", String(results.knowledge[0]?.id), "--note", "Only for new cards"])).toMatchObject({ signal: "sig-000001", status: "disputed" });
  expect((await list()).totals).toEqual({ running: 0, failed: 0, waiting: 0, analysed: 1, skipped: 0 });
  await again.stop();
});

test("the Runner job is written switched off, only where Runner is", async ({ backend, pomade, sandbox, manifest }) => {
  await apiServed(pomade, () => backend.output());
  const job = (...args: string[]): Promise<CommandRun> => command(sandbox, manifest.id, FIRST_AGENT, ["job", ...args]);
  expect((await job()).stdout).toContain("\nenabled: false\n");
  expect(await job("--write")).toMatchObject({ code: 1, stderr: expect.stringContaining("Runner has no folder in this workspace") });
  await mkdir(join(sandbox.workspace, "Apps/pomade-runner"), { recursive: true });
  expect(await job("--write")).toMatchObject({ code: 0, stderr: "" });
  expect(await readFile(join(sandbox.workspace, "Apps/pomade-runner/jobs/session-analysis.md"), "utf8")).toBe((await job()).stdout);
});
