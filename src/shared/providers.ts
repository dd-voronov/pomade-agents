// What agent providers — apps that run agents, as Crew does — tell the Agents app, as the UI and the
// backend both know it (docs/contracts/agent-providers.md "Agent providers"). The two calls a provider makes,
// `provider.reportAgent` and `provider.reportSessions`, their shapes and checks are the kit's; here is
// what the app says of the reports it kept: `Session.reported`, and `provider.agents`.
//
// Reported texts are another app's data: shown as text, the icon only as an image.

import { checkAppPage, checkReportAgentParams, type AppPage, type ProviderAgent, type SessionRole, type SessionTask } from "pomade-kit/protocol";

import type { Session } from "./sessions.ts";

/** Answers `ProviderAgentsAnswer`: the agent each provider reported. */
export const PROVIDER_AGENTS_METHOD = "provider.agents";

/** Published by the backend, unqualified, whenever `provider.agents`' answer changes; payload `ProviderAgentsChanged`. */
export const PROVIDER_CHANGED_EVENT = "provider.changed";

/** Published by the backend, unqualified, each time it has begun to serve its API: a provider reports
 *  its agent and its sessions then. Payload `{}`. */
export const PROVIDER_READY_EVENT = "provider.ready";

/** A kit shape as plain JSON: TypeScript takes no interface for a JSON value. */
type Plain<T> = T extends object ? { [K in keyof T]: Plain<T[K]> } : T;

/** What the provider that runs a session reported of it. */
export type SessionReport = {
  /** The provider's app id. */
  app: string;
  /** The provider's agent (`ProviderAgent.id`); `null` while it has reported none. */
  agent: string | null;
  /** Who is at work: the same over the sessions of one first mate, or of one crewmate on a task. */
  member: string;
  /** The provider's own role, with its label for one and for several. */
  role: Plain<SessionRole>;
  task: Plain<SessionTask> | null;
  /** The Pomade group it was reported for; `null` for a project (`Session.attribution`). */
  group: string | null;
  /** The session that started it, which may be one no provider reported, or one the app does not
   *  know; `null`: unknown, or the user did. */
  startedBy: string | null;
  /** The page of the provider's app that shows it. */
  page: Plain<AppPage> | null;
};

/** A provider's agent, as it last reported it. */
export type ReportedAgent = {
  /** The provider's app id. */
  app: string;
  agent: Plain<ProviderAgent>;
  /** The provider reported it in this launch of Pomade: its app is there. */
  present: boolean;
  /** An agent of the roster has the same id since: the id names that one, not the provider's. */
  idTaken: boolean;
};

export type ProviderAgentsAnswer = {
  /** Names one backend run; revisions count within it. */
  epoch: string;
  revision: number;
  /** By app id. */
  agents: ReportedAgent[];
};

export type ProviderAgentsChanged = {
  epoch: string;
  revision: number;
};

/** The sessions that led to `session`, the one that started it first, up to the first one started by
 *  the user or not known to `get`; a loop in the reports ends it. */
export function startedByChain(session: Session, get: (id: string) => Session | undefined): Session[] {
  const chain: Session[] = [];
  const seen = new Set([session.id]);
  let id = session.reported?.startedBy ?? null;
  while (id !== null && !seen.has(id)) {
    seen.add(id);
    const starter = get(id);
    if (starter === undefined) break;
    chain.push(starter);
    id = starter.reported?.startedBy ?? null;
  }
  return chain;
}

// ── Checks for values that crossed the broker ───────────────────────────────

type Shape = Record<string, unknown>;

const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const isTextOrNull = (v: unknown): boolean => v === null || isText(v);

function isTask(v: unknown): boolean {
  return isObject(v) && isText(v.id) && isText(v.label) && (v.title === undefined || isText(v.title)) && typeof v.closed === "boolean";
}

export function isSessionReport(v: unknown): v is SessionReport {
  return (
    isObject(v) &&
    isText(v.app) &&
    isTextOrNull(v.agent) &&
    isText(v.member) &&
    isObject(v.role) &&
    isText(v.role.id) &&
    isText(v.role.label) &&
    isText(v.role.labelMany) &&
    (v.task === null || isTask(v.task)) &&
    isTextOrNull(v.group) &&
    isTextOrNull(v.startedBy) &&
    (v.page === null || checkAppPage(v.page).ok)
  );
}

export function isProviderAgentsChanged(v: unknown): v is ProviderAgentsChanged {
  return isObject(v) && typeof v.epoch === "string" && Number.isInteger(v.revision);
}

export function isProviderAgentsAnswer(v: unknown): v is ProviderAgentsAnswer {
  return (
    isObject(v) &&
    isProviderAgentsChanged(v) &&
    Array.isArray((v as Shape).agents) &&
    ((v as Shape).agents as unknown[]).every(
      (a) => isObject(a) && isText(a.app) && checkReportAgentParams(a.agent).ok && typeof a.present === "boolean" && typeof a.idTaken === "boolean",
    )
  );
}

/** Whether a reported session works for a group, rather than on a task or in a project. */
export function worksForGroup(report: SessionReport): report is SessionReport & { group: string } {
  return report.group !== null && report.task === null;
}
