// Which project(s) a session shows in (ARCHITECTURE §2.6), in order: Move to project; the place its
// agent provider reported (a project, or a group: the Workspace bucket); the project of the
// Pomade tab that first ran it (`launchedFrom`; a tab in the Workspace scope places it in the
// Workspace bucket, in no project); the deepest project root holding its start folder
// — every project on that root when several share it; the project it was placed in before, when no
// project root holds the folder any more (its project was renamed or moved: ids are stable,
// pomade:E-030); else the Workspace bucket. A project that no longer exists never holds a session.

import { sep } from "node:path";
import { WORKSPACE_PROJECT_ID, type SessionPlace } from "pomade-kit/protocol";

import type { Attribution, SessionRecord } from "../../shared/sessions.ts";

/** A project as attribution sees it. */
export interface ProjectPlace {
  /** Stable id. */
  id: string;
  /** As Pomade shows it. */
  name?: string;
  /** Workspace-relative, as Pomade names it (`ProjectRef.root`). */
  root: string;
  /** Absolute, symlinks resolved: what start folders are compared with. */
  folder: string;
}

export interface AttributionInput {
  /** The start folder: absolute, symlinks resolved — as project folders are compared. */
  cwd: string | null;
  record: Pick<SessionRecord, "project" | "projectOverride" | "launchedFrom"> | null;
  /** The place its agent provider reported it for; `null`: none did. */
  reported: SessionPlace | null;
  /** Pomade's projects in sidebar order; `null` while not known (Pomade not reached yet). */
  projects: readonly ProjectPlace[] | null;
}

export const isInside = (folder: string, path: string): boolean => path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep);

/** The projects whose root is the deepest one holding `cwd`, in sidebar order. */
export function projectsHolding(cwd: string, projects: readonly ProjectPlace[]): ProjectPlace[] {
  const holding = projects.filter((p) => isInside(p.folder, cwd));
  const deepest = Math.max(...holding.map((p) => p.folder.length));
  return holding.filter((p) => p.folder.length === deepest);
}

/** `cwd` relative to the folder of project `projectId`: `""` at its root; `null` when that project
 *  is not known or does not hold `cwd`. Both folders absolute with symlinks resolved. */
export function folderInProject(cwd: string | null, projectId: string | undefined, projects: readonly ProjectPlace[] | null): string | null {
  const place = projects?.find((p) => p.id === projectId);
  if (cwd === null || place === undefined || !isInside(place.folder, cwd)) return null;
  return cwd === place.folder ? "" : cwd.slice(place.folder.endsWith(sep) ? place.folder.length : place.folder.length + 1);
}

export function attribute({ cwd, record, reported, projects }: AttributionInput): Attribution {
  /** A project id names a project that exists — or may, while the projects are not known. */
  const exists = (id: string): boolean => projects === null || projects.some((p) => p.id === id);
  const only = (id: string, by: Attribution["by"]): Attribution => ({ projects: [id], by, sharedFolder: false });

  if (record?.projectOverride) {
    if (record.project === undefined) return { projects: [], by: "override", sharedFolder: false };
    if (exists(record.project)) return only(record.project, "override");
  }
  if (reported !== null) {
    if ("group" in reported || reported.project === WORKSPACE_PROJECT_ID) return { projects: [], by: "reported", sharedFolder: false };
    if (exists(reported.project)) return only(reported.project, "reported");
  }
  if (record?.launchedFrom === WORKSPACE_PROJECT_ID) return { projects: [], by: "launched", sharedFolder: false };
  if (record?.launchedFrom !== undefined && exists(record.launchedFrom)) return only(record.launchedFrom, "launched");
  if (projects !== null && cwd !== null) {
    const holding = projectsHolding(cwd, projects);
    if (holding.length > 0) return { projects: holding.map((p) => p.id), by: "folder", sharedFolder: holding.length > 1 };
  }
  if (record?.project !== undefined && exists(record.project)) return only(record.project, "remembered");
  return { projects: [], by: "workspace", sharedFolder: false };
}
