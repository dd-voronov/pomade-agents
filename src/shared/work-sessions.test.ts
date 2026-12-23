import { describe, expect, it } from "vitest";
import type { SessionStatus } from "pomade-kit/protocol";

import type { Session } from "./sessions.ts";
import { testSession, testSummary } from "./test-sessions.ts";
import { agentCounts as countAgents, agentsWithSessions, isAgentCountsAnswer, isWorkSession, providerCounts, type AgentCountsParams, type CostSince, type DaysSince } from "./work-sessions.ts";

const WINDOWS: AgentCountsParams = { weekFrom: "2026-11-23T00:00:00.000Z", projectsFrom: "2026-08-26T00:00:00.000Z" };

/** Each session spent its whole cost when it was last active. */
const spentWhenLastActive: CostSince = (s, from) => (Date.parse(s.summary.lastActiveAt ?? s.summary.startedAt ?? "") >= from ? s.summary.costUsd : 0);
/** The counts, as `spentWhenLastActive` unless `spent` says otherwise. */
const agentCounts = (sessions: Session[], windows: AgentCountsParams, spent: CostSince = spentWhenLastActive) => countAgents(sessions, windows, spent);

const session = (
  id: string,
  opts: { agent?: string; status?: SessionStatus | null; projects?: string[]; at?: string | null; started?: string | null; cost?: number | null } = {},
): Session => {
  const agent = opts.agent ?? "claude";
  return testSession({
    id,
    summary: testSummary({ id, agent, lastActiveAt: opts.at === undefined ? "2026-11-24T10:00:00.000Z" : opts.at, startedAt: opts.started ?? null, costUsd: opts.cost ?? null }),
    record: opts.status === null ? null : { id, provider: "claude-code", agent, status: opts.status ?? "active" },
    attribution: { projects: opts.projects ?? [], by: "folder", sharedFolder: (opts.projects ?? []).length > 1 },
  });
};

describe("the work-session rule", () => {
  it("counts every status but Done–skip/Failed, and a session without a record yet", () => {
    expect(isWorkSession(session("a", { status: "active" }))).toBe(true);
    expect(isWorkSession(session("h", { status: "on-hold" }))).toBe(true);
    expect(isWorkSession(session("d", { status: "done" }))).toBe(true);
    expect(isWorkSession(session("s", { status: "done-skip" }))).toBe(false);
    expect(isWorkSession(session("n", { status: null }))).toBe(true);
  });

  it("counts a hidden (empty) session", () => {
    const empty: Session = { ...session("e"), hidden: "empty" };
    expect(isWorkSession(empty)).toBe(true);
  });
});

