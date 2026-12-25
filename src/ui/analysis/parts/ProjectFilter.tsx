// The filter "Project" of a page over every project: the workspace's projects, in the order of Pomade's Projects panel.

import { useMemo, type ReactElement } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { FilterMenu } from "../../core/FilterButton.tsx";
import { useProjectList } from "../../core/useProjects.ts";

/** `value`: a project's stable id; `null`: all projects. */
export function ProjectFilter({ host, value, onChange }: { host: HostClient; value: string | null; onChange: (project: string | null) => void }): ReactElement {
  const list = useProjectList(host);
  const options = useMemo(() => (list?.projects ?? []).map(({ id, name }) => ({ id, label: name })), [list]);
  return <FilterMenu name="Project" id="project" all="All projects" options={options} value={value} onChange={onChange} />;
}
