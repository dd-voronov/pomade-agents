// Work sessions (ARCHITECTURE §2.9, docs/contracts/session-reads.md "Agent counts"): the one rule that decides which
// sessions count, and the read the Roster's frames show from it — per agent, its last activity,
// its work sessions and the ~$ spent within a week the caller names, and per project its work sessions within
// a window the caller names and its last session's time; and per agent provider the part of those
// same sessions it reported, split by its own roles.
//
// Every count and sum the app shows is over work sessions, through `isWorkSession`: the backend
// sets `Session.work` from it, and the UI, the command and other apps read that field. A window
// ("this week", "the last 90 days") is the caller's, never part of the rule.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import { worksForGroup } from "./providers.ts";
import type { Session, SessionsSince } from "./sessions.ts";

/** The per-agent counts over work sessions; answers `AgentCountsAnswer`. */
export const SESSIONS_AGENT_COUNTS_METHOD = "sessions.agentCounts";

/** What the rule reads of a session. */
export type WorkSessionFacts = Pick<Session, "summary" | "record">;

/** True for a work session: every session is one unless its status is Done–skip/Failed. A
 *  session without a record yet counts. */
export function isWorkSession(session: WorkSessionFacts): boolean {
  return session.record?.status !== "done-skip";
}

export type AgentCountsParams = {
  /** The week's start, ISO 8601: `week` counts the work sessions active, and the ~$ spent, from then on. */
  weekFrom: string;
  /** The per-project window's start, ISO 8601: `ProjectCounts.sessions` counts the work sessions active from then on. */
  projectsFrom: string;
  /** The IANA time zone whose calendar `ProviderCounts.week.days` counts in: the user's. Without it `providers` is empty. */
  timeZone?: string;
};

/** The work sessions active within the week, and the ~$ spent within it. */
export type WeekCounts = { sessions: number; costUsd: number | null };

/** One project an agent has work sessions in. */
export type ProjectCounts = {
  /** The stable project id; `"__workspace__"` for the Workspace bucket. */
  project: string;
  /** The agent's work sessions in the project active within the window (`projectsFrom` on). */
  sessions: number;
  /** The last activity of the agent's latest work session in the project, ever (ISO 8601); `null` when none records a time. */
  lastAt: string | null;
};

/** One agent's counts. */
export type AgentCounts = {
  /** Roster id. */
  agent: string;
  /** The last activity of its latest work session (ISO 8601); `null` when none records a time. */
  lastActiveAt: string | null;
  /** Its work sessions active within the week (`weekFrom` on), and the ~$ its work sessions and their
   *  sub-agents spent within it: the sum over the turns that have an estimate — `null` when none of them has
   *  one. A session whose sub-agents worked on into the week while it was idle adds to the ~$ alone. */
  week: WeekCounts;
  /** Every project it has a work session in, ever — most sessions within the window first, then
   *  the latest last session. A session showing in several projects (a shared folder) counts in each. */
  projects: ProjectCounts[];
};

/** One role of a provider's sessions. */
export type RoleCounts = {
  /** The provider's own id and labels, as last reported (`SessionRole`). */
  id: string;
  label: string;
  labelMany: string;
  /** Its first session was reported for a group, not for a task or a project (`worksForGroup`). */
  group: boolean;
  week: WeekCounts;
};

/** The counts of one agent provider's sessions (`Session.startedByApp`). They are also in the counts of the
 *  agents that ran them: never add the two. */
export type ProviderCounts = {
  /** The provider's app id. */
  app: string;
  /** The last activity of its latest work session (ISO 8601); `null` when none records a time. */
  lastActiveAt: string | null;
  /** The agents that ran its work sessions, ever, by roster id: most sessions first, then by id. */
  agents: string[];
  /** As `AgentCounts.week`; `days`: the calendar days of `timeZone` in the week on which its work
   *  sessions or their sub-agents spent anything, a model without a price included. */
  week: WeekCounts & { days: number };
  /** Every role of a session of any status, ever, in the order of each role's first session, so a
   *  role keeps its place whatever the week holds. Their weeks add up to `week`, but for the sessions of
   *  the provider's own folder that it has not reported: those have no role. */
  roles: RoleCounts[];
};

