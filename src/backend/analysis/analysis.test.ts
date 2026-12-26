// The facts and the text of sessions the app has copies of, over a real copy store and database.

import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { SessionProvider } from "../../shared/sessions.ts";
import { openCopyStore, type CopyStore } from "../copies/copy-store.ts";
import { originalsOf } from "../copies/originals.ts";
import { startSessionStore } from "../stores/session-store.ts";
import { analysisDatabase, DATABASE_FILE } from "./database.ts";
import { createAnalysis, type Analysis } from "./analysis.ts";
import type { StartedBy } from "./authorship.ts";
import { claude, codex, jsonl, minute, NOBODY, type Rec } from "./test-transcripts.ts";

const ID = "0c080000-0000-4000-8000-000000000001";
const PARENT = "019a7c3e-5b2d-7f10-8c4e-000000000080";
const CHILD = "019a7c3e-5b2d-7f10-8c4e-000000000081";
const { typed, says, uses, result, user, attached, compacted } = claude;

let root: string;
let data: string;
let project: string;
let copies: CopyStore;
let reads: number;
let logged: string[];
let startedBy: StartedBy;
let analysis: Analysis;

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), "pa-analysis-"));
  data = join(root, "workspace/Apps/pomade-agents");
  project = join(root, "home/.claude/projects/-work-quizlab");
  await mkdir(data, { recursive: true });
  logged = [];
  reads = 0;
  startedBy = NOBODY;
  copies = openCopyStore({ folder: join(data, "sessions"), now: () => new Date(), log: (line) => logged.push(line) });
  analysis = start();
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const start = (): Analysis =>
  createAnalysis({
    copies: { get: (id) => copies.get(id), read: (...args) => ((reads += 1), copies.read(...args)) },
    database: analysisDatabase(data),
    startedBy: () => startedBy,
    now: () => new Date("2026-11-21T00:00:00.000Z"),
    log: (line) => logged.push(line),
  });

async function put(path: string, content: string): Promise<string> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  return path;
}
const transcript = (): string => join(project, `${ID}.jsonl`);

async function copy(id = ID, provider: SessionProvider = "claude-code", path = transcript(), subAgents: string[] = []): Promise<void> {
  const originals = await originalsOf({ id, provider, agent: provider === "codex" ? "codex" : "claude", transcript: path }, subAgents);
  if (originals === null) throw new Error("no originals");
  await copies.write(originals, "latest", new AbortController().signal);
}

/** What the session store makes of the same files. */
async function summary(id: string) {
  const store = await startSessionStore({ home: join(root, "home"), workspace: null, stateDir: join(root, "state"), copies: null, agents: { agentOf: (at) => at.folderAgent, otherFolders: () => [], onChange: () => () => undefined }, log: () => undefined });
  try {
    await store.filled;
    return store.answer().summaries.find((session) => session.id === id);
  } finally {
    await store.stop();
  }
}

const SESSION: Rec[] = [
  attached({ type: "instructions", files: [{ path: "/w/CLAUDE.md", type: "Project", content: "Be brief. ".repeat(50) }] }),
  typed("Build the quiz import, please"), // 2
  says("I start two things.", "tool_use"),
  uses("t1", "Agent", { description: "Check the cards", prompt: "Look" }),
  result("t1", "All cards are fine.", { result: { agentId: "a1", description: "Check the cards" } }),
  uses("t2", "Bash", { command: "npm test" }),
  result("t2", "Exit code 1\nfailed", { error: true }), // 7
  uses("t3", "AskUserQuestion", { questions: [{ question: "Skip it?", options: [{ label: "Yes" }] }] }),
  result("t3", "", { result: { answers: { "Skip it?": "Yes" }, annotations: { "Skip it?": { notes: "for now" } } } }),
  uses("t4", "Bash", { command: "npm run e2e", run_in_background: true }),
  result("t4", "Running", { result: { backgroundTaskId: "b1" } }),
  says("I wait for the tests."), // 12
  { ...user("<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>t4</tool-use-id>\n<status>completed</status>\n<summary>Background command \"e2e\" completed (exit code 0)</summary>\n</task-notification>", { origin: { kind: "task-notification" } }), timestamp: minute(20) },
  { ...says("All green."), timestamp: minute(21) },
  { ...typed('Good.\n<pasted_content id="1">\none two three\n</pasted_content id="1">'), timestamp: minute(50) },
  ...compacted("x").map((record) => ({ ...record, timestamp: minute(51) })),
  { ...says("Thanks."), timestamp: minute(52) },
];

async function session(): Promise<void> {
  await put(transcript(), jsonl(SESSION));
  const own = { ...says("Looked.").message as Rec, id: "msg_sub", usage: { input_tokens: 1000, output_tokens: 500 } };
  // It repeats a message of its session's, which counts once.
  const side = (n: number, record: Rec): Rec => ({ ...record, isSidechain: true, timestamp: minute(n) });
  await put(
    join(project, ID, "subagents/agent-a1.jsonl"),
    jsonl([
      side(3, SESSION[2] as Rec),
      side(3, user("Look")),
      side(4, { type: "assistant", message: own }),
      // Asked again after a pause.
      side(13, user("Look again")),
      side(13, { type: "assistant", message: { ...own, content: [{ type: "tool_use", id: "s1", name: "Bash", input: { command: "npx vitest run" } }] } }),
      side(24, result("s1", "failed", { error: true })),
      side(25, { type: "assistant", message: own }),
    ]),
  );
  await copy();
}

