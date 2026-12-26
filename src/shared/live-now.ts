// The Live now panel's data (ARCHITECTURE §2.8, docs/contracts/session-reads.md "Live now") as the UI and the backend
// both know it: what runs now — one row per live agent tab, with what the panel shows of its
// session, one per Runner agent run while it runs, and one per session whose agent crashed; the method that answers it and the event
// that says it changed. Of the sessions an agent provider reported, one that works for a group has a
// row of its own kind — in an agent tab or run by the provider itself — and one on a task or in a
// project has none: its provider tells the user of it.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import { SESSION_LIVE_STATES, checkAppPage, type SessionLiveState } from "pomade-kit/protocol";

import type { SessionReport } from "./providers.ts";

/** Answers `LiveNowAnswer`: every row, whole. */
export const LIVE_NOW_LIST_METHOD = "liveNow.list";

/** Published by the backend, unqualified, whenever `liveNow.list` would answer differently; payload `LiveNowChanged`. */
export const LIVE_NOW_CHANGED_EVENT = "liveNow.changed";

/** The strip icon whose panel is Live now, and whose badge counts the Needs you rows, or else the Waiting ones. */
export const LIVE_NOW_ICON = "agents";

/** A live row's state: what runs never shows Closed; `waiting`: at rest, its last turn's end not seen by
 *  the user yet. */
export type LiveRowState = Exclude<SessionLiveState, "closed"> | "waiting";

/** An agent tab that runs an agent now — bound to a session or not prompted yet. */
export type LiveTabRow = {
  kind: "tab";
  /** The agent tab: what a click focuses. */
  tabId: string;
  /** The tab's project; `"__workspace__"` for the Workspace. */
  project: string;
  /** The session bound to it; `null` before its first prompt. */
  sessionId: string | null;
  /** Roster id. */
  agent: string;
  /** The agent's name in the roster; its id when the roster has none. */
  agentName: string;
  state: LiveRowState;
  /** When the backend saw it enter `state` (ISO 8601). */
  since: string;
  /** The session's name; `null`: unnamed, or no session. */
  name: string | null;
  /** The session's first message, one line; `null` while there is none. */
  firstMessage: string | null;
};

/** An agent run while it runs, of Runner's or of the app's own (`analysis.leads`) — an unattended run: Needs you while it waits for the user, else Working. */
export type LiveRunRow = {
  kind: "run";
  /** The job's id. */
  job: string;
  /** The run's id, within its job. */
  run: string;
  /** The job's name: the row's title. */
  name: string;
  /** The job's project; `"__workspace__"` for a workspace job. */
  project: string;
  /** The session it runs; `null` while not known. */
  sessionId: string | null;
  /** Roster id. */
  agent: string;
  /** The agent's name in the roster; its id when the roster has none. */
  agentName: string;
  state: "working" | "needs-you";
  /** When it entered `state` (ISO 8601): a wait since Runner says it began, else when the backend heard of it. */
  since: string;
  /** Its session in the keeper of `app`: what a click opens as an attached terminal; `null` when
   *  Runner's run started did not name it. */
  terminal: string | null;
  /** The app whose run it is, by its id; absent: Runner. */
  app?: string;
};

/** A session whose agent crashed in its tab: nothing runs, and it Needs you until it is resumed or its
 *  crash is dismissed. */
export type LiveCrashedRow = {
  kind: "crashed";
  /** What a click resumes. */
  sessionId: string;
  /** The first project it shows in, where a click resumes it; `"__workspace__"` for the Workspace. */
  project: string;
  /** Roster id. */
  agent: string;
  /** The agent's name in the roster; its id when the roster has none. */
  agentName: string;
  state: "needs-you";
  /** When it crashed (ISO 8601). */
  since: string;
  /** The session's name; `null`: unnamed. */
  name: string | null;
  /** The session's first message, one line; `null` while there is none. */
  firstMessage: string | null;
};

/** A role of the sessions a group's session started, and how many of them are Working now. */
export type StartedRole = {
  /** The provider's app id. */
  app: string;
  role: SessionReport["role"];
  working: number;
};

/** A session an agent provider reported for a group (`worksForGroup`), live in an agent tab or run by its
 *  provider itself. */
