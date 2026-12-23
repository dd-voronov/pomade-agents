// What the Live now panel shows of the backend's rows (ARCHITECTURE §2.8): on top, one section per role
// of the sessions that agent providers reported for a group, titled with the role's own label; then one
// group per project — the active project first with a "current" tag, then the projects in Projects
// panel order, the Workspace last — and in each, Needs you → Working → Idle, then the most recent. Unattended runs
// are rows like the tabs (always Working) and count in "N running"; they never need you.

import { WORKSPACE_PROJECT_ID, type ProjectRef } from "pomade-kit/protocol";

import type { LiveGroupRow, LiveRow, LiveRowState, LiveRunRow, LiveTabRow } from "../../shared/live-now.ts";
import { liveRowKey, needsYouCount } from "../../shared/live-now.ts";
import { LIVE_LABELS } from "../core/live.ts";
import { namesText } from "../roster/list/provider-model.ts";
import { sinceStamp } from "./table-model.ts";

/** A row that stands under its project. */
export type LiveProjectRow = LiveTabRow | LiveRunRow;

export interface LiveGroup {
  project: string;
  name: string;
  /** The active project's group. */
  current: boolean;
  rows: LiveProjectRow[];
}

/** The rows of one provider's role. */
export interface RoleSection {
  key: string;
  /** The role's label for several, as the provider reported it. */
  title: string;
  rows: LiveGroupRow[];
}

const URGENCY: Record<LiveRowState, number> = { "needs-you": 0, working: 1, idle: 2 };

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Needs you → Working → Idle, then the latest `since` first; ties by tab or run. */
export function byUrgency(a: LiveRow, b: LiveRow): number {
  return URGENCY[a.state] - URGENCY[b.state] || Date.parse(b.since) - Date.parse(a.since) || compare(liveRowKey(a), liveRowKey(b));
}

/** A project's name: Pomade's, "Workspace" for the Workspace, else its id. */
export function projectName(id: string, projects: ReadonlyMap<string, ProjectRef>): string {
  if (id === WORKSPACE_PROJECT_ID) return "Workspace";
  return projects.get(id)?.name ?? id;
}

/** The rows of the sessions that work for a group, by provider and role: by app id, then title. */
export function roleSections(rows: readonly LiveRow[]): RoleSection[] {
  const sections = new Map<string, LiveGroupRow[]>();
  for (const row of rows) {
    if (row.kind !== "group") continue;
    const key = JSON.stringify([row.app, row.role.id]);
    sections.set(key, [...(sections.get(key) ?? []), row]);
  }
  const app = (section: RoleSection): string => section.rows[0]?.app ?? "";
  return [...sections]
    .map(([key, list]) => ({ key, title: list[0]?.role.labelMany ?? "", rows: [...list].sort(byUrgency) }))
    .sort((a, b) => compare(app(a), app(b)) || compare(a.title, b.title) || compare(a.key, b.key));
}

/** The other rows by project, in the panel's order; `projects` is Pomade's list, in Projects panel order. */
export function groupRows(rows: readonly LiveRow[], active: string, projects: ReadonlyMap<string, ProjectRef>): LiveGroup[] {
  const byProject = new Map<string, LiveProjectRow[]>();
  for (const row of rows) if (row.kind !== "group") byProject.set(row.project, [...(byProject.get(row.project) ?? []), row]);
  const order = [...projects.keys()];
  const rank = (id: string): number => {
    if (id === active) return -1;
    if (id === WORKSPACE_PROJECT_ID) return order.length + 1;
    const at = order.indexOf(id);
    return at === -1 ? order.length : at;
  };
  return [...byProject]
    .sort(([a], [b]) => rank(a) - rank(b) || compare(a, b))
    .map(([project, list]) => ({ project, name: projectName(project, projects), current: project === active, rows: [...list].sort(byUrgency) }));
}

/** The header's count: "3 running · 1 needs you"; empty with nothing running. */
export function headerCount(rows: readonly LiveRow[]): string {
  if (rows.length === 0) return "";
  const needs = needsYouCount(rows);
  return needs === 0 ? `${rows.length} running` : `${rows.length} running · ${needs} ${needs === 1 ? "needs" : "need"} you`;
}

