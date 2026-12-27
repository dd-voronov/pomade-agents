// What the Live now panel shows of the backend's rows (ARCHITECTURE §2.8): on top, one section per role
// of the sessions that agent providers reported for a group, titled with the role's own label; then one
// group per project — the active project first with a "current" tag, then the projects in Projects
// panel order, the Workspace last — and in each, Needs you → Waiting → Working → Idle, then the most recent. Unattended
// runs are rows like the tabs, Working or Needs you, and so are the sessions whose agent crashed, Needs you.
// The user can filter out kinds of rows; the header's count goes over all rows all the same.

import { WORKSPACE_PROJECT_ID, type ProjectRef } from "pomade-kit/protocol";

import type { LiveCrashedRow, LiveGroupRow, LiveNowAnswer, LiveRow, LiveRowState, LiveRunRow, LiveTabRow } from "../../shared/live-now.ts";
import { countRows, liveRowKey } from "../../shared/live-now.ts";
import { LIVE_LABELS } from "../core/live.ts";
import { roleInText } from "../core/role-text.ts";
import { namesText } from "../roster/list/provider-model.ts";
import { sinceStamp } from "./table-model.ts";

/** A row that stands under its project. */
export type LiveProjectRow = LiveTabRow | LiveRunRow | LiveCrashedRow;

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

const URGENCY: Record<LiveRowState, number> = { "needs-you": 0, waiting: 1, working: 2, idle: 3 };

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Needs you → Waiting → Working → Idle, then the latest `since` first; ties by tab, run or session. */
export function byUrgency(a: LiveRow, b: LiveRow): number {
  return URGENCY[a.state] - URGENCY[b.state] || Date.parse(b.since) - Date.parse(a.since) || compare(liveRowKey(a), liveRowKey(b));
}

/** A project's name: Pomade's, "Workspace" for the Workspace, else its id. */
export function projectName(id: string, projects: ReadonlyMap<string, ProjectRef>): string {
  if (id === WORKSPACE_PROJECT_ID) return "Workspace";
  return projects.get(id)?.name ?? id;
}

/** The kinds of rows the user can leave out of the list, in the menu's order. "First mates" are every
 *  session reported for a group, whatever its provider calls the role. */
export const ROW_FILTERS = [
  { id: "idle", label: "Hide idle" },
  { id: "first-mates", label: "Hide first mates" },
  { id: "other-projects", label: "Hide other projects" },
] as const;

export type RowFilter = (typeof ROW_FILTERS)[number]["id"];

/** The filters as they are remembered, a JSON list of ids; what is no filter is left out. */
export function rowFiltersOf(stored: string | null): RowFilter[] {
  let ids: unknown;
  try {
    ids = JSON.parse(stored ?? "[]");
  } catch {
    return [];
  }
  return Array.isArray(ids) ? ROW_FILTERS.map(({ id }) => id).filter((id) => ids.includes(id)) : [];
}

/** `filters` with `id` turned on or off. */
export function toggledFilter(filters: readonly RowFilter[], id: RowFilter): RowFilter[] {
  return filters.includes(id) ? filters.filter((one) => one !== id) : [...filters, id];
}

/** What each filter leaves out. A group's row belongs to no project, so it is of no project in front. */
const LEAVES_OUT: Record<RowFilter, (row: LiveRow, active: string) => boolean> = {
  idle: (row) => row.state === "idle" && !(row.kind === "group" && atWork(row).length > 0),
  "first-mates": (row) => row.kind === "group",
  "other-projects": (row, active) => row.kind === "group" || row.project !== active,
};

export interface FilteredRows {
  shown: LiveRow[];
  /** How many rows the filters leave out, and how many of these are Needs you. */
  hidden: number;
  hiddenNeedsYou: number;
}

