// What a session's provider said of it — the app that runs it (`Session.reported`, ARCHITECTURE §2.10) —
// as the Sessions tab shows it, as pure functions: the mark after the agent's name, who started the
// session, and the sessions it started. Roles are the provider's own: nothing here knows one.

import { startedByChain, worksForGroup, type ReportedAgent, type SessionReport } from "../../shared/providers.ts";
import type { Session } from "../../shared/sessions.ts";
import { byActivity } from "./table-model.ts";

/** What the ids in a report are called. */
export interface ReportedNames {
  /** The providers' agents by app id. */
  agents: ReadonlyMap<string, ReportedAgent>;
  /** Pomade's group names by group id. */
  groups: ReadonlyMap<string, string>;
}

export const NO_NAMES: ReportedNames = { agents: new Map(), groups: new Map() };

/** A provider as the user knows it: its agent's name, or its app id while it has reported none. */
export function providerName(app: string, agents: ReportedNames["agents"]): string {
  return agents.get(app)?.agent.name ?? app;
}

/** The mark's short text: the task's label, or the role's for a session on no task. */
export function markText(report: SessionReport): string {
  return report.task?.label ?? report.role.label;
}

/** The mark in full: the role, then the task or the group — "Crewmate · QUIZ-3"; the role alone for neither. */
export function markInFull(report: SessionReport, groups: ReportedNames["groups"]): string {
  const about = report.task?.label ?? (report.group === null ? null : (groups.get(report.group) ?? report.group));
  return about === null ? report.role.label : `${report.role.label} · ${about}`;
}

/** Whether the session was reported for a group (`worksForGroup`). */
export const ofGroup = ({ reported }: Session): boolean => reported !== null && worksForGroup(reported);

/** Whether Move to project is offered: a group's session belongs to no one project. */
export const canMove = (session: Session): boolean => !ofGroup(session);

// ── The chain ───────────────────────────────────────────────────────────────

/** Whether the Sessions tab can show the session: a hidden one shows only on request. */
const canShow = (session: Session): boolean => session.hidden === null;

/** Who started a session, as its panel says it: `session` to link to, `unknown` for one the app cannot
 *  show, `null` when the report names none (or the session itself). */
export function starterOf(session: Session, byId: ReadonlyMap<string, Session>): { session: Session } | "unknown" | null {
  const startedBy = session.reported?.startedBy ?? null;
  if (startedBy === null || startedBy === session.id) return null;
  const starter = startedByChain(session, (id) => byId.get(id))[0];
  return starter !== undefined && canShow(starter) ? { session: starter } : "unknown";
}

/** A session another one led to: `depth` 0 for one it started itself, 1 for one that one started, … */
export interface StartedSession {
  session: Session;
  depth: number;
}

/** Who a session is of: its provider's member, the same over that one's sessions; else the session alone. */
const memberKey = ({ id, reported }: Session): string => JSON.stringify(reported === null ? [id] : [reported.app, reported.member]);

const atWorkFirst = (a: Session, b: Session): number => Number(a.live === "closed") - Number(b.live === "closed") || byActivity(a, b);

/** Every session `session` started and those they started, each under the one that started it: at work
 *  first, then the latest. A session's id changes after `/clear` while its member goes on, so what an
 *  earlier or later session of the same member started counts too. A session is listed once, whatever
 *  loop the reports make. */
export function startedSessions(session: Session, all: Iterable<Session>): StartedSession[] {
  const idsOf = new Map<string, string[]>();
  const startedBy = new Map<string, Session[]>();
  const add = <T,>(map: Map<string, T[]>, key: string, value: T): void => {
    const held = map.get(key);
    if (held === undefined) map.set(key, [value]);
    else held.push(value);
  };
  for (const one of all) {
    add(idsOf, memberKey(one), one.id);
    if (one.reported?.startedBy != null) add(startedBy, one.reported.startedBy, one);
  }

  const seen = new Set([session.id]);
  const started: StartedSession[] = [];
  const visit = (starter: Session, depth: number): void => {
    const member = memberKey(starter);
    const mine = (idsOf.get(member) ?? [starter.id]).flatMap((id) => startedBy.get(id) ?? []).filter((one) => memberKey(one) !== member);
    for (const one of mine.sort(atWorkFirst)) {
      if (seen.has(one.id)) continue;
      seen.add(one.id);
      if (canShow(one)) started.push({ session: one, depth });
      visit(one, depth + 1);
    }
  };
  visit(session, 0);
  return started;
}

/** How many started sessions the panel shows until "Show all". */
export const STARTED_SHOWN = 5;

/** The started sessions the panel shows; one more than `STARTED_SHOWN` shows whole, as the line that
 *  would hide it takes its room. */
export function shownStarted(started: readonly StartedSession[], all: boolean): readonly StartedSession[] {
  return all || started.length <= STARTED_SHOWN + 1 ? started : started.slice(0, STARTED_SHOWN);
}
