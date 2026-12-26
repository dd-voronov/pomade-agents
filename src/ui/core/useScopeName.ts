import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";
import type { HostClient } from "pomade-kit/sdk";

import { useProjects } from "./useProjects.ts";

/** What a page over every project says beside its title. */
export const ALL_PROJECTS = "Workspace · all projects";

/** The project the tab was opened in, by the name it has now; in the Workspace's tab, `ALL_PROJECTS`. */
export function useScopeName(host: HostClient): string {
  const names = useProjects(host);
  const { id, name } = host.welcome.project;
  return id === WORKSPACE_PROJECT_ID ? ALL_PROJECTS : (names?.get(id)?.name ?? name);
}