describe("the facts of a session", () => {
  it("are counted from its copy, with those of its sub-agents", async () => {
    await session();
    const facts = await analysis.facts(ID);
    expect(facts).toMatchObject({
      id: ID,
      provider: "claude-code",
      transcript: { lines: SESSION.length },
      startedAt: minute(1),
      endedAt: minute(52),
      // Two turns of the user's and one of the finished test run; a minute of the first was the dialog's.
      time: {
        spanMs: 51 * 60_000,
        workedMs: (9 + 0 + 2) * 60_000,
        // The sub-agent's first minute was within the session's turn, its later twelve were not.
        subAgentsMs: 12 * 60_000,
        waitedForUserMs: 29 * 60_000,
        waitedForEventsMs: 9 * 60_000,
        dialogMs: 60_000,
        // The session's, a minute and ten, and the sub-agent's, 13 to 24, in part at once.
        testsMs: (1 + 14) * 60_000,
        toolsMs: 0,
      },
      compactions: [{ line: 16, at: minute(51), byHand: false, tokensBefore: 150_000, tokensAfter: 9000 }],
      clears: 0,
      refusals: 0,
      interruptions: 0,
      failures: 1,
      loaded: [{ what: "instructions", name: "/w/CLAUDE.md", times: 1, tokens: 200 }],
      user: { messages: 2, words: 5 + 2 + 1, pastedWords: 3, answers: 1, comments: 0 },
    });
    expect(facts.turns.map(({ line, by, tools }) => [line, by, tools])).toEqual([[2, "user", 4], [14, "event", 0], [15, "user", 0]]);
    // Quarters of an hour from 9:00, 9:15, 9:45: a minute is a line's.
    const tool = (name: string, calls: number, failed: number, minutes: number) => ({ name, calls, failed, ms: minutes * 60_000 });
    expect(facts.activity).toEqual([
      { at: minute(0), workedMs: 9 * 60_000, subAgentsMs: 2 * 60_000, messages: 1, words: 5 + 2, tools: [tool("Agent", 1, 0, 1), tool("Bash", 3, 2, 1 + 10 + 11), tool("AskUserQuestion", 1, 0, 1)] },
      { at: minute(15), workedMs: 0, subAgentsMs: 10 * 60_000, messages: 0, words: 0, tools: [] },
      { at: minute(45), workedMs: 2 * 60_000, subAgentsMs: 0, messages: 1, words: 1, tools: [] },
    ]);
    expect(facts.testRuns).toEqual([
      { line: 6, at: minute(6), what: "npm test", ms: 60_000, failed: true, background: false },
      { line: 10, at: minute(10), what: "npm run e2e", ms: 10 * 60_000, failed: false, background: true },
    ]);
    expect(facts.tools.map(({ name, calls, failed }) => [name, calls, failed])).toEqual([["Bash", 2, 1], ["Agent", 1, 0], ["AskUserQuestion", 1, 0]]);
    expect(facts.subAgents).toMatchObject([{ id: "a1", name: "Check the cards", models: ["claude-opus-5-6"], tokens: { input: 1000, output: 500 },
      // From the call that started it, though its transcript begins before; the nine minutes it waited are left out.
      task: "Look", startedAt: minute(4), workedMs: 12 * 60_000, tools: 1, toolsFailed: 1, tests: { runs: 1, failed: 1, ms: 11 * 60_000 }, failed: false }]);
  });

  it("have the tokens, the cost, the turns' sum and the times the session store has", async () => {
    await session();
    const facts = await analysis.facts(ID);
    const known = await summary(ID);
    expect(facts.tokens).toEqual(known?.tokens);
    expect(facts.costUsd).toBeCloseTo(known?.costUsd ?? NaN, 10);
    expect([facts.startedAt, facts.endedAt]).toEqual([known?.startedAt, known?.lastActiveAt]);
    const own = facts.turns.reduce((sum, turn) => sum + turn.tokens.output, 0);
    expect(own).toBe((known?.tokens.output ?? 0) - (known?.subAgents?.tokens.output ?? 0));
    expect(facts.models.reduce((sum, model) => sum + model.tokens.input, 0)).toBe(known?.tokens.input);
  });

  it("are Codex's too, its sub-agents' by the thread that started them", async () => {
    const tokens = (input: number, output: number): Rec => codex.event({ type: "token_count", info: { total_token_usage: { input_tokens: input, cached_input_tokens: 0, output_tokens: output } } });
    const day = join(root, "home/.codex/sessions/2026/11/20");
    const context = { type: "turn_context", payload: { model: "gpt-5.5", effort: "high" } };
    const parent = await put(
      join(day, `rollout-2026-11-20T09-00-00-${PARENT}.jsonl`),
      jsonl([
        { type: "session_meta", payload: { id: PARENT, cwd: "/w" } },
        context,
        ...codex.typed("Check the cards"),
        codex.event({ type: "sub_agent_activity", agent_thread_id: CHILD, agent_path: "/root/cards", kind: "started" }),
        codex.uses("c1", "exec_command", { cmd: "npm test" }),
        codex.result("c1", "Exit code: 0"),
        tokens(1000, 100),
        codex.says("Fine."),
      ]),
    );
    const child = await put(
      join(day, `rollout-2026-11-20T09-01-00-${CHILD}.jsonl`),
      jsonl([{ type: "session_meta", payload: { id: CHILD, source: { subagent: { thread_spawn: { parent_thread_id: PARENT, depth: 1 } } } } }, context, tokens(1000, 100), tokens(1500, 200)]),
    );
    await copy(PARENT, "codex", parent, [child]);
    const facts = await analysis.facts(PARENT);
    const known = await summary(PARENT);
    expect(facts.tokens).toEqual(known?.tokens);
    expect(facts.tokens.output).toBe(200);
    expect(facts.costUsd).toBe(known?.costUsd ?? null);
    expect(facts.subAgents).toMatchObject([{ id: CHILD, name: "/root/cards", tokens: { output: 100 } }]);
    expect(facts.turns).toMatchObject([{ line: 4, by: "user", tools: 1, tokens: { input: 1000, output: 100 } }]);
    expect(facts.testRuns).toMatchObject([{ what: "npm test", ms: 60_000, failed: false }]);
  });

  it("leave out what a fork copied, and an app's words", async () => {
    await put(transcript(), jsonl([typed("Old words here", { forkedFrom: { sessionId: "x" } }), typed("Work through the list"), says("Done."), typed("New words")]));
    await copy();
    expect((await analysis.facts(ID)).user).toMatchObject({ messages: 2, words: 6 });
    startedBy = { runnerJob: "Morning", app: null };
    await put(transcript(), jsonl([typed("Work through the list, one by one. ".repeat(20)), says("Done."), typed("New words")]));
    await copy();
    expect((await analysis.facts(ID)).user).toMatchObject({ messages: 1, words: 2 });
  });

  it("are counted once while nothing changed, and again when the copy or how the session was started did", async () => {
    await session();
    const facts = await analysis.facts(ID);
    const once = reads;
    // Another backend, over the same database.
    analysis = start();
    expect(await analysis.facts(ID)).toEqual(facts);
    expect(reads).toBe(once);
    startedBy = { runnerJob: "Morning", app: null };
    expect((await analysis.facts(ID)).user.messages).toBe(1);
    await appendFile(transcript(), jsonl([typed("One more")]));
    await copy();
    expect((await analysis.facts(ID)).user.messages).toBe(2);
    expect(reads).toBeGreaterThan(once);
  });

  it("are answered without the database, which stays as it is, and the reason is logged once", async () => {
    await session();
    const facts = await analysis.facts(ID);
    await writeFile(join(data, DATABASE_FILE), "Not a database, whatever its name says");
    analysis = start();
    expect(await analysis.facts(ID)).toEqual(facts);
    expect(await analysis.facts(ID)).toEqual(facts);
    expect(await readFile(join(data, DATABASE_FILE), "utf8")).toBe("Not a database, whatever its name says");
    expect(logged.filter((line) => line.startsWith("analysis:"))).toEqual([expect.stringMatching(/is damaged/) as string]);
  });
});

