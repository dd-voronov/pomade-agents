import type { AgentTabInfo } from "pomade-kit/protocol";
import { describe, expect, it } from "vitest";

import { createLiveState, followTabs } from "./live-state.ts";

const T0 = "2026-11-21T10:00:00.000Z";

function tab(patch: Partial<AgentTabInfo> & Pick<AgentTabInfo, "tabId">): AgentTabInfo {
  return {
    projectId: "alpha",
    agentId: "claude",
    cwd: "/w/alpha",
    launchedAt: T0,
    sessionId: null,
    title: "Claude",
    titleSource: "default",
    unnamed: false,
    state: "idle",
    ...patch,
  };
}

function setup() {
  let clock = new Date(T0);
  const state = createLiveState(() => clock);
  const tabs = followTabs(state);
  const heard: string[][] = [];
  state.onChange((ids) => heard.push([...ids].sort()));
  return {
    state,
    tabs,
    heard,
    at(iso: string) {
      clock = new Date(iso);
    },
  };
}

describe("the live state", () => {
  it("takes a session's state from its tab before its provider, and from its provider before a run", () => {
    const { state, tabs } = setup();
    const facts = { sessionId: "s1", agent: "harbor-crew", cwd: null, projectId: "alpha", job: null, terminal: null };
    state.put("run", "job/1", { ...facts, state: "working" });
    state.put("provider", "s1", { ...facts, state: "idle" });
    expect(state.ofSession("s1").live).toBe("idle");
    tabs.list([tab({ tabId: "t1", sessionId: "s1", state: "needs-you" })]);
    expect(state.ofSession("s1").live).toBe("needs-you");
    state.put("provider", "s1", { ...facts, state: "working" });
    expect(state.ofSession("s1").live).toBe("needs-you");
    tabs.list([]);
    expect(state.ofSession("s1").live).toBe("working");
  });

  it("takes each session's state from the agent tab bound to it, and dates it when it changes", () => {
    const { state, tabs, heard, at } = setup();
    expect(state.ofSession("s1")).toEqual({ live: "closed", liveSince: null, waiting: false });

    tabs.list([tab({ tabId: "t1", sessionId: "s1", state: "working" }), tab({ tabId: "t2" })]);
    expect(state.ofSession("s1")).toEqual({ live: "working", liveSince: T0, waiting: false });
    expect(heard).toEqual([["s1"]]);

    at("2026-11-21T10:01:00.000Z");
    tabs.changed(tab({ tabId: "t1", sessionId: "s1", state: "needs-you" }), false);
    expect(state.ofSession("s1")).toEqual({ live: "needs-you", liveSince: "2026-11-21T10:01:00.000Z", waiting: false });

    at("2026-11-21T10:02:00.000Z");
    tabs.changed(tab({ tabId: "t1", sessionId: "s1", state: "needs-you", title: "Renamed" }), false);
    expect(state.ofSession("s1").liveSince).toBe("2026-11-21T10:01:00.000Z");
    expect(heard).toHaveLength(2);

    at("2026-11-21T10:03:00.000Z");
    tabs.changed(tab({ tabId: "t1", sessionId: "s1", state: "idle" }), false);
    expect(state.ofSession("s1")).toEqual({ live: "idle", liveSince: "2026-11-21T10:03:00.000Z", waiting: false });
  });

  it("is Closed since the moment the tab's agent exits or the tab leaves", () => {
    const { state, tabs, heard, at } = setup();
    tabs.list([tab({ tabId: "t1", sessionId: "s1", state: "working" }), tab({ tabId: "t2", sessionId: "s2" })]);
    at("2026-11-21T10:05:00.000Z");
    tabs.changed(tab({ tabId: "t1", sessionId: "s1", state: "exited" }), false);
    expect(state.ofSession("s1")).toEqual({ live: "closed", liveSince: "2026-11-21T10:05:00.000Z", waiting: false });
    at("2026-11-21T10:06:00.000Z");
    tabs.changed(tab({ tabId: "t2", sessionId: "s2", state: "exited" }), true);
    expect(state.ofSession("s2")).toEqual({ live: "closed", liveSince: "2026-11-21T10:06:00.000Z", waiting: false });
    expect(heard).toEqual([["s1", "s2"], ["s1"], ["s2"]]);
    expect(state.entries()).toEqual([]);
  });

  it("follows a tab to its next session: the one it left is Closed, the new one live", () => {
    const { state, tabs, heard, at } = setup();
    tabs.list([tab({ tabId: "t1", sessionId: "s1", state: "idle" })]);
    at("2026-11-21T10:10:00.000Z");
    tabs.changed(tab({ tabId: "t1", sessionId: "s2", state: "idle" }), false);
    expect(state.ofSession("s1")).toEqual({ live: "closed", liveSince: "2026-11-21T10:10:00.000Z", waiting: false });
    expect(state.ofSession("s2")).toEqual({ live: "idle", liveSince: "2026-11-21T10:10:00.000Z", waiting: false });
    expect(heard.at(-1)).toEqual(["s1", "s2"]);
  });

  it("lists an agent tab not prompted yet as live with no session, and leaves out one whose agent exited", () => {
    const { state, tabs, heard } = setup();
    tabs.list([tab({ tabId: "t1" }), tab({ tabId: "t2", state: "exited", sessionId: "old" })]);
    expect(state.entries()).toEqual([{ source: "tab", key: "t1", sessionId: null, agent: "claude", cwd: "/w/alpha", projectId: "alpha", state: "idle", job: null, terminal: null, since: T0 }]);
    expect(state.ofSession("old")).toEqual({ live: "closed", liveSince: null, waiting: false });
    expect(heard).toEqual([]);
  });

  it("marks a tab at rest whose last turn was not seen as waiting, `idle` all the same; `seen` counts in either order, and only at rest", () => {
    const { state, tabs, heard, at } = setup();
    const mine = (patch: Partial<AgentTabInfo>): void => tabs.changed(tab({ tabId: "t1", sessionId: "s1", ...patch }), false);
    const IDLE = { live: "idle", liveSince: "2026-11-21T10:01:00.000Z" };
    mine({ state: "working", seen: true });
    at("2026-11-21T10:01:00.000Z");
    mine({ state: "idle", seen: true });
    expect(state.ofSession("s1")).toEqual({ ...IDLE, waiting: false });
    at("2026-11-21T10:02:00.000Z");
    mine({ state: "idle", seen: false });
    expect(state.ofSession("s1")).toEqual({ ...IDLE, waiting: true });
    expect(state.entries()).toMatchObject([{ state: "idle", waiting: true, since: IDLE.liveSince }]);
    mine({ state: "idle", seen: true });
    expect(state.ofSession("s1")).toEqual({ ...IDLE, waiting: false });
    expect(heard).toEqual([["s1"], ["s1"], ["s1"], ["s1"]]);
    // Pomade keeps the mark while the next turn runs or asks.
    mine({ state: "working", seen: false });
    expect(state.ofSession("s1")).toMatchObject({ live: "working", waiting: false });
    mine({ state: "needs-you", seen: false });
    expect(state.ofSession("s1")).toMatchObject({ live: "needs-you", waiting: false });
    // An older Pomade says nothing of it.
    mine({ state: "idle" });
    expect(state.ofSession("s1")).toMatchObject({ live: "idle", waiting: false });
  });

  it("lets a waiting tab stand for its session before one that is idle", () => {
    const { state, tabs } = setup();
    tabs.list([tab({ tabId: "t1", sessionId: "s", seen: true }), tab({ tabId: "t2", sessionId: "s", seen: false })]);
    expect(state.ofSession("s")).toMatchObject({ live: "idle", waiting: true });
  });

  it("answers the most urgent state when two entries hold one session", () => {
    const { state, tabs } = setup();
    tabs.list([tab({ tabId: "t1", sessionId: "s", state: "idle" }), tab({ tabId: "t2", sessionId: "s", state: "needs-you" })]);
    expect(state.ofSession("s").live).toBe("needs-you");
    tabs.changed(tab({ tabId: "t2", sessionId: "s", state: "working" }), false);
    expect(state.ofSession("s").live).toBe("working");
  });

  it("a new listing replaces the tabs: a state that stays keeps its date, a tab gone is Closed", () => {
    const { state, tabs, at } = setup();
    tabs.list([tab({ tabId: "t1", sessionId: "s1", state: "working" }), tab({ tabId: "t2", sessionId: "s2" })]);
    at("2026-11-21T11:00:00.000Z");
    tabs.list([tab({ tabId: "t1", sessionId: "s1", state: "working" })]);
    expect(state.ofSession("s1")).toEqual({ live: "working", liveSince: T0, waiting: false });
    expect(state.ofSession("s2")).toEqual({ live: "closed", liveSince: "2026-11-21T11:00:00.000Z", waiting: false });
    tabs.list([]);
    expect(state.entries()).toEqual([]);
    expect(state.ofSession("s1")).toEqual({ live: "closed", liveSince: "2026-11-21T11:00:00.000Z", waiting: false });
  });

  it("takes a session's state from a tab bound to it over a run of it, and from the run once the tab goes", () => {
    const { state, tabs } = setup();
    state.put("run", "r1", { sessionId: "s", agent: "claude", cwd: "/w", projectId: "alpha", state: "working", job: "Nightly", terminal: null });
    expect(state.ofSession("s").live).toBe("working");
    tabs.list([tab({ tabId: "t1", sessionId: "s", state: "idle" })]);
    expect(state.ofSession("s").live).toBe("idle");
    tabs.list([]);
    expect(state.ofSession("s").live).toBe("working");
  });

  it("keeps each source's entries apart: replacing the tabs leaves the runs", () => {
    const { state, tabs } = setup();
    state.put("run", "r1", { sessionId: "s9", agent: "claude", cwd: "/w", projectId: "alpha", state: "working", job: "Nightly", terminal: null });
    tabs.list([tab({ tabId: "t1" })]);
    tabs.list([]);
    expect(state.entries()).toEqual([{ source: "run", key: "r1", sessionId: "s9", agent: "claude", cwd: "/w", projectId: "alpha", state: "working", job: "Nightly", terminal: null, since: T0 }]);
    expect(state.ofSession("s9").live).toBe("working");
  });

  it("tells its entry listeners of every entry that came, went or changed — one bound to no session too — and of nothing else", () => {
    const { state, tabs } = setup();
    let heard = 0;
    state.onEntries(() => (heard += 1));
    tabs.list([tab({ tabId: "t1" })]);
    expect(heard).toBe(1);
    tabs.list([tab({ tabId: "t1" })]);
    tabs.changed(tab({ tabId: "t1", title: "Renamed" }), false);
    expect(heard).toBe(1);
    tabs.changed(tab({ tabId: "t1", state: "needs-you" }), false);
    tabs.changed(tab({ tabId: "t1", projectId: "beta", state: "needs-you" }), false);
    expect(state.entries()).toMatchObject([{ key: "t1", projectId: "beta", sessionId: null, state: "needs-you" }]);
    tabs.changed(tab({ tabId: "t1" }), true);
    expect(heard).toBe(4);
  });
});
