// What sub-agents spend counts to the session that started them, once, whichever transcript is read
// first and while any of them grows: Claude Code's `subagents/` transcripts and Codex's spawned rollouts.

import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionSummary } from "../../shared/sessions.ts";
import { INDEX_FILE } from "./index-file.ts";
import { startSessionStore, type SessionStore } from "./session-store.ts";
import { calendarIn, usageByDay } from "./timeline.ts";

const SOON = { timeout: 3000, interval: 25 };

const DAY_1 = "2026-11-10T09:00:00.000Z";
const DAY_2 = "2026-11-12T09:00:00.000Z";
const DAY_3 = "2026-11-14T09:00:00.000Z";

const line = (record: unknown): string => `${JSON.stringify(record)}\n`;

/** Opus 5.6 output tokens for so many dollars: $20 per million. */
const opus = (dollars: number): number => dollars * 50_000;
/** gpt-6.2-sol output tokens for so many dollars: $10 per million. */
const sol = (dollars: number): number => dollars * 100_000;

const turn = (id: string, dollars: number, at: string, rest: { model?: string; sidechain?: boolean } = {}): string =>
  line({
    type: "assistant",
    isSidechain: rest.sidechain ?? false,
    timestamp: at,
    message: { id, model: rest.model ?? "claude-opus-5-6", content: [{ type: "text", text: `Answer ${id}` }], usage: { input_tokens: 0, output_tokens: opus(dollars) } },
  });
const subTurn = (id: string, dollars: number, at: string, model?: string): string => turn(id, dollars, at, { sidechain: true, ...(model === undefined ? {} : { model }) });
const prompt = (text: string, at: string): string => line({ type: "user", message: { role: "user", content: text }, origin: { kind: "human" }, timestamp: at, cwd: "/work/quizlab" });

