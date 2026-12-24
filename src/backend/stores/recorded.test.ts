// Claude Code's own total (`cost-state` records) is a closed session's cost, whatever transcripts it
// covers are read, grow or go; what was spent after it adds to it; one that says nothing changes nothing.

import { appendFile, mkdir, mkdtemp, realpath, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startSessionStore, type SessionStore } from "./session-store.ts";
import { calendarIn, costSince, usageByDay } from "./timeline.ts";

const SOON = { timeout: 3000, interval: 25 };

const DAY_1 = "2026-11-10T09:00:00.000Z";
const DAY_2 = "2026-11-12T09:00:00.000Z";
const DAY_3 = "2026-11-14T09:00:00.000Z";

const line = (record: unknown): string => `${JSON.stringify(record)}\n`;

/** A turn of so many dollars on Opus 5.6: $20 per million output tokens. */
const turn = (id: string, dollars: number, at: string | undefined, rest: Record<string, unknown> = {}, model = "claude-opus-5-6"): string =>
  line({ type: "assistant", timestamp: at, message: { id, model, content: [], usage: { input_tokens: 0, output_tokens: dollars * 50_000 } }, ...rest });
const prompt = (at: string): string => line({ type: "user", message: { role: "user", content: "Go on" }, origin: { kind: "human" }, timestamp: at, cwd: "/work/quizlab" });
const total = (usd: unknown, rest: Record<string, unknown> = {}): string =>
  line({ type: "cost-state", sessionId: "s1", startTime: 1, totalCostUSD: usd, hasUnknownModelCost: false, modelUsage: {}, ...rest });