export type AgentCountsAnswer = {
  /** The sessions' `epoch` and `revision` the counts are of: a `sessions.changed` notice past them
   *  means the counts may have changed — ask again. */
  epoch: string;
  revision: number;
  /** True while the first walk of the stores is still running: the counts are partial. */
  indexing: boolean;
  /** Every agent with a work session, by roster id. An agent missing here has none: zero, no time. */
  agents: AgentCounts[];
  /** Every provider with a session the app lists, present or not, by app id. */
  providers: ProviderCounts[];
  /** Every agent with at least one session of any status, Skip/Failed included, by roster id: one
   *  missing here has never run a session (Needs login, ARCHITECTURE §3.6). */
  withSessions: string[];
};

/** When a session was last active, in ms: its last record, else its start; `null` with neither. */
function activeAt(session: Session): number | null {
  const at = session.summary.lastActiveAt ?? session.summary.startedAt;
  if (at === null) return null;
  const time = Date.parse(at);
  return Number.isNaN(time) ? null : time;
}

type Tally = { sessions: number; lastAt: number | null };

const later = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.max(a, b));
const iso = (time: number | null): string | null => (time === null ? null : new Date(time).toISOString());

/** The ~$ a session and its sub-agents spent from a time (ms) on; `null` when no estimate is known. */
export type CostSince = (session: Session, from: number) => number | null;

/** The calendar days (`YYYY-MM-DD`) a session and its sub-agents spent anything on, from a time (ms) on. */
export type DaysSince = (session: Session, from: number) => Iterable<string>;

const emptyWeek = (): WeekCounts => ({ sessions: 0, costUsd: null });

/** Count one work session in a week: itself when it was active, and what was spent in it. */
function addToWeek(week: WeekCounts, active: boolean, cost: number | null): void {
  if (active) week.sessions += 1;
  if (cost !== null && (active || cost > 0)) week.costUsd = (week.costUsd ?? 0) + cost;
}

/** The counts of `AgentCountsAnswer.agents` over `sessions`, within the windows `params` names. */
export function agentCounts(sessions: Iterable<Session>, params: AgentCountsParams, costSince: CostSince): AgentCounts[] {
  const weekFrom = Date.parse(params.weekFrom);
  const projectsFrom = Date.parse(params.projectsFrom);
  type Agent = { lastAt: number | null; week: WeekCounts; projects: Map<string, Tally> };
  const agents = new Map<string, Agent>();
  for (const session of sessions) {
    if (!session.work) continue;
    const at = activeAt(session);
    const id = session.summary.agent;
    let agent = agents.get(id);
    if (agent === undefined) {
      agent = { lastAt: null, week: emptyWeek(), projects: new Map() };
      agents.set(id, agent);
    }
    agent.lastAt = later(agent.lastAt, at);
    addToWeek(agent.week, at !== null && at >= weekFrom, costSince(session, weekFrom));
    const projects = session.attribution.projects.length === 0 ? [WORKSPACE_PROJECT_ID] : session.attribution.projects;
    for (const project of projects) {
      const tally = agent.projects.get(project) ?? { sessions: 0, lastAt: null };
      if (at !== null && at >= projectsFrom) tally.sessions += 1;
      tally.lastAt = later(tally.lastAt, at);
      agent.projects.set(project, tally);
    }
  }
  return [...agents].map(([agent, { lastAt, week, projects }]) => ({
    agent,
    lastActiveAt: iso(lastAt),
    week,
    projects: [...projects]
      .sort(([, a], [, b]) => b.sessions - a.sessions || (b.lastAt ?? -Infinity) - (a.lastAt ?? -Infinity))
      .map(([project, { sessions: count, lastAt: last }]) => ({ project, sessions: count, lastAt: iso(last) })),
  }));
}