describe("sub-agents' spending", () => {
  let dir: string;
  let home: string;
  let stateDir: string;
  let store: SessionStore | null = null;

  const sessionFile = (id = "s1"): string => join(home, ".claude", "projects", "-work-quizlab", `${id}.jsonl`);
  const subFile = (name: string, id = "s1"): string => join(home, ".claude", "projects", "-work-quizlab", id, "subagents", `agent-${name}.jsonl`);
  const threadId = (n: number): string => `019a7c3e-5b2d-7f10-8c4e-00000000000${n}`;
  const rollout = (n: number): string => join(home, ".codex", "sessions", "2026", "11", "10", `rollout-2026-11-10T09-00-0${n}-${threadId(n)}.jsonl`);

  async function put(path: string, content: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }

  async function start(): Promise<SessionStore> {
    store = await startSessionStore({
      home,
      workspace: null,
      stateDir,
      agents: { agentOf: (root) => root.folderAgent, onChange: () => () => undefined },
      log: () => undefined,
    });
    return store;
  }

  const summaryOf = (s: SessionStore, id: string): SessionSummary | undefined => s.answer().summaries.find((x) => x.id === id);
  /** The session's ~$ and its sub-agents', to the cent. */
  const costs = (s: SessionStore, id = "s1"): (string | undefined)[] => {
    const summary = summaryOf(s, id);
    return [summary?.costUsd?.toFixed(2), summary?.subAgents?.costUsd?.toFixed(2)];
  };
  const days = (s: SessionStore, transcript: string): (string | undefined)[][] =>
    usageByDay(s.spendingOf(transcript) ?? { turns: {}, beyond: {} }, calendarIn("UTC")).days.map((d) => [d.date, d.costUsd?.toFixed(2)]);

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "pa-subs-")));
    home = join(dir, "home");
    stateDir = join(dir, "state");
    await mkdir(join(home, ".claude", "projects"), { recursive: true });
    await mkdir(join(home, ".codex", "sessions"), { recursive: true });
  });

  afterEach(async () => {
    await store?.stop();
    store = null;
    await rm(dir, { recursive: true, force: true });
  });

  describe("Claude Code", () => {
    const OWN = prompt("Build the quiz page", DAY_1) + turn("m1", 1, DAY_1);

    it("adds to the session's cost on the days it was spent; everything else stays the session's own", async () => {
      await put(sessionFile(), OWN);
      let s = await start();
      await s.filled;
      const alone = summaryOf(s, "s1");
      expect(alone?.subAgents).toBeNull();
      await s.stop();

      await put(subFile("a"), subTurn("a1", 2, DAY_2));
      await put(subFile("b"), subTurn("b1", 3, DAY_2, "claude-opus-5-6"));
      s = await start();
      await s.filled;
      expect(costs(s)).toEqual(["6.00", "5.00"]);
      expect(days(s, sessionFile())).toEqual([["2026-11-10", "1.00"], ["2026-11-12", "5.00"]]);
      const { tokens, costUsd, subAgents, ...own } = summaryOf(s, "s1") as SessionSummary;
      expect(alone).toMatchObject(own);
      expect([tokens.output, subAgents?.tokens.output, costUsd]).toEqual([opus(6), opus(5), expect.closeTo(6, 9)]);
      expect(s.answer().summaries).toHaveLength(1);
      expect(s.spendingOf(subFile("a"))).toBeNull();
    });

    it("lists the sessions before it has read their sub-agents", async () => {
      await put(sessionFile(), OWN);
      for (let i = 0; i < 20; i += 1) await put(subFile(`n${i}`), subTurn(`n${i}`, 1, DAY_2));
      const s = await start();
      const order: string[] = [];
      void s.filled.then(() => order.push("filled"));
      await s.indexed;
      order.push("indexed");
      expect(s.answer()).toMatchObject({ indexing: false });
      expect(costs(s)).toEqual(["1.00", undefined]);
      await s.filled;
      expect(order).toEqual(["indexed", "filled"]);
      expect(costs(s)).toEqual(["21.00", "20.00"]);
    });

    it("moves the session's cost while a sub-agent writes, one that starts later too, and tells of it", async () => {
      await put(sessionFile(), OWN);
      const s = await start();
      await s.filled;
      const before = s.answer();
      const heard: number[] = [];
      s.onChange((changed) => heard.push(changed.revision));
      await put(subFile("a"), subTurn("a1", 2, DAY_2));
      await vi.waitFor(() => expect(costs(s)).toEqual(["3.00", "2.00"]), SOON);
      await appendFile(subFile("a"), subTurn("a2", 3, DAY_3));
      await vi.waitFor(() => expect(costs(s)).toEqual(["6.00", "5.00"]), SOON);
      await vi.waitFor(() => expect(heard.at(-1)).toBe(s.answer().revision), SOON);
      expect(s.answer({ epoch: before.epoch, revision: before.revision }).summaries.map((x) => x.id)).toEqual(["s1"]);
      // The session goes on: its own turn adds to both, and its sub-agents' share stays.
      await appendFile(sessionFile(), turn("m2", 1, DAY_3));
      await vi.waitFor(() => expect(costs(s)).toEqual(["7.00", "5.00"]), SOON);
      await rm(subFile("a"));
      await vi.waitFor(() => expect(costs(s)).toEqual(["2.00", undefined]), SOON);
    });

    it("counts a message once that the session and several sub-agents hold", async () => {
      await put(sessionFile(), OWN + turn("m2", 1, DAY_1));
      await put(subFile("a"), subTurn("m1", 1, DAY_1) + subTurn("a1", 2, DAY_2));
      await put(subFile("b"), subTurn("a1", 2, DAY_2) + subTurn("b1", 3, DAY_2) + subTurn("m2", 1, DAY_1));
      const s = await start();
      await s.filled;
      expect(costs(s)).toEqual(["7.00", "5.00"]);
    });

    it("gives a message back to the session when its transcript comes to hold what a sub-agent's has counted", async () => {
      await put(sessionFile(), OWN);
      await put(subFile("a"), subTurn("m2", 4, DAY_2) + subTurn("a1", 2, DAY_2));
      let s = await start();
      await s.filled;
      expect(costs(s)).toEqual(["7.00", "6.00"]);
      await appendFile(sessionFile(), turn("m2", 4, DAY_2));
      await vi.waitFor(() => expect(costs(s)).toEqual(["7.00", "2.00"]), SOON);
      await s.stop();
      s = await start();
      await s.filled;
      expect(costs(s)).toEqual(["7.00", "2.00"]);
    });

    it("has no cost when a sub-agent ran a model without a price, as when the session did", async () => {
      await put(sessionFile(), OWN);
      await put(subFile("a"), subTurn("a1", 2, DAY_2, "claude-mystery-9"));
      const s = await start();
      await s.filled;
      expect(summaryOf(s, "s1")).toMatchObject({ costUsd: null, model: "claude-opus-5-6", subAgents: { costUsd: null, tokens: { output: opus(2) } } });
      expect(days(s, sessionFile())).toEqual([["2026-11-10", "1.00"], ["2026-11-12", undefined]]);
    });

    it("shows a sub-agent nowhere whose session is gone, and counts it when the session is there", async () => {
      await put(subFile("a"), subTurn("a1", 2, DAY_2));
      const s = await start();
      await s.filled;
      expect(s.answer().summaries).toEqual([]);
      await put(sessionFile(), OWN);
      await vi.waitFor(() => expect(costs(s)).toEqual(["3.00", "2.00"]), SOON);
    });

    it("starts warm with what its sub-agents spent, reading only what grew meanwhile", async () => {
      await put(sessionFile(), OWN);
      await put(subFile("a"), subTurn("a1", 2, DAY_2));
      await put(subFile("b"), subTurn("b1", 1, DAY_2));
      let s = await start();
      await s.filled;
      await s.stop();
      // Changed in place, not grown: a second read of it would show.
      const text = await readFile(subFile("a"), "utf8");
      await writeFile(subFile("a"), text.replace(String(opus(2)), String(opus(9)).slice(0, String(opus(2)).length)));
      await appendFile(subFile("b"), subTurn("b2", 1, DAY_3) + subTurn("a1", 2, DAY_2));
      s = await start();
      await s.indexed;
      expect(costs(s)[0]).toBe("4.00");
      await s.filled;
      expect(costs(s)).toEqual(["5.00", "4.00"]);
    });

    it("keeps what the last run parsed when it stops before it came to it", async () => {
      await put(sessionFile(), OWN);
      for (let i = 0; i < 30; i += 1) await put(subFile(`n${i}`), subTurn(`n${i}`, 1, DAY_2));
      let s = await start();
      await s.filled;
      await s.stop();
      s = await start();
      await s.stop();
      const { files } = JSON.parse(await readFile(join(stateDir, INDEX_FILE), "utf8")) as { files: object };
      expect(Object.keys(files)).toHaveLength(31);
    });
  });

  describe("Codex", () => {
    const meta = (n: number, source: unknown): string => line({ timestamp: DAY_1, type: "session_meta", payload: { id: threadId(n), cwd: "/work/quizlab", source } });
    const spawned = (by: number): unknown => ({ subagent: { thread_spawn: { parent_thread_id: threadId(by), depth: 1, agent_nickname: "Nora", agent_role: "explorer" } } });
    const model = (at: string): string => line({ timestamp: at, type: "turn_context", payload: { model: "gpt-6.2-sol", effort: "low" } });
    /** The totals so far, in dollars of output. */
    const count = (dollars: number, at: string): string =>
      line({ timestamp: at, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: sol(dollars) } } } });

    /** $1 of its own. */
    const SESSION = meta(1, "cli") + model(DAY_1) + count(0.4, DAY_1) + count(1, DAY_1);
    /** Repeats the session's history at a new time, then spends $2, its totals going on from the session's. */
    const REPEATING = meta(2, spawned(1)) + meta(1, "cli") + model(DAY_2) + count(0.4, DAY_2) + count(1, DAY_2) + count(3, DAY_2);
    /** Started by that sub-agent: repeats what it holds, then counts from zero to $3.20, and from zero again to $2.90. */
    const NESTED = meta(3, spawned(2)) + meta(2, spawned(1)) + model(DAY_3) + count(0.4, DAY_3) + count(1, DAY_3) + count(3, DAY_3) + count(0.5, DAY_3) + count(3.2, DAY_3) + count(2.9, DAY_3);
    /** Repeats nothing: $0.50. */
    const FRESH = meta(4, spawned(1)) + model(DAY_2) + count(0.5, DAY_2);

    it("adds a spawned rollout to the session at the top of the chain, less what it repeats, on its days", async () => {
      await put(rollout(1), SESSION);
      await put(rollout(2), REPEATING);
      await put(rollout(4), FRESH);
      const s = await start();
      await s.filled;
      expect(costs(s, threadId(1))).toEqual(["3.50", "2.50"]);
      expect(days(s, rollout(1))).toEqual([["2026-11-10", "1.00"], ["2026-11-12", "2.50"]]);
      expect(summaryOf(s, threadId(1))).toMatchObject({ lastActiveAt: DAY_1 });
      expect(s.answer().summaries).toHaveLength(1);
    });

    it("counts the same whichever rollout is read first", async () => {
      const contents = new Map([[1, SESSION], [2, REPEATING], [3, NESTED]]);
      const seen: unknown[] = [];
      for (const order of [[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1]]) {
        const s = await start();
        await s.filled;
        for (const n of order) {
          await put(rollout(n), contents.get(n) ?? "");
          // Each is read before the next is written.
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        await vi.waitFor(() => expect(days(s, rollout(1))).toHaveLength(3), SOON);
        seen.push([costs(s, threadId(1)), days(s, rollout(1))]);
        await s.stop();
        await rm(join(home, ".codex", "sessions", "2026"), { recursive: true });
        await rm(stateDir, { recursive: true });
      }
      expect(seen[0]).toEqual([["9.10", "8.10"], [["2026-11-10", "1.00"], ["2026-11-12", "2.00"], ["2026-11-14", "6.10"]]]);
      for (const other of seen) expect(other).toEqual(seen[0]);
      // Six stores one after another, 600 ms of waiting in each.
    }, 20_000);

    it("takes back what a sub-agent's rollout repeats when its session's is written after it", async () => {
      await put(rollout(1), SESSION);
      await put(rollout(2), REPEATING.replace(count(3, DAY_2), "") + count(1.5, DAY_2) + count(3, DAY_2));
      const s = await start();
      await s.filled;
      expect(costs(s, threadId(1))).toEqual(["3.00", "2.00"]);
      await appendFile(rollout(1), count(1.5, DAY_1));
      await vi.waitFor(() => expect(costs(s, threadId(1))).toEqual(["3.00", "1.50"]), SOON);
      await appendFile(rollout(2), count(4, DAY_3));
      await vi.waitFor(() => expect(costs(s, threadId(1))).toEqual(["4.00", "2.50"]), SOON);
    });

    it("leaves out a sub-agent that names no parent, and one whose parent is not there", async () => {
      await put(rollout(1), SESSION);
      await put(rollout(2), meta(2, { subagent: { other: "review" } }) + model(DAY_2) + count(5, DAY_2));
      await put(rollout(3), meta(3, spawned(9)) + model(DAY_2) + count(5, DAY_2));
      await put(rollout(4), meta(4, spawned(2)) + model(DAY_2) + count(5, DAY_2));
      const s = await start();
      await s.filled;
      expect(s.answer().summaries.map((x) => [x.id, x.costUsd?.toFixed(2), x.subAgents])).toEqual([[threadId(1), "1.00", null]]);
    });

    it("counts two sub-agents apart that reached the same totals", async () => {
      await put(rollout(1), SESSION);
      await put(rollout(2), meta(2, spawned(1)) + model(DAY_2) + count(0.5, DAY_2));
      await put(rollout(4), FRESH);
      const s = await start();
      await s.filled;
      expect(costs(s, threadId(1))).toEqual(["2.00", "1.00"]);
    });
  });
});
