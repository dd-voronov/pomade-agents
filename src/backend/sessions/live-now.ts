// The Live now panel's rows and the Agents icon's badge (ARCHITECTURE §2.8; docs/CONTRACTS.md "Live
// now"), from the live state the backend already keeps: one row per live agent tab, with its
// session's name and first message and its agent (the session's, once known) with the roster's name, and one per Runner agent run while
// it runs, with its job and its attached terminal (`runner-runs.ts`). A tab at rest whose last turn the
// user has not looked at is Waiting. A session whose agent crashed (`crashes.ts`) keeps a row, Needs you,
// until it is resumed or dismissed. The backend keeps the badge — the
// number of Needs you rows, or with none of them the Waiting ones — because it runs from Pomade's start, while the panel's frame exists
// only once its icon was shown.
//
// A session an agent provider reported (`reports.ts`), in a tab or run by the provider itself
// (`provider-live.ts`), is a row of its own kind when it works for a group, with the page that shows it and
// how many of the sessions it started are Working; on a task or in a project it is no row, and so not in
// the badge either: its provider tells the user of it. The report is read where it is kept, as a session
// has one before its transcript. One its provider runs while a tab holds it too is the tab's row.
//
// Rows are built again whenever the live entries, the crashes, the sessions, the reports or the roster change; a
// different answer is a new revision, which `onChange` hears and `liveNow.changed` tells the frames.

import { randomUUID } from "node:crypto";

import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import type { LiveNowAnswer, LiveNowChanged, LiveRow, LiveRowState, StartedRole } from "../../shared/live-now.ts";
import { countRows, liveRowKey } from "../../shared/live-now.ts";
import { worksForGroup, type SessionReport } from "../../shared/providers.ts";
import type { Session } from "../../shared/sessions.ts";
import type { Roster } from "../roster/roster.ts";
import type { Crashes } from "./crashes.ts";
import type { LiveEntry, LiveState } from "./live-state.ts";
import type { Reports } from "./reports.ts";
import { runOfKey } from "./runner-runs.ts";
import type { SessionData } from "./session-data.ts";

export interface LiveNowOptions {
  live: Pick<LiveState, "entries" | "ofSession" | "onEntries">;
  crashes: Pick<Crashes, "sessionIds" | "onChange">;
  sessions: Pick<SessionData, "get" | "onChange">;
  roster: Pick<Roster, "answer" | "onChange">;
  /** What agent providers reported of their sessions. */
  reports: Pick<Reports, "ofSession" | "describe" | "sessionIds" | "onSession">;
}

export interface LiveNow {
  answer(): LiveNowAnswer;
  /** Called with the new revision whenever the answer changes; returns an unsubscribe function. */
  onChange(listener: (changed: LiveNowChanged) => void): () => void;
  stop(): void;
}

/** A first message as one line. */
const oneLine = (text: string): string | null => text.replace(/\s+/g, " ").trim() || null;

const stateOf = ({ state, waiting }: LiveEntry): LiveRowState => (waiting ? "waiting" : state);

/** What a row shows of a session: its name and its first message. */
const textsOf = (session: Session | undefined): { name: string | null; firstMessage: string | null } => {
  const first = session?.summary.firstMessage?.text;
  return { name: session?.record?.name ?? null, firstMessage: first === undefined ? null : oneLine(first) };
};

