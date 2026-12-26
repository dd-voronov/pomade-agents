// Which view a frame renders. One bundle serves every surface: the panel is Live now, and a tab
// renders the view its route names (HOST-API §3: `welcome.surface` and `welcome.route`).

import type { Surface } from "pomade-kit/sdk";

import { VERDICTS } from "../../shared/graph-page.ts";

/** The Sessions tab's route — also the route Pomade's History icon opens (HOST-API §4 `apps`). */
export const SESSIONS_ROUTE = "sessions";
export const ROSTER_ROUTE = "roster";

/** The Numbers page of the area Sessions. */
export const NUMBERS_ROUTE = "numbers";
export const ANALYSIS_ROUTE = "analysis";

export type View = "live-now" | "sessions" | "numbers" | "roster" | "analysis" | "settings";
/** The views of the wide tab. */
export type TabViewName = Exclude<View, "live-now">;

/** A tab at a route no other view has shows Sessions, the app's default view. */
export function viewFor(surface: Surface, route: string): View {
  if (surface === "panel") return "live-now";
  const head = route.split("/")[0];
  if (head === SETTINGS_ROUTE || head === ROSTER_ROUTE || head === ANALYSIS_ROUTE || head === NUMBERS_ROUTE) return head;
  return "sessions";
}

/** The pages of the area Analysis, in the order the bar shows them. */
export const ANALYSIS_PAGES = ["suggestions", "graph", "runs"] as const;
export type AnalysisPage = (typeof ANALYSIS_PAGES)[number];

/** The route of an Analysis page: `analysis/<page>`; with `target`, what it opens there: `analysis/<page>/<target>`, URI-encoded. */
export function analysisRoute(page: AnalysisPage, target: string | null = null): string {
  const route = `${ANALYSIS_ROUTE}/${page}`;
  return target === null ? route : `${route}/${encodeURIComponent(target)}`;
}

/** The page an Analysis route names, and what it opens there; `null` for a route of another view. One with no page, or a page this
 *  build does not know, is Suggestions. */
export function analysisPageOf(route: string): { page: AnalysisPage; target: string | null } | null {
  const [head, name, target, ...rest] = route.split("?")[0]?.split("/") ?? [];
  if (head !== ANALYSIS_ROUTE) return null;
  const page = ANALYSIS_PAGES.find((known) => known === name);
  if (page === undefined) return { page: "suggestions", target: null };
  return { page, target: target === undefined || target === "" || rest.length > 0 ? null : decoded(target) };
}

/** What the Graph can be searched by beside words, as its search field and its route write it. */
export const GRAPH_KEYS = ["session-name", "session-id", "outcome"] as const;
export type GraphKeyName = (typeof GRAPH_KEYS)[number];
export interface GraphKey {
  key: GraphKeyName;
  value: string;
}

/** The Graph's route with `node` open, searched by `keys`: `analysis/graph/<node>?session-id=<id>&outcome=new`. */
export function graphRoute(node: string | null, keys: readonly GraphKey[] = []): string {
  const route = analysisRoute("graph", node);
  return keys.length === 0 ? route : `${route}?${new URLSearchParams(keys.map(({ key, value }): [string, string] => [key, value])).toString()}`;
}

/** The keys a route of the Graph is searched by; one without a value, or with an outcome there is not, is left out. */
export function graphKeysOf(route: string): GraphKey[] {
  if (analysisPageOf(route)?.page !== "graph") return [];
  const query = new URLSearchParams(route.split("?")[1] ?? "");
  return GRAPH_KEYS.flatMap((key) => {
    const value = query.get(key)?.trim() ?? "";
    return value === "" || (key === "outcome" && !VERDICTS.some((one) => one === value)) ? [] : [{ key, value }];
  });
}

