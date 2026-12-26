// The stream "how we work" over the built backend (T-085): a stand-in agent looks at a finished session through `pomade-agents analysis` alone and
// suggests a rule; the user accepts it in their own words, gives it to an agent and ticks it; nothing is looked at or suggested twice.

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { BUILT_COMMAND } from "../harness/app.ts";
import { runCommand, shimEnv, shimHome, type CommandRun } from "../harness/command-process.ts";
import type { AnalysisResults, HandInAnswer, NextPrinted, RunEnded, RunStarted, WorkAnswer } from "../src/shared/analysis-runs.ts";
import { SESSIONS_GET_METHOD, SESSIONS_SET_STATUS_METHOD } from "../src/shared/sessions.ts";
import { SUGGESTIONS_METHOD, type Notes, type Suggestion, type Suggestions } from "../src/shared/suggestions.ts";
import { apiServed, expect, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";
import { firstIn, readFirst } from "./given-works.ts";

const TALK = "0c085000-0000-4000-8000-0000000000f1";
const LATER_TALK = "0c085000-0000-4000-8000-0000000000f2";
const AGENT = "0c085000-0000-4000-8000-0000000000f3";
const GONE = "0c085000-0000-4000-8000-0000000000f4";
const at = (minute: number): string => new Date(Date.parse("2026-11-12T10:00:00.000Z") + minute * 60_000).toISOString();
const SAID = "Never run the whole test suite for one label, I sit here and wait for it.";

/** The agent runs the tests for `minutes`, and the user waits. */
function testRun(cwd: string, minutes: number): string {
  const use = { model: "claude-opus-5-6", id: `msg_tests_${minutes}`, type: "message", role: "assistant", stop_reason: "tool_use", content: [{ type: "tool_use", id: `t${minutes}`, name: "Bash", input: { command: "npm test" } }], usage: { input_tokens: 10, output_tokens: 10 } };
  const result = { role: "user", content: [{ type: "tool_result", tool_use_id: `t${minutes}`, content: "ok" }] };
  return `${JSON.stringify({ type: "assistant", timestamp: at(1), cwd, message: use })}\n${JSON.stringify({ type: "user", timestamp: at(1 + minutes), cwd, message: result })}\n`;
}

const SUGGESTION = {
  title: "Only the tests that are needed", text: "While you work, run only the tests of what you changed.", why: "The whole suite ran for one label.", for: "project", strength: "strong",
  proof: [{ session: TALK, quote: "Never run the whole test suite for one label" }, { session: TALK, number: "testMin", value: 9 }],
};

test.use({
  seed: {
    async into(sandbox) {
      const cwd = projectFolder(sandbox, "alpha");
      const last = answer({ model: "claude-opus-5-6", input: 10, at: at(20), cwd });
      await claudeSession(sandbox, TALK, prompt(SAID, at(0), cwd) + testRun(cwd, 9) + last);
      await claudeSession(sandbox, LATER_TALK, prompt("Another label.", at(0), cwd) + testRun(cwd, 12) + last);
      for (const id of [AGENT, GONE]) await claudeSession(sandbox, id, prompt("Look at how the work goes", at(0), cwd) + last);
    },
  },
});

test("a finished session becomes a suggestion with checked proof, which the user accepts, hands to an agent and ticks", async ({ backend, pomade, sandbox, steps, manifest }) => {
  const command = async (args: readonly string[], stdin?: string, agent = AGENT): Promise<CommandRun> =>
    runCommand(BUILT_COMMAND, ["analysis", ...args], { ...shimEnv(sandbox, manifest.id, await shimHome(sandbox), null), CLAUDE_CODE_SESSION_ID: agent }, stdin);
  const told = async <T>(args: readonly string[], stdin?: string, agent?: string): Promise<T> => {
    const run = await command(args, stdin, agent);
    expect(run, args.join(" ")).toMatchObject({ code: 0, stderr: "" });
    return JSON.parse(run.stdout) as T;
  };
  const START = ["start", "--stream", "work", "--set", "optimiseFor=speed"];
  const next = async (run: number, agent?: string): Promise<string> => {
    const printed = await told<NextPrinted>(["next", "--run", String(run)], undefined, agent);
    expect(printed.assignments).toMatchObject([{ step: "suggest", model: "opus", task: expect.stringContaining("/analysis-work/SKILL.md") as unknown }]);
    return firstIn(printed).work;
  };
  const handIn = (work: string, ...suggestions: unknown[]): Promise<CommandRun> => command(["hand-in", "--work", work, "--skill", "1"], JSON.stringify({ suggestions }));
  const finish = async (id: string): Promise<void> => {
    await pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [id], status: "done" });
    const now = async (): Promise<Pick<Suggestions, "waiting" | "unread">> => {
      const { waiting, unread } = (await pomade.fake.callApi(SUGGESTIONS_METHOD, {})) as Suggestions;
      return { waiting, unread };
    };
    // What was said in it is read first, which is another stream's.
    await expect.poll(now, { message: backend.output(), timeout: 15_000 }).toEqual({ waiting: [], unread: { sessions: 1, failed: 0, why: null } });
    await readFirst(told);
    expect(await now()).toEqual({ waiting: [{ project: "alpha", sessions: 1 }], unread: { sessions: 0, failed: 0, why: null } });
  };

  await apiServed(pomade, () => backend.output());
  for (const id of [TALK, LATER_TALK, AGENT, GONE]) {
    await expect.poll(() => pomade.fake.callApi(SESSIONS_GET_METHOD, { id }).then((found) => (found as { session: { record: { status: string } | null } }).session.record?.status, () => null), { message: backend.output() }).toBe("finished");
  }
  await finish(TALK);
  // No usual run takes it along.
  expect((await told<RunStarted>(["start"])).streams).not.toContain("work");
  expect(await command(["start", "--stream", "work", "--set", "optimiseFor=fun"])).toMatchObject({ code: 1, stderr: expect.stringContaining("optimiseFor is one of speed, effort, tokens") });

  // An agent that is gone leaves it to the next one.
  const lost = await told<RunStarted>(START, undefined, GONE);
  await next(lost.run, GONE);
  pomade.fake.emitEvent("agentTab.exited", { tabId: "tab-gone", projectId: "alpha", agentId: "claude", sessionId: GONE, reason: "crash" });
  await expect.poll(async () => (await told<Suggestions>(["suggestions"])).lastRun, { message: backend.output() }).toMatchObject({ run: lost.run, endedHow: "closed" });

  const { run } = await told<RunStarted>(START);
  const work = await next(run);
  const folder = join(steps, `work-${work}`);
  await told(["work", "--id", work, "--out", folder]);
  const { material } = JSON.parse(await readFile(join(folder, "work.json"), "utf8")) as WorkAnswer;
  expect(material).toMatchObject({ optimiseFor: "speed", earlier: [], sessions: [{ id: TALK, numbers: { testMin: 9, testRuns: 1 }, standsOut: [{ what: "waited for tests" }, { what: "long test run", line: 2, name: "npm test" }] }] });
  const stretch = await command(["text", "--session", TALK, "--stream", "work", "--lines", "1-1"]);
  expect(stretch.stdout).toContain(SAID);
  expect(stretch.stdout).not.toContain("npm test");

  const wrong = await handIn(work, { ...SUGGESTION, proof: [{ session: TALK, quote: "Nobody said this" }, { session: TALK, number: "testMin", value: 30 }] });
  expect(wrong).toMatchObject({ code: 8, stdout: "" });
  expect(wrong.stderr).toContain("a quote that is not in the session");
  expect(wrong.stderr).toContain("says testMin is 30, and it is 9");
  await writeFile(join(folder, "result.json"), JSON.stringify({ suggestions: [SUGGESTION] }));
  for (const answered of [{ told: { suggestions: 1 } }, { already: true }]) expect(await told<HandInAnswer>(["hand-in", "--work", work, "--file", join(folder, "result.json"), "--skill", "1"])).toMatchObject({ ok: true, ...answered });
  await told(["end", "--run", String(run)]);

  // Looked at once, it does not wait any more.
  const { suggestions, waiting, totals } = await told<Suggestions>(["suggestions", "--project", "alpha"]);
  expect({ waiting, totals }).toEqual({ waiting: [], totals: { new: 1, accepted: 0, applied: 0, refused: 0 } });
  const id = String(suggestions[0]?.id);
  expect(await told<Suggestion>(["suggestion", "--id", id])).toMatchObject({ state: "new", strength: "strong", optimisedFor: "speed", skill: "1", proof: [{ kind: "quote", line: 1, by: "user" }, { kind: "number", value: 9 }] });
  expect((await told<AnalysisResults>(["results", "--session", TALK])).suggestions).toMatchObject([{ title: SUGGESTION.title }]);

  await told(["accept", "--id", id, "--text", "For one label, no whole suite."]);
  const forAgent = await command(["to-apply", "--project", "alpha"]);
  expect(forAgent.stdout).toContain("For one label, no whole suite.");
  expect(forAgent.stdout).toContain("Never run the whole test suite for one label");
  expect(await told<Suggestion>(["apply", "--id", id])).toMatchObject({ state: "applied", text: SUGGESTION.text, ownText: "For one label, no whole suite." });
  expect((await command(["to-apply", "--project", "alpha"])).stdout).toContain("No accepted suggestion waits");
  expect((await command(["refuse", "--id", id, "--in-docs"])).code).toBe(1);
  await told(["take-back", "--id", id]);
  await told(["take-back", "--id", id]);
  expect(await told<Suggestion>(["refuse", "--id", id, "--in-docs"])).toMatchObject({ state: "refused", refused: { inDocs: true } });

  // The next look has the refusal, and the same is not taken again.
  await finish(LATER_TALK);
  const second = await told<RunStarted>(START);
  const again = await next(second.run);
  expect((await told<WorkAnswer>(["work", "--id", again])).material).toMatchObject({ sessions: [{ id: LATER_TALK }], earlier: [{ title: SUGGESTION.title, refused: "already in the docs" }] });
  const repeated = await handIn(again, SUGGESTION);
  expect(repeated).toMatchObject({ code: 8 });
  expect(repeated.stderr).toContain("again: leave it out");
  // What it saw and did not suggest is kept for the next one.
  const note = { text: "The agent waits for tests without a word on what it waits for.", for: "project", proof: [{ session: LATER_TALK, number: "testMin", value: 12 }] };
  expect(await command(["hand-in", "--work", again], JSON.stringify({ suggestions: [], notes: [note] }))).toMatchObject({ code: 0 });
  expect(await told<RunEnded>(["end", "--run", String(second.run)])).toMatchObject({ suggestions: [], notes: 1, added: { suggestions: 0, notes: 0 } });
  expect(await told<Notes>(["notes", "--project", "alpha", "--state", "open"])).toMatchObject({ notes: [{ text: note.text, times: 1, sessions: [LATER_TALK] }] });
  expect(await told<Suggestions>(["suggestions"])).toMatchObject({ waiting: [], totals: { refused: 1, new: 0 }, running: null });
});