/** Who is at work in a reported session: the same over that one's sessions. */
const memberKey = ({ app, member }: Pick<SessionReport, "app" | "member">): string => JSON.stringify([app, member]);

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function startLiveNow({ live, crashes, sessions, roster, reports }: LiveNowOptions): LiveNow {
  const epoch = randomUUID();
  let revision = 0;
  let rows: LiveRow[] = [];
  let held = "[]";
  const listeners = new Set<(changed: LiveNowChanged) => void>();

  /** The members whose sessions led to session `id`, itself left out: up its chain of `startedBy`, to
   *  the first session without a report; a loop in the reports ends it. */
  const startersOf = (id: string): Set<string> => {
    const starters = new Set<string>();
    const seen = new Set<string>();
    const self = reports.ofSession(id);
    for (let at = self; at !== null && !seen.has(at.id); at = at.startedBy === undefined ? null : reports.ofSession(at.startedBy)) {
      seen.add(at.id);
      starters.add(memberKey(at));
    }
    if (self !== null) starters.delete(memberKey(self));
    return starters;
  };

  /** What each of `members` started, by role. A session counts for a member whichever of the member's
   *  sessions started it: an id changes after `/clear`, the member stays. */
  const startedBy = (members: ReadonlySet<string>): Map<string, StartedRole[]> => {
    const started = new Map([...members].map((member) => [member, new Map<string, StartedRole>()]));
    if (members.size > 0) {
      for (const id of reports.sessionIds()) {
        const report = reports.ofSession(id);
        if (report === null) continue;
        const working = live.ofSession(id).live === "working" ? 1 : 0;
        const key = JSON.stringify([report.app, report.role.id]);
        for (const starter of startersOf(id)) {
          const roles = started.get(starter);
          const known = roles?.get(key);
          if (known === undefined) roles?.set(key, { app: report.app, role: { ...report.role }, working });
          else known.working += working;
        }
      }
    }
    return new Map([...started].map(([member, roles]) => [member, [...roles].sort(([ka, a], [kb, b]) => byText(a.role.label, b.role.label) || byText(ka, kb)).map(([, role]) => role)]));
  };

  /** An entry's row; `null` for a session reported on a task or in a project, and for one its provider
   *  runs whose report is not kept yet. */
  const rowOf = (entry: LiveEntry, report: SessionReport | null, names: ReadonlyMap<string, string>, started: ReadonlyMap<string, StartedRole[]>): LiveRow | null => {
    const session = entry.sessionId === null ? undefined : sessions.get(entry.sessionId);
    // A known session's agent is the one its store belongs to; the tab, run or provider names its own until then.
    const agent = session?.summary.agent ?? entry.agent;
    const agentName = names.get(agent) ?? agent;
    if (entry.source === "run") {
      return {
        kind: "run",
        ...runOfKey(entry.key),
        name: entry.job ?? "",
        project: entry.projectId,
        sessionId: entry.sessionId,
        agent,
        agentName,
        state: entry.state === "needs-you" ? "needs-you" : "working",
        since: entry.since,
        terminal: entry.terminal,
      };
    }
    if (report !== null && entry.sessionId !== null) {
      if (!worksForGroup(report)) return null;
      return {
        kind: "group",
        tabId: entry.source === "tab" ? entry.key : null,
        focusable: entry.source === "tab" && entry.groupId === undefined,
        project: entry.projectId,
        sessionId: entry.sessionId,
        agent,
        agentName,
        state: stateOf(entry),
        since: entry.since,
        app: report.app,
        role: report.role,
        group: report.group,
        page: report.page,
        started: started.get(memberKey(report)) ?? [],
      };
    }
    if (entry.source === "provider") return null;
    return {
      kind: "tab",
      tabId: entry.key,
      project: entry.projectId,
      sessionId: entry.sessionId,
      agent,
      agentName,
      state: stateOf(entry),
      since: entry.since,
      ...textsOf(session),
    };
  };

  /** The row of a session whose agent crashed; `null` for one with no messages, which nothing can resume,
   *  and one whose crash its session does not carry: it runs again, or its provider tells of it. */
  const crashedRow = (id: string, names: ReadonlyMap<string, string>): LiveRow | null => {
    const session = sessions.get(id);
    if (session === undefined || session.crashedAt === null || session.hidden !== null) return null;
    const { agent } = session.summary;
    return {
      kind: "crashed",
      sessionId: id,
      project: session.attribution.projects[0] ?? WORKSPACE_PROJECT_ID,
      agent,
      agentName: names.get(agent) ?? agent,
      state: "needs-you",
      since: session.crashedAt,
      ...textsOf(session),
    };
  };

  const build = (): void => {
    const names = new Map(roster.answer().agents.map((agent) => [agent.id, agent.name]));
    const running = live.entries();
    const inTabs = new Set(running.flatMap((entry) => (entry.source === "tab" ? [entry.sessionId] : [])));
    const shown = running.filter((entry) => entry.source !== "provider" || !inTabs.has(entry.sessionId));
    const entries = shown.map((entry) => {
      const report = entry.source === "run" || entry.sessionId === null ? null : reports.ofSession(entry.sessionId);
      return { entry, report: report === null ? null : reports.describe(report) };
    });
    const started = startedBy(new Set(entries.flatMap(({ report }) => (report !== null && worksForGroup(report) ? [memberKey(report)] : []))));
    const next = [...entries.map(({ entry, report }) => rowOf(entry, report, names, started)), ...crashes.sessionIds().map((id) => crashedRow(id, names))]
      .filter((row) => row !== null)
      .map((row) => [liveRowKey(row), row] as const)
      .sort(([a], [b]) => byText(a, b))
      .map(([, row]) => row);
    const json = JSON.stringify(next);
    if (json === held) return;
    held = json;
    rows = next;
    revision += 1;
    for (const listener of listeners) listener({ epoch, revision });
  };

  /** One report call tells of its sessions one by one, a provider's agent of all of them at once: those
   *  told of in one go build the rows once. */
  let due = false;
  let stopped = false;
  const buildSoon = (): void => {
    if (due) return;
    due = true;
    queueMicrotask(() => {
      due = false;
      if (!stopped) build();
    });
  };

  const unsubscribe = [live.onEntries(build), crashes.onChange(build), sessions.onChange(() => build()), roster.onChange(() => build()), reports.onSession(buildSoon)];
  build();

  return {
    answer: () => ({ epoch, revision, rows, ...countRows(rows) }),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      stopped = true;
      for (const off of unsubscribe) off();
      listeners.clear();
    },
  };
}

