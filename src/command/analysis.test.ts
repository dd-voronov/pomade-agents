// `pomade-agents analysis`: its options, what it asks the backend for, and what it prints.

import { describe, expect, it } from "vitest";

import type { JsonValue } from "pomade-kit/protocol";

import { RUNS_COMMANDS } from "./analysis-runs.ts";
import type { Piece, PreparedText, SessionFacts } from "../shared/analysis.ts";
import { EXIT, type CommandDeps } from "./calls.ts";
import { ANALYSIS_USAGE, runCli } from "./cli.ts";

const piece = (number: number, patch: Partial<Piece> = {}): Piece => ({ number, read: false, from: number * 10, through: number * 10 + 9, tokens: 12_345, cut: "end", text: `L${number}0 USER: part ${number}\n`, ...patch });
const TEXT: PreparedText = { id: "s1", provider: "claude-code", stream: "knowledge", rules: 1, through: 29, copiedAt: "2026-11-20T10:00:00.000Z", pieces: [piece(1, { read: true }), piece(2)] };
const tokens = { input: 1000, output: 200, cacheRead: 30_000, cacheWrite: 4000 };
const FACTS: SessionFacts = {
  id: "s1",
  provider: "claude-code",
  rules: 1,
  transcript: { sha256: "a", lines: 1200, copiedAt: "2026-11-20T10:00:00.000Z" },
  startedAt: "2026-11-20T08:00:00.000Z",
  endedAt: null,
  time: { spanMs: 7_200_000, workedMs: 3_900_000, subAgentsMs: 600_000, waitedForUserMs: 45_000, waitedForEventsMs: 0, dialogMs: 120_000, testsMs: 0, toolsMs: 0 },
  tokens,
  costUsd: 1.5,
  models: [{ model: "claude-opus-5-6", tokens, costUsd: 1.5 }],
  turns: [],
  activity: [],
  tools: Array.from({ length: 10 }, (_, i) => ({ name: `T${i}`, calls: 10 - i, failed: i === 0 ? 2 : 0, ms: 0, tokens: 0 })),
  testRuns: [{ line: 5, at: null, what: "npm test", ms: 60_000, failed: true, background: false }],
  subAgents: [{ id: "a1", name: "Cards", task: null, models: [], startedAt: null, endedAt: null, workedMs: 0, tools: 0, toolsFailed: 0, tests: { runs: 0, failed: 0, ms: 0 }, failed: false, tokens, costUsd: null }],
  compactions: [],
  clears: 1,
  refusals: 2,
  interruptions: 0,
  failures: 3,
  loaded: [{ what: "instructions", name: "/w/CLAUDE.md", times: 1, tokens: 900 }],
  user: { messages: 4, words: 321, pastedWords: 7, answers: 1, comments: 0 },
};

async function run(args: string[], answer: unknown = TEXT) {
  const result = { code: -1, out: "", err: "", calls: [] as [string, JsonValue, number][], connected: false };
  const deps: CommandDeps = {
    out: (text) => (result.out += text),
    err: (text) => (result.err += text),
    tabId: "tab-1",
    sessionId: null,
    read: () => Promise.resolve(null),
    write: () => Promise.resolve(),
    workspace: () => "/ws",
    connect: () => {
      result.connected = true;
      return Promise.resolve({
        status: "connected",
        call: (method, params, timeoutMs) => {
          result.calls.push([method, params, timeoutMs]);
           
          return typeof answer === "object" && answer !== null && "code" in answer ? Promise.reject(answer) : Promise.resolve(answer);
        },
        projectNames: () => Promise.resolve(new Map()),
        close: () => undefined,
      });
    },
  };
  result.code = await runCli(["analysis", ...args], deps);
  return result;
}