describe("agent counts", () => {
  it("per agent: last active, this week's work sessions and ~$; per project: the window's count and the last session", () => {
    const counts = agentCounts(
      [
        session("a1", { projects: ["alpha"], at: "2026-11-24T10:00:00.000Z", cost: 1.5 }),
        session("a2", { projects: ["alpha"], at: "2026-11-20T10:00:00.000Z", cost: 2 }),
        session("b1", { projects: ["beta"], at: "2026-11-23T09:00:00.000Z", cost: null }),
        session("old", { projects: ["gamma"], at: "2026-05-01T10:00:00.000Z", cost: 9 }),
        session("w", { projects: [], at: "2026-11-23T00:00:00.000Z", cost: 0.5 }),
        session("x", { agent: "claude-coder", projects: ["beta"], at: "2026-10-01T10:00:00.000Z", cost: 3 }),
      ],
      WINDOWS,
    );
    expect(counts).toEqual([
      {
        agent: "claude",
        lastActiveAt: "2026-11-24T10:00:00.000Z",
        week: { sessions: 3, costUsd: 2 },
        projects: [
          { project: "alpha", sessions: 2, lastAt: "2026-11-24T10:00:00.000Z" },
          { project: "beta", sessions: 1, lastAt: "2026-11-23T09:00:00.000Z" },
          { project: "__workspace__", sessions: 1, lastAt: "2026-11-23T00:00:00.000Z" },
          { project: "gamma", sessions: 0, lastAt: "2026-05-01T10:00:00.000Z" },
        ],
      },
      {
        agent: "claude-coder",
        lastActiveAt: "2026-10-01T10:00:00.000Z",
        week: { sessions: 0, costUsd: null },
        projects: [{ project: "beta", sessions: 1, lastAt: "2026-10-01T10:00:00.000Z" }],
      },
    ]);
  });

  it("sums what a session active in the week spent from its start on, not its whole cost", () => {
    const asked: [string, number][] = [];
    const [claude] = agentCounts([session("long", { cost: 4 }), session("new", { cost: 2 }), session("unpriced", { cost: 5 }), session("old", { at: "2026-05-01T10:00:00.000Z", cost: 9 })], WINDOWS, (s, from) => {
      asked.push([s.id, from]);
      return s.id === "long" ? 1 : s.id === "unpriced" ? null : s.id === "old" ? 0 : s.summary.costUsd;
    });
    expect(claude?.week).toEqual({ sessions: 3, costUsd: 3 });
    expect(asked).toEqual(["long", "new", "unpriced", "old"].map((id) => [id, Date.parse(WINDOWS.weekFrom)]));
  });

  it("adds what the sub-agents of a session idle since before the week spent in it, without counting the session", () => {
    const idle = session("idle", { at: "2026-11-22T23:50:00.000Z", projects: ["alpha"] });
    expect(agentCounts([idle], WINDOWS, () => 5)[0]?.week).toEqual({ sessions: 0, costUsd: 5 });
    expect(agentCounts([idle], WINDOWS, () => 0)[0]?.week).toEqual({ sessions: 0, costUsd: null });
    expect(agentCounts([idle], WINDOWS, () => null)[0]?.week).toEqual({ sessions: 0, costUsd: null });
  });

  it("a Skip/Failed session leaves every count and sum, and comes back with another status", () => {
    const kept = session("a1", { projects: ["alpha"], cost: 1 });
    const skipped = agentCounts([kept, session("a2", { projects: ["alpha"], cost: 2, status: "done-skip" })], WINDOWS);
    expect(skipped[0]?.week).toEqual({ sessions: 1, costUsd: 1 });
    expect(skipped[0]?.projects).toEqual([{ project: "alpha", sessions: 1, lastAt: "2026-11-24T10:00:00.000Z" }]);
    expect(agentCounts([session("s", { status: "done-skip", cost: 5 })], WINDOWS)).toEqual([]);
    const back = agentCounts([kept, session("a2", { projects: ["alpha"], cost: 2, status: "done" })], WINDOWS);
    expect(back[0]?.week).toEqual({ sessions: 2, costUsd: 3 });
    expect(back[0]?.projects[0]?.sessions).toBe(2);
  });

  it("a session moved to another project counts there, and no longer where it was", () => {
    const before = agentCounts([session("a1", { projects: ["alpha"] }), session("m", { projects: ["alpha"] })], WINDOWS);
    expect(before[0]?.projects.map((p) => [p.project, p.sessions])).toEqual([["alpha", 2]]);
    const after = agentCounts([session("a1", { projects: ["alpha"] }), session("m", { projects: ["beta"] })], WINDOWS);
    expect(after[0]?.projects.map((p) => [p.project, p.sessions])).toEqual([
      ["alpha", 1],
      ["beta", 1],
    ]);
  });

  it("a shared-folder session counts in each of its projects; the agent's week counts it once", () => {
    const [claude] = agentCounts([session("s", { projects: ["alpha", "twin"], cost: 1 })], WINDOWS);
    expect(claude?.week).toEqual({ sessions: 1, costUsd: 1 });
    expect(claude?.projects.map((p) => p.project).sort()).toEqual(["alpha", "twin"]);
  });

  it("times: the last activity, else the start; a session with neither counts in no window and leaves times null", () => {
    const [started] = agentCounts([session("s", { at: null, started: "2026-11-23T08:00:00.000Z" })], WINDOWS);
    expect(started?.lastActiveAt).toBe("2026-11-23T08:00:00.000Z");
    expect(started?.week.sessions).toBe(1);
    const [timeless] = agentCounts([session("t", { at: null, started: null })], WINDOWS);
    expect(timeless).toEqual({ agent: "claude", lastActiveAt: null, week: { sessions: 0, costUsd: null }, projects: [{ project: "__workspace__", sessions: 0, lastAt: null }] });
  });

  it("the windows include their start", () => {
    const [claude] = agentCounts([session("edge", { at: WINDOWS.weekFrom, projects: ["alpha"] })], { weekFrom: WINDOWS.weekFrom, projectsFrom: WINDOWS.weekFrom });
    expect(claude?.week.sessions).toBe(1);
    expect(claude?.projects[0]?.sessions).toBe(1);
  });

  it("names every agent with a session of any status, a Skip/Failed one included", () => {
    expect(agentsWithSessions([session("a", { agent: "codex" }), session("s", { agent: "claude-tax", status: "done-skip" }), session("b", { agent: "codex" })])).toEqual(["claude-tax", "codex"]);
    expect(agentsWithSessions([])).toEqual([]);
  });

  it("checks an answer", () => {
    const agents = agentCounts([session("a", { projects: ["alpha"], cost: 1 })], WINDOWS);
    const base = { epoch: "e", revision: 3, indexing: false, providers: [], withSessions: ["claude"] };
    expect(isAgentCountsAnswer({ ...base, agents })).toBe(true);
    expect(isAgentCountsAnswer({ ...base, agents: [], withSessions: [] })).toBe(true);
    expect(isAgentCountsAnswer({ ...base, revision: -1, agents })).toBe(false);
    expect(isAgentCountsAnswer({ ...base, agents: [{ ...agents[0], week: { sessions: 1 } }] })).toBe(false);
    expect(isAgentCountsAnswer({ ...base, agents: [{ ...agents[0], projects: [{ project: "", sessions: 1, lastAt: null }] }] })).toBe(false);
    expect(isAgentCountsAnswer({ epoch: "e", revision: 3, indexing: false, providers: [], agents })).toBe(false);
    expect(isAgentCountsAnswer({ ...base, agents, withSessions: [""] })).toBe(false);
    const role = { id: "r", label: "One", labelMany: "Many", group: false, week: { sessions: 1, costUsd: null } };
    const provider = { app: "harbor", lastActiveAt: null, agents: ["claude"], week: { sessions: 1, costUsd: 2, days: 1 }, roles: [role] };
    const withProvider = (patch: object): unknown => ({ ...base, agents, providers: [{ ...provider, ...patch }] });
    expect(isAgentCountsAnswer(withProvider({}))).toBe(true);
    expect(isAgentCountsAnswer(withProvider({ week: { sessions: 1, costUsd: 2 } }))).toBe(false);
    expect(isAgentCountsAnswer(withProvider({ roles: [{ ...role, labelMany: "" }] }))).toBe(false);
    expect(isAgentCountsAnswer({ ...base, agents, providers: undefined })).toBe(false);
  });
});

