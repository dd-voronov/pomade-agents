import type { AgentTabExitedPayload, AgentTabInfo } from "pomade-kit/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Session, SessionRecord, SessionSummary, SessionsChanged } from "../../shared/sessions.ts";
import { testSession, testSummary } from "../../shared/test-sessions.ts";
import { createLiveState, type LiveState } from "./live-state.ts";
import { ENDED_MS, END_WAIT_MS, EXIT_WAIT_MS, QUIET_MS, SWEEP_MS, overBySilence, startStatusMoves, type StatusMoves } from "./status-moves.ts";
import type { StatusCause } from "./status-rules.ts";

const NOW = "2026-11-21T10:00:00.000Z";
const ago = (ms: number): string => new Date(Date.parse(NOW) - ms).toISOString();

const session = (id: string, record: Partial<SessionRecord> = {}, summary: Partial<SessionSummary> = {}, patch: Partial<Session> = {}): Session =>
  testSession({
    id,
    summary: testSummary({ id, lastActiveAt: ago(60_000), ...summary }),
    record: { id, provider: "claude-code", agent: "claude", status: "active", ...record },
    ...patch,
  });
const tab = (tabId: string, sessionId: string | null, state: AgentTabInfo["state"] = "idle"): AgentTabInfo => ({
  tabId, projectId: "alpha", agentId: "claude", cwd: "/ws/Projects/alpha", launchedAt: null, sessionId, title: "Claude", titleSource: "default", unnamed: false, state,
});
const exited = (reason: AgentTabExitedPayload["reason"], sessionId: string | null = "a", tabId = "t1"): AgentTabExitedPayload => ({ tabId, projectId: "alpha", agentId: "claude", sessionId, reason });