/** The Agents icon's badge: red (`urgent`) counts Needs you; only when nothing needs the user, amber and
 *  hollow (`waiting`) counts Waiting. A count of 0 is no badge. */
export type Badge = { count: number; urgent?: true; waiting?: true };

export function badgeOf({ needsYou, waiting }: Pick<LiveNowAnswer, "needsYou" | "waiting">): Badge {
  if (needsYou > 0) return { count: needsYou, urgent: true };
  return waiting > 0 ? { count: waiting, waiting: true } : { count: 0 };
}

/** Sets the Agents icon's badge through the connection that is up. */
export type SetBadge = (badge: Badge) => Promise<void>;

export interface LiveBadge {
  /** A new connection: Pomade shows no badge of the app's now (a restarted Pomade, a restarted app). */
  connected(set: SetBadge): void;
  disconnected(): void;
  /** Pomade finished starting (`pomade.ready`): set the badge again — a window that came up after
   *  the backend's first badge has not seen it. */
  ready(): void;
  stop(): void;
}

const sameBadge = (a: Badge, b: Badge): boolean => a.count === b.count && a.urgent === b.urgent && a.waiting === b.waiting;

/** The badge kept at `badgeOf` the rows while a connection is up: set when it changes, cleared at 0. */
export function keepBadge(liveNow: Pick<LiveNow, "answer" | "onChange">, log: (line: string) => void): LiveBadge {
  let set: SetBadge | null = null;
  /** What Pomade shows now. */
  let shown: Badge = { count: 0 };

  const send = (badge: Badge): void => {
    if (set === null) return;
    shown = badge;
    set(badge).catch((err: unknown) => log(`could not set the badge: ${err instanceof Error ? err.message : String(err)}`));
  };
  const follow = (): void => {
    const badge = badgeOf(liveNow.answer());
    if (!sameBadge(badge, shown)) send(badge);
  };
  const unsubscribe = liveNow.onChange(follow);

  return {
    connected(next) {
      set = next;
      shown = { count: 0 };
      follow();
    },
    disconnected() {
      set = null;
    },
    ready() {
      const badge = badgeOf(liveNow.answer());
      if (badge.count > 0) send(badge);
    },
    stop() {
      unsubscribe();
      set = null;
    },
  };
}
