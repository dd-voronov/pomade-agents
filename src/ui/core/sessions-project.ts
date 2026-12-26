// Whose sessions the list of Sessions shows: a project's, those of no project, or all. It is chosen beside the list's title and
// carried by the route (`sessions/<id>?project=<id>`), apart from the project whose tab strip holds the tab, which never changes.

import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";
import type { HostClient } from "pomade-kit/sdk";

import { sessionsProjectOf, viewFor, withSessionsProject } from "./routes.ts";
import { ALL_PROJECTS } from "./useScopeName.ts";

/** Every session. As a choice `WORKSPACE_PROJECT_ID` is those of no project. */
export const ALL_SESSIONS = "__all__";

/** The app's second tab in a project: it lists all sessions, so a link to one that the tab in front does not list opens there. */
export const ALL_PROJECTS_TAB = { key: "all-projects", title: `Agents · ${ALL_PROJECTS}` } as const;

/** Of a frame's `welcome`. */
interface TabOf {
  project: { id: string };
  key?: string;
}

export const isAllProjectsTab = ({ key }: TabOf): boolean => key === ALL_PROJECTS_TAB.key;

/** What the list of a tab shows until something is chosen. */
export function ownChoice(tab: TabOf): string {
  return isAllProjectsTab(tab) || tab.project.id === WORKSPACE_PROJECT_ID ? ALL_SESSIONS : tab.project.id;
}

/** `route` as the tab records it. A Sessions route that names no project keeps the choice `chosen`; one of the tab's `own` choice names none. */
export function settledRoute(route: string, chosen: string, own: string): string {
  if (viewFor("tab", route) !== "sessions") return route;
  const project = sessionsProjectOf(route) ?? chosen;
  return withSessionsProject(route, project === own ? null : project);
}

/** Opens the second tab at a Sessions route, or brings it in front, in the project the frame belongs to: a panel's is the one in front. */
export function openAllProjectsTab(host: HostClient, route: string): Promise<unknown> {
  return host.tabs.openApp({ route: sessionsProjectOf(route) === null ? withSessionsProject(route, ALL_SESSIONS) : route, ...ALL_PROJECTS_TAB });
}