describe("which sessions are over", () => {
  let held: Map<string, Session>;
  let listeners: Set<(changed: SessionsChanged) => void>;
  let told: [string, StatusCause][];
  let steps: string[];
  let known: (readonly AgentTabInfo[] | null)[];
  let lines: string[];
  let sorted: boolean;
  let ofRun: Set<string>;
  let dismissed: string[];
  let live: LiveState;
  let moves: StatusMoves;

  const put = (...sessions: Session[]): void => {
    for (const s of sessions) held.set(s.id, s);
    for (const listener of listeners) listener({ epoch: "e", revision: 1 });
  };
  const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    held = new Map([["a", session("a")]]);
    listeners = new Set();
    told = [];
    steps = [];
    known = [];
    lines = [];
    sorted = true;
    ofRun = new Set();
    dismissed = [];
    live = createLiveState(() => new Date());
    moves = startStatusMoves({
      crashes: {
        dismiss: (id) => {
          dismissed.push(id);
          return Promise.resolve();
        },
      },
      sessions: {
        get: (id) => held.get(id),
        list: () => [...held.values()],
        onChange(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        happened: (id, cause, still) => {
          steps.push("happened");
          const now = held.get(id);
          if (now !== undefined && (still?.(now) ?? true)) told.push([id, cause]);
          return Promise.resolve();
        },
        reread: (id) => {
          steps.push(`reread ${id}`);
          return Promise.resolve();
        },
        tabsKnown: (tabs) => known.push(tabs),
        sorted: () => sorted,
      },
      live,
      events: { endedByRun: (id) => ofRun.has(id) },
      now: () => new Date(),
      log: (line) => lines.push(line),
    });
  });

  afterEach(() => {
    moves.stop();
    vi.useRealTimers();
  });

  it.each<[AgentTabExitedPayload["reason"], [string, StatusCause][]]>([
    ["tab-closed", [["a", "tab-closed"]]],
    ["exit", [["a", "exit"]]],
    ["crash", []],
    ["quit", []],
  ])("an agent's end by %s tells %j, its transcript read first", async (reason, expected) => {
    moves.listTabs([tab("t1", "a")], false);
    moves.tabExited(exited(reason));
    await settle();
    expect(told).toEqual(expected);
    expect(steps).toEqual(expected.length === 0 ? [] : ["reread a", "happened"]);
  });

  it("ends a crash with the dead tab it left, once no other tab holds the session, and with no other end", async () => {
    moves.listTabs([tab("t1", "a", "exited"), tab("t2", "a", "exited"), tab("t3", "b")], true);
    moves.tabExited(exited("crash", "b", "t3"));
    moves.tabChanged(tab("t3", "b", "exited"), ["closed"], undefined);
    moves.tabChanged(tab("t1", "a", "exited"), ["closed"], undefined);
    moves.drop();
    expect(dismissed).toEqual([]);
    moves.listTabs([tab("t2", "a", "exited")], true);
    moves.tabChanged(tab("t2", "a", "exited"), ["closed"], undefined);
    expect(dismissed).toEqual(["a"]);
    await settle();
    expect(told).toEqual([["a", "tab-closed"]]);
  });

  it("a crash that takes its tab out of the list tells nothing, whichever is told first", async () => {
    for (const first of ["exited", "closed"]) {
      moves.listTabs([tab("t1", "a", "working")], false);
      if (first === "exited") moves.tabExited(exited("crash"));
      moves.tabChanged(tab("t1", "a", "exited"), ["closed"], undefined);
      if (first === "closed") moves.tabExited(exited("crash"));
    }
    await vi.advanceTimersByTimeAsync(EXIT_WAIT_MS);
    expect(told).toEqual([]);
  });

  it("a tab closed before its agent ran, whose end is never told, was closed by the user", async () => {
    const closeUntold = (): void => moves.tabChanged(tab("t1", "a", "exited"), ["closed"], undefined);
    moves.listTabs([tab("t1", "a", "exited")], true);
    moves.tabChanged(tab("t1", "a"), ["state"], undefined);
    closeUntold();
    await vi.advanceTimersByTimeAsync(EXIT_WAIT_MS - 1);
    expect(told).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(told).toEqual([["a", "tab-closed"]]);

    // Also when an agent of that tab crashed before and was started again in it.
    told = [];
    moves.listTabs([tab("t1", "a")], true);
    moves.tabExited(exited("crash"));
    moves.tabChanged(tab("t1", "a", "exited"), ["state"], undefined);
    moves.tabChanged(tab("t1", "a"), ["state"], undefined);
    closeUntold();
    await vi.advanceTimersByTimeAsync(EXIT_WAIT_MS);
    expect(told).toEqual([["a", "tab-closed"]]);
  });

  it("a tab that goes with the connection, or whose session another tab took meanwhile, was not", async () => {
    moves.listTabs([tab("t1", "a")], true);
    moves.tabChanged(tab("t1", "a", "exited"), ["closed"], undefined);
    moves.drop();
    await vi.advanceTimersByTimeAsync(EXIT_WAIT_MS);
    moves.listTabs([tab("t1", "a")], true);
    moves.tabChanged(tab("t1", "a", "exited"), ["closed"], undefined);
    moves.tabChanged(tab("t2", "a"), ["opened"], undefined);
    await vi.advanceTimersByTimeAsync(EXIT_WAIT_MS);
    expect(told).toEqual([]);
  });

  it("a tab with no agent running in it, restored or left by a crash, was closed by the user", async () => {
    moves.listTabs([tab("t1", "a", "exited")], true);
    moves.tabChanged(tab("t1", "a", "exited"), ["closed"], undefined);
    await settle();
    expect(told).toEqual([["a", "tab-closed"]]);
  });

  it("/clear ends the session the tab left; a fork, a resume, a first session and an unsure binding do not", async () => {
    moves.listTabs([tab("t1", "a")], false);
    for (const cause of ["fork", "resume", "first", "unknown"] as const) moves.tabChanged(tab("t1", cause === "unknown" ? null : "b"), ["session"], { cause, previousSessionId: "a" });
    await settle();
    expect(told).toEqual([]);
    moves.tabChanged(tab("t1", "b"), ["session"], { cause: "clear", previousSessionId: "a" });
    await settle();
    expect(told).toEqual([["a", "clear"]]);
  });

  it("a session another tab, a run or its provider still holds, or that its run ends, is not over", async () => {
    moves.listTabs([tab("t1", "a"), tab("t2", "a")], false);
    moves.tabExited(exited("tab-closed"));
    moves.listTabs([tab("t1", "a")], false);
    ofRun.add("a");
    moves.tabExited(exited("exit"));
    ofRun.clear();
    live.put("provider", "p", { sessionId: "a", agent: "claude", cwd: null, projectId: "alpha", state: "working", job: null, terminal: null });
    moves.tabExited(exited("exit"));
    moves.tabExited(exited("exit", null));
    await settle();
    expect(told).toEqual([]);
  });

  it("waits for a session with no record yet, and not for ever", async () => {
    moves.tabExited(exited("exit", "new"));
    put(session("new", {}, {}, { record: null }));
    await settle();
    expect(told).toEqual([]);
    put(session("new"));
    await settle();
    expect(told).toEqual([["new", "exit"]]);
    moves.tabExited(exited("exit", "late"));
    await vi.advanceTimersByTimeAsync(END_WAIT_MS + 1);
    put(session("late"));
    await settle();
    expect(told).toHaveLength(1);
  });

  it.each<[string, StatusCause | null]>([["done", "run-ended"], ["failed", "run-failed"], ["stopped-by-you", "run-stopped"], ["skipped", null]])("a run finished as %s tells %s", async (result, cause) => {
    moves.runEnded("a", result);
    await settle();
    expect(told).toEqual(cause === null ? [] : [["a", cause]]);
    expect(lines).toHaveLength(cause === null ? 1 : 0);
  });

  it("looks for silent sessions only while every open tab is known and the old sessions are sorted", async () => {
    put(session("q", { outsidePomade: true }, { lastActiveAt: ago(QUIET_MS) }));
    moves.listTabs([], false);
    await vi.advanceTimersByTimeAsync(SWEEP_MS);
    expect([told, known]).toEqual([[], []]);
    sorted = false;
    moves.listTabs([], true);
    await vi.advanceTimersByTimeAsync(SWEEP_MS);
    expect([told, known]).toEqual([[], [[]]]);
    sorted = true;
    put();
    await settle();
    expect(told).toEqual([["q", "quiet"]]);
    moves.drop();
    expect(known.at(-1)).toBeNull();
    await vi.advanceTimersByTimeAsync(SWEEP_MS * 2);
    expect(told).toHaveLength(1);
  });

  it("finds a session that falls silent within a minute", async () => {
    moves.listTabs([], true);
    put(session("s", {}, { unattended: true, lastActiveAt: ago(ENDED_MS - 1000) }));
    await settle();
    expect(told).toEqual([]);
    await vi.advanceTimersByTimeAsync(SWEEP_MS);
    expect(told).toEqual([["s", "ended"]]);
  });
});