/** A row's first line: a run's job name; a tab's session's name; unnamed, its first message in grey; no session or no message yet, the agent's name. */
export function rowTitle(row: LiveProjectRow): { text: string; unnamed: boolean } {
  if (row.kind === "run") return { text: row.name, unnamed: false };
  if (row.name !== null) return { text: row.name, unnamed: false };
  if (row.firstMessage !== null) return { text: row.firstMessage, unnamed: true };
  return { text: row.agentName, unnamed: false };
}

/** The last part of a row's second line: the agent's name (`agentName` is the id when the roster has no name); a run's is marked "unattended". */
export function rowAgent(row: LiveProjectRow): string {
  return row.kind === "run" ? `unattended · ${row.agentName}` : row.agentName;
}

/** A row's tooltip: its state since when, as the rows and the detail panel say it, and what its
 *  click does — "Working since 09:05 — switches project and focuses the tab". */
export function rowTooltip(row: LiveProjectRow, now: Date): string {
  const click =
    row.kind === "tab" ? "switches project and focuses the tab" : row.terminal === null ? "Runner did not say which terminal it runs in" : "opens the run’s terminal tab";
  return `${LIVE_LABELS[row.state]} since ${sinceStamp(row.since, now)} — ${click}`;
}

/** A provider's label inside a sentence: "First mate" → "first mate"; one that starts with an
 *  abbreviation stays ("QA lead"). */
export function inSentence(label: string): string {
  return /^\p{Lu}\p{Lu}/u.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1);
}

const atWork = (row: LiveGroupRow): LiveGroupRow["started"] => row.started.filter((s) => s.working > 0);
/** "1 crewmate", "3 crewmates". */
const some = ({ role, working }: LiveGroupRow["started"][number]): string => `${working} ${inSentence(working === 1 ? role.label : role.labelMany)}`;

/** How many of the sessions it started are Working: "3 crewmates working"; "4 sessions working" over
 *  several roles; "no crewmates working" when it started one role only, else "no sessions working". */
export function startedText(row: LiveGroupRow): string {
  const working = atWork(row);
  const [first] = working;
  if (first === undefined) {
    const only = row.started.length === 1 ? row.started[0] : undefined;
    return `no ${only === undefined ? "sessions" : inSentence(only.role.labelMany)} working`;
  }
  return working.length === 1 ? `${some(first)} working` : `${working.reduce((n, s) => n + s.working, 0)} sessions working`;
}

/** What a click on a group's row opens: the page its provider reported; without one its tab, or its
 *  session in the Sessions tab when no tab strip holds the tab. */
export type GroupRowTarget = "page" | "tab" | "session";

export function groupRowTarget(row: LiveGroupRow): GroupRowTarget {
  if (row.page !== null) return "page";
  return row.focusable ? "tab" : "session";
}

const TARGET_TEXT: Record<GroupRowTarget, (role: string) => string> = {
  page: (role) => `opens the ${role}’s page`,
  tab: () => "switches project and focuses the tab",
  session: () => "opens the session in Sessions",
};

/** A group row's tooltip: "First mate · Learning", then its state since when, who works for it by role,
 *  and what a click does. */
export function groupRowTooltip(row: LiveGroupRow, group: string, now: Date): string {
  const working = atWork(row).map(some);
  const busy = working.length === 0 ? "" : `, ${namesText(working)} working`;
  return `${row.role.label} · ${group}\n${LIVE_LABELS[row.state]} since ${sinceStamp(row.since, now)}${busy} — ${TARGET_TEXT[groupRowTarget(row)](inSentence(row.role.label))}`;
}

/** What the panel says when a click on a group's row opened nothing. */
export function notOpenedText(row: LiveGroupRow): string {
  const what: Record<GroupRowTarget, string> = { page: "page", tab: "tab", session: "session" };
  return `The ${inSentence(row.role.label)}’s ${what[groupRowTarget(row)]} was not opened.`;
}