describe("the text of a session", () => {
  it("is made from the copy when the original is gone, and is the same each time", async () => {
    await session();
    await rm(join(root, "home"), { recursive: true });
    const text = await analysis.text({ id: ID });
    expect(text).toMatchObject({ id: ID, provider: "claude-code", stream: "knowledge", through: SESSION.length });
    expect(text.pieces.map((piece) => piece.text).join("")).toContain("USER: Build the quiz import, please");
    expect(await analysis.text({ id: ID, stream: "knowledge", from: 0 })).toEqual(text);
  });

  it("goes on from where it was read, in a session that went on", async () => {
    await session();
    const { through, pieces } = await analysis.text({ id: ID });
    await appendFile(transcript(), jsonl([typed("One more thing")]));
    await copy();
    const next = await analysis.text({ id: ID, from: through });
    expect(next.pieces[0]).toEqual({ ...pieces[0], read: true });
    expect(next.pieces.slice(1)).toMatchObject([{ read: false, from: through + 1, through: through + 1 }]);
  });

  it("fails for a session without a copy, a damaged copy, and a place past the end", async () => {
    await expect(analysis.text({ id: ID })).rejects.toMatchObject({ code: "no-copy" });
    await expect(analysis.facts(ID)).rejects.toMatchObject({ code: "no-copy" });
    await session();
    await expect(analysis.text({ id: ID, from: SESSION.length + 1 })).rejects.toMatchObject({ code: "bad-from" });
    await writeFile(join(data, "sessions/claude", `${ID}.tar.gz`), "not an archive");
    await rm(join(data, "sessions/claude", `${ID}.json`));
    await expect(analysis.text({ id: ID })).rejects.toMatchObject({ code: "no-copy" });
  });
});
