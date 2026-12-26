import type { AgentTabInfo } from "pomade-kit/protocol";
import { describe, expect, it } from "vitest";

import { isLiveNowAnswer } from "../../shared/live-now.ts";
import type { RosterChanged, RosterEntry } from "../../shared/roster.ts";
import type { SessionsChanged, Session } from "../../shared/sessions.ts";
import { testSession, testSummary } from "../../shared/test-sessions.ts";
import { keepBadge, startLiveNow, type Badge } from "./live-now.ts";
import { createLiveState, followTabs } from "./live-state.ts";
import type { KeptReport } from "../records/record-file.ts";

const T0 = "2026-11-24T10:00:00.000Z";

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

/** A report of the provider `harbor`: for the group `tools`, unless the patch places it. */
const report = (id: string, role: string, patch: Partial<KeptReport> = {}): KeptReport => ({
  id,
  app: "harbor",
  member: `${role}:${id}`,
  role: { id: role, label: role, labelMany: `${role}s` },
  place: { group: "tools" },
  ...patch,
});
const IN_PROJECT = { place: { project: "alpha" } };

const entry = (id: string, name: string): RosterEntry => ({ id, name, profile: null, problem: null, orphan: false, configDir: null, model: null, effort: null, provider: "claude", kind: "folder", hidden: false });

function setup() {
  const live = createLiveState(() => new Date(T0));
  const tabs = followTabs(live);
  const sessions = new Map<string, Session>();
  const sessionListeners = new Set<(changed: SessionsChanged) => void>();
  let agents = [entry("claude", "Claude Code"), entry("claude-pm", "PM")];
  const rosterListeners = new Set<(changed: RosterChanged) => void>();
  const reports = new Map<string, KeptReport>();
  const reportListeners = new Set<(id: string) => void>();
  const crashed = new Set<string>();
  const crashListeners = new Set<(id: string) => void>();
  const liveNow = startLiveNow({
    live,
    crashes: {
      sessionIds: () => [...crashed],
      onChange(listener) {
        crashListeners.add(listener);
        return () => crashListeners.delete(listener);
      },
    },
    sessions: {
      get: (id) => sessions.get(id),
      onChange(listener) {
        sessionListeners.add(listener);
        return () => sessionListeners.delete(listener);
      },
    },
    roster: {
      answer: () => ({ epoch: "r", revision: 1, agents, profilesOff: null }),
      onChange(listener) {
        rosterListeners.add(listener);
        return () => rosterListeners.delete(listener);
      },
    },
    reports: {
      ofSession: (id) => reports.get(id) ?? null,
      sessionIds: () => [...reports.keys()],
      describe: ({ app, member, role, task, place, startedBy, page }) => ({
        app,
        agent: null,
        member,
        role,
        task: task ?? null,
        group: "group" in place ? place.group : null,
        startedBy: startedBy ?? null,
        page: page ?? null,
      }),
      onSession(listener) {
        reportListeners.add(listener);
        return () => reportListeners.delete(listener);
      },
    },
  });
  const revisions: number[] = [];
  liveNow.onChange(({ revision }) => revisions.push(revision));
  return {
    live,
    tabs,
    liveNow,
    revisions,
    putSession(session: Session) {
      sessions.set(session.id, session);
      for (const listener of sessionListeners) listener({ epoch: "s", revision: 1 });
    },
    /** The session's agent crashes, or that is over. */
    setCrash(id: string, on: boolean) {
      if (on) crashed.add(id);
      else crashed.delete(id);
      for (const listener of crashListeners) listener(id);
    },
    /** Keep the reports, told of one by one, and wait for the rows. */
    async putReports(...next: KeptReport[]) {
      for (const one of next) {
        reports.set(one.id, one);
        for (const listener of reportListeners) listener(one.id);
      }
      await Promise.resolve();
    },
    setAgents(next: RosterEntry[]) {
      agents = next;
      for (const listener of rosterListeners) listener({ epoch: "r", revision: 2 });
    },
  };
}