describe("a session over by silence", () => {
  const at = Date.parse(NOW);
  const outside = { outsidePomade: true } as const;
  const DAY = 24 * 60 * 60 * 1000;
  const old = { lastActiveAt: ago(3 * DAY) };

  it.each<[string, Session, "quiet" | "ended" | null]>([
    ["outside Pomade, three days quiet", session("s", outside, old), "quiet"],
    ["outside Pomade, three days quiet, its original gone", session("s", outside, { ...old, fromCopy: true }), "quiet"],
    ["outside Pomade, quiet a second less", session("s", outside, { lastActiveAt: ago(3 * DAY - 1000) }), null],
    ["in Pomade, however long quiet", session("s", {}, old), null],
    ["outside, set Active yesterday", session("s", { ...outside, moved: { to: "active", at: ago(DAY) } }, old), null],
    ["outside, On hold", session("s", { ...outside, status: "on-hold" }, old), null],
    ["outside, in an open tab", session("s", outside, old, { tab: { tabId: "t", projectId: "alpha" } }), null],
    ["outside, running", session("s", outside, old, { live: "working" }), null],
    ["with no time known", session("s", outside, { lastActiveAt: null }), null],
    ["with no record", session("s", {}, old, { record: null }), null],
    ["a script's, silent", session("s", outside, { unattended: true, lastActiveAt: ago(ENDED_MS) }), "ended"],
    ["a script's, at work", session("s", outside, { unattended: true, lastActiveAt: ago(ENDED_MS - 1000) }), null],
    ["a script's, set Active by the user after its end", session("s", { ...outside, moved: { to: "active", at: ago(1000) } }, { unattended: true, lastActiveAt: ago(ENDED_MS) }), null],
    ["a provider's that runs by a script", session("s", {}, { unattended: true, lastActiveAt: ago(ENDED_MS) }, { startedByApp: "harbor" }), null],
    // Its rule goes by how it ran: a kind set by hand starts no move.
    ["a user's made Background by hand", session("s", { ...outside, kind: "background" }, { lastActiveAt: ago(ENDED_MS) }, { kind: "background", kindByHand: true }), null],
  ])("%s", (_name, over, expected) => {
    expect(overBySilence(over, at)).toBe(expected);
  });
});