/** A part of a route as it was before it was URI-encoded; `null`: it is broken. */
function decoded(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

/** The Sessions tab's route with `id` selected (`sessions/<id>`), or with nothing selected (`sessions`). */
export function sessionsRoute(id: string | null): string {
  return id === null ? SESSIONS_ROUTE : `${SESSIONS_ROUTE}/${encodeURIComponent(id)}`;
}

/** What follows the id in the route of a session with its results open. */
const RESULTS = "results";

/** The Sessions route with `id` selected and what the analysis found in it open: `sessions/<id>/results`. */
export function sessionResultsRoute(id: string): string {
  return `${sessionsRoute(id)}/${RESULTS}`;
}

/** The session a Sessions route selects, and whether its results are open; `null` for `sessions`, `""` and any other route. */
export function sessionOf(route: string): { id: string; results: boolean } | null {
  const [head, part, opened, ...rest] = route.split("?")[0]?.split("/") ?? [];
  if (head !== SESSIONS_ROUTE || part === undefined || part === "" || rest.length > 0) return null;
  if (opened !== undefined && opened !== RESULTS) return null;
  const id = decoded(part);
  return id === null ? null : { id, results: opened === RESULTS };
}

/** The session a Sessions route selects; `null`: none. */
export const selectedSessionOf = (route: string): string | null => sessionOf(route)?.id ?? null;

/** The app's own Settings page (ARCHITECTURE §3.8), opened by the gear of the tab's bar. */
export const SETTINGS_ROUTE = "settings";

/** The New agent page's route (ARCHITECTURE §3.6). It wins over `roster/<agent>`: `new` never names an
 *  agent (`agent-name.ts`). */
export const NEW_AGENT_ROUTE = `${ROSTER_ROUTE}/new`;

/** True for the New agent page: `roster/new`, and `roster/new?clone=<id>` (`newAgentRoute`). */
export function isNewAgentRoute(route: string): boolean {
  return route === NEW_AGENT_ROUTE || route.startsWith(`${NEW_AGENT_ROUTE}?`);
}

/** The New agent page's route; with `clone`, the page starts as a clone of that agent: `roster/new?clone=<id>`. */
export function newAgentRoute(clone?: string): string {
  return clone === undefined ? NEW_AGENT_ROUTE : `${NEW_AGENT_ROUTE}?${new URLSearchParams({ clone }).toString()}`;
}

/** The agent a New agent route starts the clone of; `null` for none, or a route that is not the New agent page's. */
export function cloneSourceOf(route: string): string | null {
  if (!route.startsWith(`${NEW_AGENT_ROUTE}?`)) return null;
  const clone = new URLSearchParams(route.slice(NEW_AGENT_ROUTE.length + 1)).get("clone");
  return clone === null || clone === "" ? null : clone;
}

/** The tabs of an agent's page, in the order the page shows them. */
export const AGENT_TABS = ["overview", "skills", "projects", "model", "permissions", "memory", "sessions"] as const;
export type AgentTab = (typeof AGENT_TABS)[number];

/** The route of an agent's page on `tab`: `roster/<agent>/<tab>`, the agent's id URI-encoded. */
export function agentRoute(agent: string, tab: AgentTab = "overview"): string {
  return `${ROSTER_ROUTE}/${encodeURIComponent(agent)}/${tab}`;
}

/** The route of an agent's Sessions tab filtered to one project: `roster/<agent>/sessions?project=<id>`;
 *  with no project, the tab's own route. */
export function agentSessionsRoute(agent: string, project: string | null): string {
  const route = agentRoute(agent, "sessions");
  return project === null ? route : `${route}?${new URLSearchParams({ project }).toString()}`;
}

/** The agent and tab an agent-page route names; `null` for the Roster itself and for `roster/new…`, since `new` never names an agent.
 *  A route with no tab, or one this build does not know, opens Overview. A query is not part of the tab (`agentProjectOf`). */
export function agentPageOf(route: string): { agent: string; tab: AgentTab } | null {
  if (isNewAgentRoute(route)) return null;
  const [head, id, tab, ...rest] = route.split("?")[0]?.split("/") ?? [];
  if (head !== ROSTER_ROUTE || id === undefined || id === "" || rest.length > 0) return null;
  if (id === "new") return null;
  const agent = decoded(id);
  if (agent === null) return null;
  return { agent, tab: AGENT_TABS.find((known) => known === tab) ?? "overview" };
}

/** The project an agent page's route filters the Sessions tab to (`agentSessionsRoute`); `null` for none, and for any other tab. */
export function agentProjectOf(route: string): string | null {
  const page = agentPageOf(route);
  if (page === null || page.tab !== "sessions") return null;
  const query = route.split("?")[1];
  const project = query === undefined ? null : new URLSearchParams(query).get("project");
  return project === null || project === "" ? null : project;
}

/** What the Sessions tab opens with: the agent and the starter its filters start on. `startedBy` is the app id of an agent
 *  provider (`Session.reported.app`). */
export type SessionsPreset = { agent?: string; startedBy?: string };

/** The Sessions route with filters preset, and the project whose sessions it lists (`sessionsProjectOf`):
 *  `sessions?agent=<id>&project=<id>&startedBy=<app id>`; the plain route for none. */
export function sessionsFilterRoute(preset: SessionsPreset & { project?: string }): string {
  const query = new URLSearchParams();
  if (preset.agent !== undefined) query.set("agent", preset.agent);
  if (preset.project !== undefined) query.set("project", preset.project);
  if (preset.startedBy !== undefined) query.set("startedBy", preset.startedBy);
  const text = query.toString();
  return text === "" ? SESSIONS_ROUTE : `${SESSIONS_ROUTE}?${text}`;
}

/** The filters a Sessions route presets; `null` for a route that presets none. */
export function sessionsPresetOf(route: string): SessionsPreset | null {
  const prefix = `${SESSIONS_ROUTE}?`;
  if (!route.startsWith(prefix)) return null;
  const query = new URLSearchParams(route.slice(prefix.length));
  const agent = query.get("agent");
  const startedBy = query.get("startedBy");
  if (agent === null && startedBy === null) return null;
  return { ...(agent === null ? {} : { agent }), ...(startedBy === null ? {} : { startedBy }) };
}

/** Whose sessions a Sessions route lists: a project's stable id, or a choice of `sessions-project.ts`; `null`: it does not say. */
export function sessionsProjectOf(route: string): string | null {
  const [path, query] = route.split("?");
  if (path?.split("/")[0] !== SESSIONS_ROUTE || query === undefined) return null;
  const project = new URLSearchParams(query).get("project");
  return project === "" ? null : project;
}

/** A Sessions route that lists the sessions of `project`, whatever it selects and presets; `null`: it does not say whose. */
export function withSessionsProject(route: string, project: string | null): string {
  const [path, text] = route.split("?");
  const query = new URLSearchParams(text);
  query.delete("project");
  if (project !== null) query.set("project", project);
  const rest = query.toString();
  return rest === "" ? (path ?? "") : `${path === "" || path === undefined ? SESSIONS_ROUTE : path}?${rest}`;
}