describe("provider counts", () => {
  type Told = Parameters<typeof session>[1] & { app?: string; role?: string; many?: string; group?: string; task?: string };
  const told = (id: string, { app = "harbor", role = "hand", many = `${role}s`, group, task, ...opts }: Told = {}): Session => ({
    ...session(id, opts),
    startedByApp: app,
    reported: { app, agent: null, member: id, role: { id: role, label: role, labelMany: many }, task: task === undefined ? null : { id: task, label: task, closed: false }, group: group ?? null, startedBy: null, page: null },
  });
  const dayActive: DaysSince = (s, from) => (Date.parse(s.summary.lastActiveAt ?? "") >= from ? [(s.summary.lastActiveAt ?? "").slice(0, 10)] : []);
  const counts = (sessions: Session[], spent: CostSince = spentWhenLastActive) => providerCounts(sessions, WINDOWS.weekFrom, spent, dayActive);
  const OLD = "2026-11-01T10:00:00.000Z";

  it("hold each reported work session once, split by role, whichever agent ran it; the others not at all", () => {
    const [harbor, ...rest] = counts([
      session("mine", { cost: 50 }),
      told("a", { role: "chief", group: "tools", cost: 2, started: "2026-11-23T08:00:00.000Z" }),
      told("b", { cost: 3, at: "2026-11-25T10:00:00.000Z", projects: ["alpha", "beta"], started: "2026-11-24T08:00:00.000Z" }),
      told("c", { cost: 4, agent: "codex", started: "2026-11-24T09:00:00.000Z" }),
      told("skipped", { cost: 9, status: "done-skip", at: "2026-11-26T10:00:00.000Z", started: "2026-11-25T09:00:00.000Z" }),
      told("old", { cost: 7, at: OLD, started: OLD, role: "retired" }),
    ]);
    expect(rest).toEqual([]);
    expect(harbor).toEqual({
      app: "harbor",
      lastActiveAt: "2026-11-25T10:00:00.000Z",
      agents: ["claude", "codex"],
      week: { sessions: 3, costUsd: 9, days: 2 },
      roles: [
        { id: "retired", label: "retired", labelMany: "retireds", group: false, week: { sessions: 0, costUsd: null } },
        { id: "chief", label: "chief", labelMany: "chiefs", group: true, week: { sessions: 1, costUsd: 2 } },
        { id: "hand", label: "hand", labelMany: "hands", group: false, week: { sessions: 2, costUsd: 7 } },
      ],
    });
  });

  it("hold the sessions of the provider's own folder it has not reported, in no role", () => {
    const [harbor] = counts([told("a", { cost: 2, agent: "harbor-crew" }), { ...session("helper", { cost: 1, agent: "harbor-crew" }), startedByApp: "harbor" }]);
    expect(harbor).toMatchObject({ agents: ["harbor-crew"], week: { sessions: 2, costUsd: 3 }, roles: [{ id: "hand", week: { sessions: 1, costUsd: 2 } }] });
  });

  it("leave what has no price out of the sums, unknown when nothing has one", () => {
    const [harbor] = counts([told("a", { cost: 2 }), told("b"), told("c", { role: "scout" })]);
    expect(harbor?.week).toMatchObject({ sessions: 3, costUsd: 2 });
    expect(harbor?.roles.map((r) => [r.id, r.week])).toEqual([["hand", { sessions: 2, costUsd: 2 }], ["scout", { sessions: 1, costUsd: null }]]);
  });

  it("add what an idle session's sub-agents spent in the week, without the session", () => {
    expect(counts([told("a", { at: OLD })], () => 5)[0]?.week).toMatchObject({ sessions: 0, costUsd: 5 });
  });

  it("keep a role's place and kind by its first session, a skipped one too, and take its latest labels", () => {
    const roles = (sessions: Session[]) => counts(sessions)[0]?.roles.map((r) => [r.id, r.group, r.labelMany]);
    const first = told("z", { role: "x", many: "Xs", group: "tools", status: "done-skip", at: OLD, started: OLD });
    const second = told("a", { role: "y", many: "Ys", started: "2026-11-02T10:00:00.000Z" });
    const third = told("b", { role: "x", many: "New Xs", started: "2026-11-03T10:00:00.000Z" });
    expect(roles([third, second, first])).toEqual([["x", true, "New Xs"], ["y", false, "Ys"]]);
    // On a task it is the task's, in a group too: as its mark in Sessions.
    expect(roles([told("t", { role: "x", group: "tools", task: "T-1" })])).toEqual([["x", false, "xs"]]);
  });

  it("are per provider, by app id; one with skipped sessions alone has zeros", () => {
    const got = counts([told("a", { app: "z-app", cost: 1 }), told("b", { app: "a-app", cost: 2, status: "done-skip" })]);
    expect(got.map((p) => [p.app, p.lastActiveAt, p.agents, p.week])).toEqual([
      ["a-app", null, [], { sessions: 0, costUsd: null, days: 0 }],
      ["z-app", "2026-11-24T10:00:00.000Z", ["claude"], { sessions: 1, costUsd: 1, days: 1 }],
    ]);
  });
});