/** When a session began, in ms; one that records no time comes after all others. */
function beganAt(session: Session): number {
  const time = Date.parse(session.summary.startedAt ?? session.summary.lastActiveAt ?? "");
  return Number.isNaN(time) ? Infinity : time;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The counts of `AgentCountsAnswer.providers` over `sessions`, within the week from `weekFrom` on. */
export function providerCounts(sessions: Iterable<Session>, weekFrom: string, costSince: CostSince, daysSince: DaysSince): ProviderCounts[] {
  const from = Date.parse(weekFrom);
  const byApp = new Map<string, Session[]>();
  for (const session of sessions) {
    if (session.startedByApp === null) continue;
    const mine = byApp.get(session.startedByApp);
    if (mine === undefined) byApp.set(session.startedByApp, [session]);
    else mine.push(session);
  }
  return [...byApp]
    .sort(([a], [b]) => byText(a, b))
    .map(([app, mine]) => {
      const week = emptyWeek();
      const days = new Set<string>();
      const ran = new Map<string, number>();
      const roles = new Map<string, RoleCounts>();
      let lastAt: number | null = null;
      // Oldest first: a role's first session places it, its last one gives the labels.
      const ordered = mine.map((session) => ({ session, began: beganAt(session) })).sort((a, b) => (a.began === b.began ? byText(a.session.id, b.session.id) : a.began - b.began));
      for (const { session } of ordered) {
        const { reported } = session;
        let role: RoleCounts | null = null;
        if (reported !== null) {
          const { role: named } = reported;
          role = roles.get(named.id) ?? { ...named, group: worksForGroup(reported), week: emptyWeek() };
          roles.set(named.id, { ...role, label: named.label, labelMany: named.labelMany });
        }
        if (!session.work) continue;
        const at = activeAt(session);
        const active = at !== null && at >= from;
        const cost = costSince(session, from);
        lastAt = later(lastAt, at);
        ran.set(session.summary.agent, (ran.get(session.summary.agent) ?? 0) + 1);
        addToWeek(week, active, cost);
        if (role !== null) addToWeek(role.week, active, cost);
        for (const day of daysSince(session, from)) days.add(day);
      }
      return {
        app,
        lastActiveAt: iso(lastAt),
        agents: [...ran].sort(([a, n], [b, m]) => m - n || byText(a, b)).map(([agent]) => agent),
        week: { ...week, days: days.size },
        roles: [...roles.values()],
      };
    });
}

/** The roster ids with at least one session, of any status, in id order. */
export function agentsWithSessions(sessions: Iterable<Session>): string[] {
  const ids = new Set<string>();
  for (const session of sessions) ids.add(session.summary.agent);
  return [...ids].sort();
}

// ── Checks for values that crossed the broker ───────────────────────────────

type Shape = Record<string, unknown>;

const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isTimeOrNull = (v: unknown): boolean => v === null || (typeof v === "string" && !Number.isNaN(Date.parse(v)));

function isProjectCounts(v: unknown): v is ProjectCounts {
  return isObject(v) && typeof v.project === "string" && v.project !== "" && isCount(v.sessions) && isTimeOrNull(v.lastAt);
}

function isWeek(v: unknown): v is WeekCounts {
  return isObject(v) && isCount(v.sessions) && (v.costUsd === null || (typeof v.costUsd === "number" && Number.isFinite(v.costUsd) && v.costUsd >= 0));
}

function isAgentCounts(v: unknown): v is AgentCounts {
  return (
    isObject(v) &&
    typeof v.agent === "string" &&
    v.agent !== "" &&
    isTimeOrNull(v.lastActiveAt) &&
    isWeek(v.week) &&
    Array.isArray(v.projects) &&
    v.projects.every(isProjectCounts)
  );
}

const isName = (v: unknown): v is string => typeof v === "string" && v !== "";

function isRoleCounts(v: unknown): v is RoleCounts {
  return isObject(v) && isName(v.id) && isName(v.label) && isName(v.labelMany) && typeof v.group === "boolean" && isWeek(v.week);
}

function isProviderCounts(v: unknown): v is ProviderCounts {
  return (
    isObject(v) &&
    isName(v.app) &&
    isTimeOrNull(v.lastActiveAt) &&
    Array.isArray(v.agents) &&
    v.agents.every(isName) &&
    isWeek(v.week) &&
    isCount((v.week as Shape).days) &&
    Array.isArray(v.roles) &&
    v.roles.every(isRoleCounts)
  );
}

/** True for a well-formed `sessions.agentCounts` answer. */
export function isAgentCountsAnswer(value: unknown): value is AgentCountsAnswer {
  return (
    isObject(value) &&
    typeof value.epoch === "string" &&
    isCount(value.revision) &&
    typeof value.indexing === "boolean" &&
    Array.isArray(value.agents) &&
    value.agents.every(isAgentCounts) &&
    Array.isArray(value.providers) &&
    value.providers.every(isProviderCounts) &&
    Array.isArray(value.withSessions) &&
    value.withSessions.every((id) => typeof id === "string" && id !== "")
  );
}

/** The sessions' place an answer is of. */
export function countsSince(answer: AgentCountsAnswer): SessionsSince {
  return { epoch: answer.epoch, revision: answer.revision };
}