export type LiveGroupRow = {
  kind: "group";
  /** Its agent tab; `null` when its provider runs it, in no tab. */
  tabId: string | null;
  /** The tab is in a project's tab strip, so `agentTabs.focus` can bring it to the front; `false` for a
   *  group's own session, whose tab is in none, and without a tab. */
  focusable: boolean;
  /** The tab's project; `"__workspace__"` for a group's own session and one its provider runs. */
  project: string;
  sessionId: string;
  /** The agent that runs it: a roster id, or its provider's agent. */
  agent: string;
  /** The agent's name in the roster; its id when the roster has none. */
  agentName: string;
  state: LiveRowState;
  /** When the backend saw it enter `state` (ISO 8601). */
  since: string;
  /** The provider's app id. */
  app: string;
  /** The provider's own: its label for several is the title of the row's section. */
  role: SessionReport["role"];
  /** The Pomade group's id. */
  group: string;
  /** The page of the provider's app that shows it: what a click opens; `null`: none reported. */
  page: SessionReport["page"];
  /** The roles of every session it started, at any depth, by label; the ones that do not run count 0. */
  started: StartedRole[];
};

/** One row of the panel. */
export type LiveRow = LiveTabRow | LiveRunRow | LiveGroupRow | LiveCrashedRow;

/** A row's identity among the rows: its tab, its job and run, or the session its provider runs or whose agent crashed. */
export function liveRowKey(row: LiveRow): string {
  if (row.kind === "run") return `run:${row.job}\0${row.run}`;
  if (row.kind === "crashed") return `crashed:${row.sessionId}`;
  return row.tabId === null ? `session:${row.sessionId}` : `tab:${row.tabId}`;
}

export type LiveNowAnswer = {
  /** Names one backend run; revisions count within it. */
  epoch: string;
  revision: number;
  rows: LiveRow[];
  /** How many of the rows are Needs you, and how many Waiting: what the icon's badge counts. */
  needsYou: number;
  waiting: number;
};

/** `liveNow.changed` payload: a caller behind this revision asks `liveNow.list` again. */
export type LiveNowChanged = {
  epoch: string;
  revision: number;
};

/** How many of `rows` are Needs you, and how many Waiting. */
export function countRows(rows: readonly LiveRow[]): Pick<LiveNowAnswer, "needsYou" | "waiting"> {
  const count = (state: LiveRowState): number => rows.filter((row) => row.state === state).length;
  return { needsYou: count("needs-you"), waiting: count("waiting") };
}

// ── Checks for values that crossed the broker ──────────────────────────────

type Shape = Record<string, unknown>;

const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const isStringOrNull = (v: unknown): v is string | null => v === null || typeof v === "string";
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

const isLiveState = (v: unknown): v is LiveRowState => v === "waiting" || (v !== "closed" && (SESSION_LIVE_STATES as readonly unknown[]).includes(v));
const isRole = (v: unknown): boolean => isObject(v) && isText(v.id) && isText(v.label) && isText(v.labelMany);
const isStartedRole = (v: unknown): boolean => isObject(v) && isText(v.app) && isRole(v.role) && isCount(v.working);

function isLiveRow(value: unknown): value is LiveRow {
  if (!isObject(value)) return false;
  const v = value;
  const common = isText(v.project) && isStringOrNull(v.sessionId) && isText(v.agent) && isText(v.agentName) && isText(v.since);
  if (v.kind === "run") return common && isText(v.job) && isText(v.run) && isText(v.name) && (v.state === "working" || v.state === "needs-you") && isStringOrNull(v.terminal) && (v.app === undefined || isText(v.app));
  if (!common || !isLiveState(v.state)) return false;
  if (v.kind === "crashed") return v.state === "needs-you" && isText(v.sessionId) && isStringOrNull(v.name) && isStringOrNull(v.firstMessage);
  if (v.kind === "group") {
    return (
      (isText(v.tabId) || (v.tabId === null && v.focusable === false)) &&
      typeof v.focusable === "boolean" &&
      isText(v.sessionId) &&
      isText(v.app) &&
      isRole(v.role) &&
      isText(v.group) &&
      (v.page === null || checkAppPage(v.page).ok) &&
      Array.isArray(v.started) &&
      v.started.every(isStartedRole)
    );
  }
  return v.kind === "tab" && isText(v.tabId) && isStringOrNull(v.name) && isStringOrNull(v.firstMessage);
}

/** True for a well-formed `liveNow.list` answer. */
export function isLiveNowAnswer(value: unknown): value is LiveNowAnswer {
  return isObject(value) && typeof value.epoch === "string" && isCount(value.revision) && Array.isArray(value.rows) && value.rows.every(isLiveRow) && isCount(value.needsYou) && isCount(value.waiting);
}

/** True for a well-formed `liveNow.changed` payload. */
export function isLiveNowChanged(value: unknown): value is LiveNowChanged {
  return isObject(value) && typeof value.epoch === "string" && isCount(value.revision);
}