/** The rows the filters leave in the list, and how many they do not; `active` is the project in front. */
export function filterRows(rows: readonly LiveRow[], filters: readonly RowFilter[], active: string): FilteredRows {
  const out = rows.filter((row) => filters.some((id) => LEAVES_OUT[id](row, active)));
  return { shown: rows.filter((row) => !out.includes(row)), hidden: out.length, hiddenNeedsYou: countRows(out).needsYou };
}

/** "2 need you": how many rows call the user. */
export function needsYouText(count: number): string {
  return `${count} ${count === 1 ? "needs" : "need"} you`;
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

/** The header's count: what calls the user, "2 need you · 1 waiting"; else "5 running"; empty with nothing running. */
export function headerCount({ rows, needsYou, waiting }: Pick<LiveNowAnswer, "rows" | "needsYou" | "waiting">): string {
  const calls = [...(needsYou === 0 ? [] : [needsYouText(needsYou)]), ...(waiting === 0 ? [] : [`${waiting} waiting`])];
  if (calls.length > 0) return calls.join(" · ");
  return rows.length === 0 ? "" : `${rows.length} running`;
}

/** A row's first line: a run's job name; its session's name; unnamed, its first message in grey; no session or no message yet, the agent's name. */
export function rowTitle(row: LiveProjectRow): { text: string; unnamed: boolean } {
  if (row.kind === "run") return { text: row.name, unnamed: false };
  if (row.name !== null) return { text: row.name, unnamed: false };
  if (row.firstMessage !== null) return { text: row.firstMessage, unnamed: true };
  return { text: row.agentName, unnamed: false };
}

/** The last part of a row's second line: the agent's name (`agentName` is the id when the roster has no name); a run's is marked "unattended", a crashed session's "crashed". */
export function rowAgent(row: LiveProjectRow): string {
  if (row.kind === "crashed") return `crashed · ${row.agentName}`;
  return row.kind === "run" ? `unattended · ${row.agentName}` : row.agentName;
}

/** A row's tooltip: its state since when, as the rows and the detail panel say it, and what its
 *  click does — "Working since 09:05 — switches project and focuses the tab". */
export function rowTooltip(row: LiveProjectRow, now: Date): string {
  if (row.kind === "crashed") return `${LIVE_LABELS[row.state]} since ${sinceStamp(row.since, now)}, when its agent crashed — resumes it in a new tab`;
  const click =
    row.kind === "tab" ? "switches project and focuses the tab" : row.terminal === null ? "Runner did not say which terminal it runs in" : "opens the run’s terminal tab";
  return `${LIVE_LABELS[row.state]} since ${sinceStamp(row.since, now)} — ${click}`;
}

const atWork = (row: LiveGroupRow): LiveGroupRow["started"] => row.started.filter((s) => s.working > 0);
/** "1 crewmate", "3 crewmates". */
const some = ({ role, working }: LiveGroupRow["started"][number]): string => `${working} ${roleInText(working === 1 ? role.label : role.labelMany)}`;

/** How many of the sessions it started are Working: "3 crewmates working"; "4 sessions working" over
 *  several roles; "no crewmates working" when it started one role only, else "no sessions working". */
export function startedText(row: LiveGroupRow): string {
  const working = atWork(row);
  const [first] = working;
  if (first === undefined) {
    const only = row.started.length === 1 ? row.started[0] : undefined;
    return `no ${only === undefined ? "sessions" : roleInText(only.role.labelMany)} working`;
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
  return `${row.role.label} · ${group}\n${LIVE_LABELS[row.state]} since ${sinceStamp(row.since, now)}${busy} — ${TARGET_TEXT[groupRowTarget(row)](roleInText(row.role.label))}`;
}

/** What the panel says when a click on a group's row opened nothing. */
export function notOpenedText(row: LiveGroupRow): string {
  const what: Record<GroupRowTarget, string> = { page: "page", tab: "tab", session: "session" };
  return `The ${roleInText(row.role.label)}’s ${what[groupRowTarget(row)]} was not opened.`;
}
