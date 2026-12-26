// The menu beside the title of Sessions: whose sessions the list shows (`core/sessions-project.ts`).

import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import { SEARCH_FROM, foundOptions, type FilterOption } from "../core/filter-model.ts";
import { ALL_SESSIONS } from "../core/sessions-project.ts";
import { ALL_PROJECTS } from "../core/useScopeName.ts";
import { WORKSPACE_TARGET } from "./edit-model.ts";

const ALL: FilterOption = { id: ALL_SESSIONS, label: ALL_PROJECTS };

/** What the title says after "Sessions". `own`: the tab's project, for its name until the projects are read. */
export function scopeLabel(scope: string, names: ReadonlyMap<string, string>, own: { id: string; name: string }): string {
  if (scope === ALL_SESSIONS) return ALL.label;
  if (scope === WORKSPACE_PROJECT_ID) return WORKSPACE_TARGET;
  return names.get(scope) ?? (scope === own.id ? own.name : scope);
}

export interface ScopeOptions {
  /** There are many: the menu has a search. */
  searched: boolean;
  /** All projects; `null` while something is looked for. */
  all: FilterOption | null;
  /** Every project in the order of Pomade's Projects panel, then what is of none, of which `query` finds these. */
  found: FilterOption[];
}

export function scopeOptions(projects: readonly { id: string; name: string }[], query: string): ScopeOptions {
  const options = [...projects.map(({ id, name }) => ({ id, label: name })), { id: WORKSPACE_PROJECT_ID, label: WORKSPACE_TARGET }];
  return { searched: options.length > SEARCH_FROM, all: query.trim() === "" ? ALL : null, found: foundOptions(options, query) };
}