describe("Live now", () => {
  it("answers one row per live agent tab: its project, session, state since when, and what the panel shows of the session", () => {
    const { tabs, liveNow, putSession } = setup();
    putSession(testSession({ id: "s1", record: { id: "s1", provider: "claude-code", agent: "claude", status: "active", name: "G4 tickets" } }));
    putSession(testSession({ id: "s2", summary: testSummary({ id: "s2", agent: "claude-pm", firstMessage: { text: 'why does <pasted_content id="1">\nthe\n panel flicker\n</pasted_content id="1">', at: null } }), record: null }));
    tabs.list([
      tab({ tabId: "t1", sessionId: "s1", state: "needs-you" }),
      tab({ tabId: "t2", sessionId: "s2", projectId: "beta", agentId: "claude-pm", state: "working" }),
      tab({ tabId: "t3", projectId: "__workspace__" }),
      tab({ tabId: "t4", sessionId: "s1", state: "exited" }),
    ]);
    expect(liveNow.answer().rows).toEqual([
      { kind: "tab", tabId: "t1", project: "alpha", sessionId: "s1", agent: "claude", agentName: "Claude Code", state: "needs-you", since: T0, name: "G4 tickets", firstMessage: null },
      { kind: "tab", tabId: "t2", project: "beta", sessionId: "s2", agent: "claude-pm", agentName: "PM", state: "working", since: T0, name: null, firstMessage: "why does the panel flicker" },
      { kind: "tab", tabId: "t3", project: "__workspace__", sessionId: null, agent: "claude", agentName: "Claude Code", state: "idle", since: T0, name: null, firstMessage: null },
    ]);
    expect(liveNow.answer().needsYou).toBe(1);
  });

  it("answers a row per Runner agent run while it runs: its job, run, project, agent, attached terminal — and counts one that waits", () => {
    const { live, liveNow, revisions } = setup();
    live.put("run", "nightly/review\0r1", { sessionId: "s9", agent: "claude-pm", cwd: "/w", projectId: "alpha", state: "working", job: "Nightly review", terminal: "run:nightly.review:r1" });
    live.put("run", "j\0r2", { sessionId: null, agent: "codex", cwd: "/w", projectId: "__workspace__", state: "working", job: "Triage", terminal: null });
    expect(liveNow.answer().rows).toEqual([
      { kind: "run", job: "j", run: "r2", name: "Triage", project: "__workspace__", sessionId: null, agent: "codex", agentName: "codex", state: "working", since: T0, terminal: null },
      { kind: "run", job: "nightly/review", run: "r1", name: "Nightly review", project: "alpha", sessionId: "s9", agent: "claude-pm", agentName: "PM", state: "working", since: T0, terminal: "run:nightly.review:r1" },
    ]);
    expect(liveNow.answer().needsYou).toBe(0);
    const before = revisions.length;
    live.put("run", "j\0r2", { sessionId: null, agent: "codex", cwd: "/w", projectId: "__workspace__", state: "needs-you", since: "2026-11-24T09:00:00.000Z", job: "Triage", terminal: null });
    expect(liveNow.answer().rows[0]).toMatchObject({ run: "r2", state: "needs-you", since: "2026-11-24T09:00:00.000Z" });
    expect(isLiveNowAnswer(liveNow.answer())).toBe(true);
    expect(liveNow.answer().needsYou).toBe(1);
    live.put("run", "j\0r2", null);
    expect(liveNow.answer().rows.map((row) => row.kind === "run" && row.run)).toEqual(["r1"]);
    expect(revisions.length).toBe(before + 2);
  });

  it("names a row's agent by its session once known — the agent its store belongs to, which a re-link changes — else by the tab or run", () => {
    const { live, tabs, liveNow, putSession, setAgents } = setup();
    setAgents([entry("claude", "Claude Code"), entry("claude-writer", "claude-writer"), entry("claude-writer-v2", "claude-writer-v2")]);
    tabs.list([tab({ tabId: "t1", sessionId: "s1", agentId: "claude-writer-v2" }), tab({ tabId: "t2", sessionId: "unknown", agentId: "claude-writer-v2" })]);
    live.put("run", "j\0r1", { sessionId: "s1", agent: "claude-writer-v2", cwd: "/w", projectId: "alpha", state: "working", job: "Nightly", terminal: null });
    const agents = (): [string | null, string][] => liveNow.answer().rows.map((row) => [row.kind === "run" ? row.run : row.kind === "crashed" ? row.sessionId : row.tabId, row.agent]);
    expect(agents()).toEqual([["r1", "claude-writer-v2"], ["t1", "claude-writer-v2"], ["t2", "claude-writer-v2"]]);
    putSession(testSession({ id: "s1", summary: testSummary({ id: "s1", agent: "claude-writer" }) }));
    expect(agents()).toEqual([["r1", "claude-writer"], ["t1", "claude-writer"], ["t2", "claude-writer-v2"]]);
    expect(liveNow.answer().rows.find((row) => row.agent === "claude-writer")?.agentName).toBe("claude-writer");
  });

  it("is a new revision whenever the answer changes — a tab, a session's name, the roster — and only then", () => {
    const { tabs, liveNow, revisions, putSession, setAgents } = setup();
    const first = liveNow.answer().revision;
    tabs.list([tab({ tabId: "t1", sessionId: "s1" })]);
    putSession(testSession({ id: "s1", record: { id: "s1", provider: "claude-code", agent: "claude", status: "active", name: "Named" } }));
    expect(liveNow.answer().rows[0]).toMatchObject({ name: "Named" });
    putSession(testSession({ id: "s1", record: { id: "s1", provider: "claude-code", agent: "claude", status: "done", name: "Named" } }));
    putSession(testSession({ id: "other" }));
    tabs.changed(tab({ tabId: "t1", sessionId: "s1", title: "Renamed" }), false);
    setAgents([entry("claude", "Claude")]);
    expect(liveNow.answer().rows[0]?.agentName).toBe("Claude");
    expect(revisions).toEqual([first + 1, first + 2, first + 3]);
    expect(liveNow.answer().revision).toBe(first + 3);
  });

  it("gives a session reported for a group a row of its own kind, and one on a task or in a project none, in the badge too", async () => {
    const { tabs, liveNow, revisions, putReports } = setup();
    tabs.list([
      tab({ tabId: "t1", sessionId: "chief", projectId: "__workspace__", state: "needs-you" }),
      tab({ tabId: "t2", sessionId: "hand", state: "needs-you" }),
      tab({ tabId: "t3", sessionId: "scout", state: "needs-you" }),
      tab({ tabId: "t4", sessionId: "own", state: "needs-you" }),
    ]);
    expect(liveNow.answer().rows.map((row) => row.kind)).toEqual(["tab", "tab", "tab", "tab"]);
    expect(liveNow.answer().needsYou).toBe(4);
    const before = revisions.length;

    // The reports come after the tabs are live, before any transcript.
    const page = { screen: { screen: "bridge", key: "tools" } };
    await putReports(report("chief", "chief", { page }), report("hand", "hand", { ...IN_PROJECT, startedBy: "chief" }), report("scout", "scout", { task: { id: "q", label: "Q-1", closed: false } }));
    expect(revisions.length).toBe(before + 1);
    expect(liveNow.answer().rows).toEqual([
      {
        kind: "group",
        tabId: "t1",
        focusable: true,
        project: "__workspace__",
        sessionId: "chief",
        agent: "claude",
        agentName: "Claude Code",
        state: "needs-you",
        since: T0,
        app: "harbor",
        role: { id: "chief", label: "chief", labelMany: "chiefs" },
        group: "tools",
        page,
        started: [{ app: "harbor", role: { id: "hand", label: "hand", labelMany: "hands" }, working: 0 }],
      },
      expect.objectContaining({ kind: "tab", tabId: "t4" }),
    ]);
    expect(isLiveNowAnswer(JSON.parse(JSON.stringify(liveNow.answer())))).toBe(true);
    expect(liveNow.answer().needsYou).toBe(2);
  });

  it("knows a group's own tab, which no tab strip holds; a Runner run of a reported session stays a run", async () => {
    const { live, tabs, liveNow, putReports } = setup();
    await putReports(report("chief", "chief"), report("hand", "hand", IN_PROJECT));
    tabs.list([tab({ tabId: "t1", sessionId: "chief", projectId: "__workspace__", groupId: "tools" })]);
    live.put("run", "j\0r1", { sessionId: "hand", agent: "claude", cwd: "/w", projectId: "alpha", state: "working", job: "Nightly", terminal: null });
    expect(liveNow.answer().rows).toEqual([expect.objectContaining({ kind: "run", run: "r1" }), expect.objectContaining({ kind: "group", tabId: "t1", focusable: false, page: null, started: [] })]);
  });

  it("counts by role what a member's sessions started and is Working: at any depth, by any id the member had, each session once", async () => {
    const { tabs, liveNow, putReports } = setup();
    await putReports(
      report("chief-1", "chief", { member: "chief:1" }),
      // The same member under its next id, which says it came from the first: not one it started.
      report("chief-2", "chief", { member: "chief:1", startedBy: "chief-1" }),
      report("chief-9", "chief", { member: "chief:9" }),
      report("hand-old", "hand", { ...IN_PROJECT, startedBy: "chief-1" }),
      report("hand-new", "hand", { ...IN_PROJECT, startedBy: "chief-2" }),
      report("hand-idle", "hand", { ...IN_PROJECT, startedBy: "chief-2" }),
      report("scout", "scout", { ...IN_PROJECT, startedBy: "hand-new" }),
      report("lost", "hand", { ...IN_PROJECT, startedBy: "nobody-knows" }),
      report("gone", "hand", { ...IN_PROJECT, startedBy: "chief-1" }),
      // Another provider's session, and members of the same name there.
      report("other", "chief", { app: "quay", member: "chief:1", ...IN_PROJECT }),
      report("loop-a", "hand", { ...IN_PROJECT, startedBy: "loop-b" }),
      report("loop-b", "hand", { ...IN_PROJECT, startedBy: "loop-a" }),
      report("loop-self", "hand", { ...IN_PROJECT, startedBy: "loop-self" }),
    );
    const working = ["chief-2", "hand-old", "hand-new", "scout", "lost", "other", "loop-a", "loop-b", "loop-self"];
    tabs.list([
      ...working.map((id) => tab({ tabId: id, sessionId: id, state: "working" })),
      tab({ tabId: "hand-old-again", sessionId: "hand-old", state: "working" }),
      tab({ tabId: "hand-idle", sessionId: "hand-idle", state: "idle" }),
      tab({ tabId: "chief-9", sessionId: "chief-9", state: "idle" }),
    ]);
    const started = () => Object.fromEntries(liveNow.answer().rows.flatMap((row) => (row.kind === "group" ? [[row.sessionId, row.started.map((s) => [s.role.id, s.working])]] : [])));
    expect(started()).toEqual({ "chief-2": [["hand", 2], ["scout", 1]], "chief-9": [] });

    tabs.changed(tab({ tabId: "scout", sessionId: "scout", state: "needs-you" }), false);
    expect(started()["chief-2"]).toEqual([["hand", 2], ["scout", 0]]);
  });

  it("gives a session its provider runs itself the same row without a tab, and none on a task, in a project or without a report", async () => {
    const { live, tabs, liveNow, putReports } = setup();
    const running = (id: string, state: "idle" | "working" | "needs-you"): void =>
      live.put("provider", id, { sessionId: id, agent: "harbor-crew", cwd: null, projectId: "__workspace__", state, job: null, terminal: null });
    const page = { screen: { screen: "bridge", key: "tools" } };
    running("chief", "idle");
    running("hand", "working");
    expect(liveNow.answer().rows).toEqual([]);
    await putReports(report("chief", "chief", { page }), report("hand", "hand", { ...IN_PROJECT, startedBy: "chief" }));
    const row = { kind: "group", tabId: null, focusable: false, project: "__workspace__", sessionId: "chief", agent: "harbor-crew", app: "harbor", state: "idle", since: T0, group: "tools", page };
    expect(liveNow.answer().rows).toEqual([expect.objectContaining({ ...row, started: [expect.objectContaining({ working: 1 })] })]);
    expect(isLiveNowAnswer(JSON.parse(JSON.stringify(liveNow.answer())))).toBe(true);

    // What a crewmate needs is its provider's to tell; what the first mate needs is in the badge.
    running("hand", "needs-you");
    expect(liveNow.answer().needsYou).toBe(0);
    running("chief", "needs-you");
    expect(liveNow.answer().needsYou).toBe(1);

    // Resumed in a tab too it is the tab's row, once.
    tabs.list([tab({ tabId: "t1", sessionId: "chief", state: "working" })]);
    expect(liveNow.answer().rows).toEqual([expect.objectContaining({ ...row, tabId: "t1", focusable: true, project: "alpha", agent: "claude", state: "working" })]);
    tabs.list([]);
    live.put("provider", "chief", null);
    expect(liveNow.answer().rows).toEqual([]);
  });

  it("ends on a loop that goes through a group's session, and counts the others in it", async () => {
    const { tabs, liveNow, putReports } = setup();
    await putReports(report("chief", "chief", { startedBy: "hand" }), report("hand", "hand", { ...IN_PROJECT, startedBy: "chief" }));
    tabs.list([tab({ tabId: "t1", sessionId: "chief", state: "working" }), tab({ tabId: "t2", sessionId: "hand", state: "working" })]);
    expect(liveNow.answer().rows).toEqual([expect.objectContaining({ sessionId: "chief", started: [expect.objectContaining({ working: 1 })] })]);
  });

  it("tells a tab whose last turn was not seen as Waiting, and counts it apart from Needs you", () => {
    const { tabs, liveNow } = setup();
    tabs.list([tab({ tabId: "t1", seen: false }), tab({ tabId: "t2", seen: true }), tab({ tabId: "t3", state: "working", seen: false }), tab({ tabId: "t4", state: "needs-you" })]);
    expect(liveNow.answer().rows.map((row) => row.state)).toEqual(["waiting", "idle", "working", "needs-you"]);
    expect(liveNow.answer()).toMatchObject({ needsYou: 1, waiting: 1 });
    expect(isLiveNowAnswer(JSON.parse(JSON.stringify(liveNow.answer())))).toBe(true);
  });

  it("keeps a row for a session whose agent crashed: Needs you since then, in the project it shows in", () => {
    const { liveNow, putSession, setCrash } = setup();
    const AT = "2026-11-24T09:10:00.000Z";
    const session = (id: string, patch: Partial<Session> = {}): Session =>
      testSession({ id, summary: testSummary({ id, agent: "claude-pm", firstMessage: { text: "draw\nthe beds", at: null } }), record: null, attribution: { projects: ["beta", "alpha"], by: "folder", sharedFolder: true }, crashedAt: AT, ...patch });
    // Its transcript is not read yet.
    setCrash("s1", true);
    expect(liveNow.answer().rows).toEqual([]);
    putSession(session("s1"));
    expect(liveNow.answer()).toMatchObject({ needsYou: 1, waiting: 0 });
    expect(liveNow.answer().rows).toEqual([{ kind: "crashed", sessionId: "s1", project: "beta", agent: "claude-pm", agentName: "PM", state: "needs-you", since: AT, name: null, firstMessage: "draw the beds" }]);
    expect(isLiveNowAnswer(JSON.parse(JSON.stringify(liveNow.answer())))).toBe(true);
    // Nothing to resume, and one that does not carry its crash: live again, or a provider's.
    putSession(session("s2", { hidden: "empty" }));
    putSession(session("s3", { crashedAt: null }));
    setCrash("s2", true);
    setCrash("s3", true);
    expect(liveNow.answer().rows).toHaveLength(1);
    setCrash("s1", false);
    expect(liveNow.answer().rows).toEqual([]);
  });

  it("paints the badge amber for the Waiting rows only when nothing needs the user", () => {
    const { tabs, liveNow } = setup();
    const set: Badge[] = [];
    const badge = keepBadge(liveNow, () => undefined);
    badge.connected((shown) => {
      set.push(shown);
      return Promise.resolve();
    });
    tabs.list([tab({ tabId: "t1", state: "needs-you" }), tab({ tabId: "t2", seen: false })]);
    tabs.changed(tab({ tabId: "t1", seen: true }), false);
    badge.ready();
    tabs.changed(tab({ tabId: "t2", seen: true }), false);
    expect(set).toEqual([{ count: 1, urgent: true }, { count: 1, waiting: true }, { count: 1, waiting: true }, { count: 0 }]);
  });

  it("keeps the badge at the Needs you rows while connected: set on a change, cleared at none, set again when Pomade is ready", async () => {
    const { tabs, liveNow } = setup();
    const set: number[] = [];
    const badge = keepBadge(liveNow, () => undefined);
    tabs.list([tab({ tabId: "t1", state: "needs-you" })]);
    expect(set).toEqual([]);

    badge.connected(({ count }) => {
      set.push(count);
      return Promise.resolve();
    });
    expect(set).toEqual([1]);
    tabs.list([tab({ tabId: "t1", state: "needs-you" }), tab({ tabId: "t2", state: "needs-you" })]);
    tabs.changed(tab({ tabId: "t2", state: "working" }), false);
    tabs.changed(tab({ tabId: "t2", state: "idle" }), false);
    badge.ready();
    tabs.changed(tab({ tabId: "t1", state: "working" }), false);
    badge.ready();
    expect(set).toEqual([1, 2, 1, 1, 0]);

    badge.disconnected();
    tabs.changed(tab({ tabId: "t1", state: "needs-you" }), false);
    expect(set).toEqual([1, 2, 1, 1, 0]);
    // A new connection: Pomade shows none of the app's badges.
    badge.connected(({ count }) => {
      set.push(count);
      return Promise.reject(new Error("gone"));
    });
    expect(set).toEqual([1, 2, 1, 1, 0, 1]);
    await Promise.resolve();
  });
});
