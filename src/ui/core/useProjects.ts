// Pomade's project list (`project.list`, the `project.read` capability) — the projects with their names,
// workspace-relative roots and sidebar groups, and the groups — in the Projects panel's order; asked
// again when a project is created, renamed, removed or regrouped. `null` until the first answer.

import { useEffect, useMemo, useState } from "react";
import type { ProjectInfo, ProjectListResult } from "pomade-kit/protocol";
import type { HostClient } from "pomade-kit/sdk";

/** The workspace's projects by stable id. */
export function useProjects(host: HostClient): ReadonlyMap<string, ProjectInfo> | null {
  const list = useProjectList(host);
  return useMemo(() => (list === null ? null : new Map(list.projects.map((p) => [p.id, p]))), [list]);
}

/** The projects and the groups. */
export function useProjectList(host: HostClient): ProjectListResult | null {
  const [projects, setProjects] = useState<ProjectListResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    let asked = 0;
    const ask = async (): Promise<void> => {
      const mine = ++asked;
      try {
        const list = await host.project.list();
        if (!cancelled && mine === asked) setProjects(list);
      } catch {
        // Names fall back to the welcome's scope name and project ids until the next change asks again.
      }
    };
    const subscriptions = (["project.created", "project.renamed", "project.removed", "project.updated"] as const).map((event) => host.events.subscribe(event, () => void ask()));
    void ask();
    return () => {
      cancelled = true;
      for (const subscription of subscriptions) void subscription.then((s) => s.close()).catch(() => undefined);
    };
  }, [host]);

  return projects;
}