describe("pomade-agents analysis", () => {
  it("prints the text, a line above each piece, or one piece of it", async () => {
    const whole = await run(["text", "--session", "s1"]);
    expect(whole).toMatchObject({ code: 0, err: "", calls: [["analysis.text", { id: "s1" }, 60_000]] });
    const head = "# session s1 · claude-code · knowledge · up to line 29 · copied 2026-11-20 10:00 UTC\n";
    const second = "### piece 2 of 2 · lines 20–29 · about 12,345 tokens\nL20 USER: part 2\n";
    expect(whole.out).toBe(`${head}### piece 1 of 2 · lines 10–19 · about 12,345 tokens · read before\nL10 USER: part 1\n${second}`);
    expect((await run(["text", "--session=s1", "--piece", "2"])).out).toBe(head + second);
    const none = await run(["text", "--session=s1", "--piece=3"]);
    expect(none).toMatchObject({ code: EXIT.failed, out: "", err: 'pomade-agents: the text of session "s1" has 2 pieces, so there is no piece 3.\n' });
  });

  it("asks for a stream and a place, and prints JSON", async () => {
    const r = await run(["text", "--session", "s1", "--stream=language", "--from", "19", "--piece", "1", "--json"]);
    expect(r.calls).toEqual([["analysis.text", { id: "s1", stream: "language", from: 19 }, 60_000]]);
    expect(JSON.parse(r.out)).toEqual({ ...TEXT, pieces: [TEXT.pieces[0]] });
  });

  it("prints only the entries that begin on some lines, whole and under their day", async () => {
    const text = "== 2026-11-20 (UTC) ==\nL10 09:00:00 USER: one\n more of one\nL12 AGENT: two\n== 2026-11-21 (UTC) ==\nL15 USER: three\n";
    const answer = { ...TEXT, pieces: [piece(1, { text }), piece(2)] };
    const lines = async (range: string): Promise<string[]> => (await run(["text", "--session", "s1", "--lines", range], answer)).out.trimEnd().split("\n").slice(1);
    expect(await lines("9-11")).toEqual([expect.stringContaining("### piece 1 of 2 · lines 10–10"), "== 2026-11-20 (UTC) ==", "L10 09:00:00 USER: one", " more of one"]);
    expect((await lines("12-20")).filter((line) => !line.startsWith("#"))).toEqual(["== 2026-11-20 (UTC) ==", "L12 AGENT: two", "== 2026-11-21 (UTC) ==", "L15 USER: three", "L20 USER: part 2"]);
    expect(await run(["text", "--session", "s1", "--lines", "13-14"], answer)).toMatchObject({ code: EXIT.failed, out: "", err: 'pomade-agents: no entry of session "s1" begins on the lines 13 to 14; it has 29 lines.\n' });
  });

  it("prints the facts, long lists cut, or all of them as JSON", async () => {
    const r = await run(["facts", "--session", "s1"], FACTS);
    expect(r).toMatchObject({ code: 0, calls: [["analysis.facts", { id: "s1" }, 60_000]] });
    for (const line of [
      "agent worked  1 h 5 min",
      "waited        45 s for the user · 2 min for answers to dialogs · 0 s for something else",
      "cost          ~$1.50 est.",
      "sub-agents    1: Cards —",
      "tools         T0 10 (2 failed) · T1 9 · T2 8 · T3 7 · T4 6 · T5 5 · T6 4 · T7 3 · and 2 more",
      "test runs     1, 1 failed, 1 min",
      "user wrote    321 words in 4 messages, 1 answers and 0 comments · pasted 7 words",
    ]) expect(r.out.split("\n")).toContain(line);
    expect(JSON.parse((await run(["facts", "--session", "s1", "--json"], FACTS)).out)).toEqual(FACTS);
  });

  it("tells an unknown session, a session without a copy, and an answer it cannot read", async () => {
    expect(await run(["facts", "--session", "x"], { code: "not-found", message: "No session" })).toMatchObject({ code: EXIT.unknownSession, out: "" });
    const uncopied = await run(["text", "--session", "x"], { code: "not-ready", message: "There is no copy yet." });
    expect(uncopied).toMatchObject({ code: EXIT.failed, err: "pomade-agents: the Agents app refused the call (not-ready: There is no copy yet.).\n" });
    expect((await run(["facts", "--session", "x"], TEXT)).code).toBe(EXIT.failed);
  });

  it.each<[string[], string]>([
    [[], `analysis needs facts, text, ${RUNS_COMMANDS.join(", ")}`],
    [["words"], `analysis knows facts, text, ${RUNS_COMMANDS.join(", ")} (got "words")`],
    [["facts"], "analysis needs --session <id>"],
    [["facts", "--session"], "--session needs a value"],
    [["facts", "--session", "a", "--session=b"], "--session is given twice"],
    [["facts", "--session", "a", "--from", "1"], "unknown option --from"],
    [["text", "--session", "a", "--stream", "all"], "--stream is one of knowledge, language, work"],
    [["text", "--session", "a", "--from", "x"], "--from needs a number from 0"],
    [["text", "--session", "a", "--piece", "0"], "--piece needs a number from 1"],
    [["text", "--session", "a", "--lines", "9-3"], "--lines needs two lines of the transcript, as 120-180"],
    [["facts", "--session", "a", "--lines", "1-3"], "unknown option --lines"],
    [["text", "a"], 'analysis text takes no argument (got "a")'],
  ])("refuses %j as usage, before it connects", async (args, problem) => {
    expect(await run(args)).toMatchObject({ code: EXIT.usage, out: "", connected: false, err: `pomade-agents: ${problem}. Run "pomade-agents analysis --help" for usage.\n` });
  });

  it("prints its help", async () => {
    expect(await run(["text", "--help"])).toMatchObject({ code: 0, out: ANALYSIS_USAGE, connected: false });
  });
});