describe("Claude Code's own total", () => {
  let dir: string;
  let home: string;
  let store: SessionStore | null = null;

  const sessionFile = (id = "s1"): string => join(home, ".claude", "projects", "-work-quizlab", `${id}.jsonl`);
  const subFile = (name: string, id = "s1"): string => join(home, ".claude", "projects", "-work-quizlab", id, "subagents", `agent-${name}.jsonl`);

  async function put(path: string, content: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }

  async function start(): Promise<SessionStore> {
    store = await startSessionStore({
      home,
      workspace: null,
      stateDir: join(dir, "state"),
      agents: { agentOf: (root) => root.folderAgent, otherFolders: () => [], onChange: () => () => undefined },
      copies: null,
      log: () => undefined,
    });
    await store.filled;
    return store;
  }

  /** The session's ~$, its sub-agents', and each day's, to the cent; the days and `undated` sum to the first. */
  const costs = (s: SessionStore, id = "s1") => {
    const cents = (usd: number | null | undefined) => usd?.toFixed(2);
    const summary = s.answer().summaries.find((x) => x.id === id);
    const byDay = usageByDay(s.spendingOf(sessionFile(id)) ?? { turns: {}, beyond: {} }, calendarIn("UTC"));
    expect(byDay.total.costUsd).toBe(summary?.costUsd);
    expect(byDay.total.tokens).toEqual(summary?.tokens);
    const sum = byDay.days.reduce((n, d) => n + (d.costUsd ?? NaN), byDay.undated?.costUsd ?? 0);
    if (typeof summary?.costUsd === "number") expect(sum).toBeCloseTo(summary.costUsd, 9);
    return [cents(summary?.costUsd), cents(summary?.subAgents?.costUsd), Object.fromEntries(byDay.days.map((d) => [d.date.slice(5), cents(d.costUsd)]))];
  };

  /** The costs of a session of this transcript, read from its start. */
  const costsOf = async (transcript: string) => {
    await store?.stop();
    await rm(join(dir, "state"), { recursive: true, force: true });
    await put(sessionFile(), transcript);
    return costs(await start());
  };

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "pa-totals-")));
    home = join(dir, "home");
    await mkdir(join(home, ".claude", "projects"), { recursive: true });
  });

  afterEach(async () => {
    await store?.stop();
    store = null;
    await rm(dir, { recursive: true, force: true });
  });

  /** $1 of its own, and Claude Code's total of $6.40. */
  const CLOSED = prompt(DAY_1) + turn("m1", 1, DAY_1) + prompt(DAY_2) + total(6.4);
  const SUB = turn("a1", 5, DAY_1, { isSidechain: true });

  it("is the session's cost: what no transcript holds counts at the latest time before it, without tokens", async () => {
    await put(sessionFile(), CLOSED);
    await put(subFile("a"), SUB);
    const s = await start();
    expect(costs(s)).toEqual(["6.40", "5.00", { "11-10": "6.00", "11-12": "0.40" }]);
    const spending = s.spendingOf(sessionFile());
    expect(spending && costSince(spending, Date.parse(DAY_2))).toBeCloseTo(0.4, 9);
    expect(spending && costSince(spending, Date.parse(DAY_3))).toBe(0);
  });

  it("stays the cost whether the sub-agents were read, wrote on before the exit, or were deleted, and after a restart", async () => {
    await put(sessionFile(), CLOSED);
    let s = await start();
    expect(costs(s)).toEqual(["6.40", undefined, { "11-10": "1.00", "11-12": "5.40" }]);
    await put(subFile("a"), SUB);
    await vi.waitFor(() => expect(costs(s)).toEqual(["6.40", "5.00", { "11-10": "6.00", "11-12": "0.40" }]), SOON);
    // A sub-agent worked on after the session's last record; nothing says the session went on.
    await put(subFile("b"), turn("b1", 0.25, DAY_3));
    await vi.waitFor(() => expect(costs(s)).toEqual(["6.40", "5.25", { "11-10": "6.00", "11-12": "0.15", "11-14": "0.25" }]), SOON);
    await s.stop();
    s = await start();
    expect(costs(s)).toEqual(["6.40", "5.25", { "11-10": "6.00", "11-12": "0.15", "11-14": "0.25" }]);
    await rm(subFile("a"));
    await vi.waitFor(() => expect(costs(s)).toEqual(["6.40", "0.25", { "11-10": "1.00", "11-12": "5.15", "11-14": "0.25" }]), SOON);
  });

  it("goes on from the total when the session is resumed: its turns and its sub-agents' add to it", async () => {
    await put(sessionFile(), CLOSED);
    await put(subFile("a"), SUB);
    let s = await start();
    await appendFile(sessionFile(), prompt(DAY_3) + turn("m2", 2, DAY_3));
    await vi.waitFor(() => expect(costs(s)[0]).toBe("8.40"), SOON);
    await put(subFile("b"), turn("b1", 3, DAY_3));
    await vi.waitFor(() => expect(costs(s)).toEqual(["11.40", "8.00", { "11-10": "6.00", "11-12": "0.40", "11-14": "5.00" }]), SOON);
    await s.stop();
    s = await start();
    expect(costs(s)[0]).toBe("11.40");
    // It closes again: the new total covers all of it, once.
    await appendFile(sessionFile(), total(12));
    await vi.waitFor(() => expect(costs(s)).toEqual(["12.00", "8.00", { "11-10": "6.00", "11-12": "0.40", "11-14": "5.60" }]), SOON);
  });

  it("adds what a sub-agent spends minutes after the session went on, in the quarter of an hour of the exit too", async () => {
    await put(sessionFile(), prompt("2026-11-10T09:00:00.000Z") + turn("m1", 1, "2026-11-10T09:01:00.000Z") + total(3.5) + prompt("2026-11-10T09:05:00.000Z"));
    await put(subFile("a"), turn("a1", 2, "2026-11-10T09:02:00.000Z"));
    await put(subFile("b"), turn("b1", 4, "2026-11-10T09:06:00.000Z"));
    expect(costs(await start())[0]).toBe("7.50");
  });

  it("adds what a sub-agent spends after the transcript was last written, though the session has no record since", async () => {
    await put(sessionFile(), CLOSED);
    await utimes(sessionFile(), new Date(DAY_2), new Date(DAY_2));
    await put(subFile("a"), SUB);
    await put(subFile("b"), turn("b1", 2, DAY_3));
    expect(costs(await start())).toEqual(["8.40", "7.00", { "11-10": "6.00", "11-12": "0.40", "11-14": "2.00" }]);
  });

  it("lowers what an earlier total had above the turns when a later one has less, never a day below its turns", async () => {
    expect(await costsOf(turn("m1", 1, DAY_1) + total(3) + turn("m2", 2, DAY_2) + total(4) + turn("m3", 1, DAY_3))).toEqual(["5.00", undefined, { "11-10": "2.00", "11-12": "2.00", "11-14": "1.00" }]);
  });

  it.each([["written again after more turns", 5], ["that fell: a count that started over", 4]])("takes a total %s for no news", async (_what, usd) => {
    expect(await costsOf(turn("m1", 1, DAY_1) + total(5) + total(5) + turn("m2", 2, DAY_2) + total(usd))).toEqual(["7.00", undefined, { "11-10": "5.00", "11-12": "2.00" }]);
  });

  it.each<[string, string]>([
    ["below the turns", total(0.5)],
    ["of a model Claude Code has no price for", total(9, { hasUnknownModelCost: true })],
    ["that is no number", total("9")],
    ["that is missing", total(undefined)],
    ["below zero", total(-9)],
    ["of another session", total(9, { sessionId: "s0" })],
    ["cut in the middle", `${total(9).slice(0, 40)}\n`],
  ])("changes nothing with a total %s, and an earlier one holds", async (_what, record) => {
    expect(await costsOf(turn("m1", 1, DAY_1) + record)).toEqual(["1.00", undefined, { "11-10": "1.00" }]);
    expect(await costsOf(turn("m1", 1, DAY_1) + total(1.2) + turn("m2", 1, DAY_2) + record.replace("0.5", "1.9"))).toEqual(["2.20", undefined, { "11-10": "1.20", "11-12": "1.00" }]);
  });

  it("leaves a session unpriced that ran a model without a price before the total, and the priced days as they are", async () => {
    expect(await costsOf(turn("m1", 1, DAY_1) + turn("m2", 1, DAY_2, {}, "mystery-1") + total(9))).toEqual([undefined, undefined, { "11-10": "1.00", "11-12": undefined }]);
  });

  it("counts apart from the days what no time is known for", async () => {
    await put(sessionFile(), turn("m1", 1, undefined) + total(3) + prompt(DAY_1));
    const s = await start();
    expect(costs(s)).toEqual(["3.00", undefined, { "11-10": "0.00" }]);
  });

  describe("of a fork", () => {
    const copied = { forkedFrom: { sessionId: "s1", messageUuid: "u1" } };

    it("holds its parent's spending, so the fork shows its own turns; the parent keeps its total", async () => {
      await put(sessionFile(), CLOSED);
      await put(subFile("a"), SUB);
      await put(sessionFile("s2"), turn("m1", 1, DAY_1, copied) + turn("m2", 2, DAY_3) + total(8.4, { sessionId: "s2" }));
      const s = await start();
      expect(costs(s, "s2")).toEqual(["2.00", undefined, { "11-10": "0.00", "11-14": "2.00" }]);
      expect(costs(s)[0]).toBe("6.40");
    });

    it("is not used when nothing marks the copy, in neither of the two, until one of them is gone", async () => {
      await put(sessionFile(), CLOSED);
      const s = await start();
      expect(costs(s)[0]).toBe("6.40");
      await put(sessionFile("s2"), turn("m1", 1, DAY_1) + turn("m2", 2, DAY_3) + total(8.4, { sessionId: "s2" }));
      await vi.waitFor(() => expect([costs(s)[0], costs(s, "s2")[0]]).toEqual(["1.00", "3.00"]), SOON);
      await rm(sessionFile("s2"));
      await vi.waitFor(() => expect(costs(s)[0]).toBe("6.40"), SOON);
    });
  });
});
