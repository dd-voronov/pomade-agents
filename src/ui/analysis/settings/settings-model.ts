// What Settings › Analysis says: how much a run takes and on which models, the graph's folder, and for which projects the language is studied.

import { WORKSPACE_PROJECT_ID, type ProjectInfo } from "pomade-kit/protocol";

import { ALL_THAT_WAIT, type RunLimit } from "../../../shared/analysis-runs.ts";
import type { AgentModel, ModelStep } from "../../../shared/analysis-models.ts";
import type { GraphSettings } from "../../../shared/graph-settings.ts";
import { countText, numberText } from "../parts/format.ts";

// ── Sessions per run ──

const LIMITS = [5, 10, 20, 40];

export const limitText = (limit: RunLimit): string => (limit === ALL_THAT_WAIT ? "All that wait" : `At most ${numberText(limit)}`);

/** What can be chosen, the one that is set among it. */
export function limitChoices(now: RunLimit): RunLimit[] {
  const numbers = typeof now === "number" && !LIMITS.includes(now) ? [...LIMITS, now].sort((a, b) => a - b) : LIMITS;
  return [...numbers, ALL_THAT_WAIT];
}

// ── Models ──

/** The agents of a run as the steps are called on the page, in the order they work. */
export const MODEL_ROWS: readonly { step: ModelStep; name: string; says: string }[] = [
  { step: "lead", name: "Lead", says: "Leads a run you start here. Runner’s job names its own agent" },
  { step: "extract", name: "Knowledge", says: "Finds what is worth keeping" },
  { step: "review", name: "Review", says: "Checks each find, and drops what does not hold" },
  { step: "merge", name: "Merge", says: "Compares with what the graph knows" },
  { step: "language", name: "Language", says: "Reads how you write" },
  { step: "suggest", name: "How we work", says: "Suggests how the work could go better" },
];
export const modelText = (model: AgentModel): string => `${model.slice(0, 1).toUpperCase()}${model.slice(1)}`;

const AGENTS = [1, 2, 3, 4, 6, 8];
/** What can be chosen, the one that is set among it. */
export const agentChoices = (now: number): number[] => (AGENTS.includes(now) ? AGENTS : [...AGENTS, now].sort((a, b) => a - b));

// ── The graph's folder ──

/** A folder as it is shown: with the slash that tells it from a file. */
export const folderText = (shown: string): string => (shown.endsWith("/") ? shown : `${shown}/`);

/** "Test graph", "Main graph": the two folders whose names say what the graph is for. */
export function graphName(shown: string): string {
  const name = shown.replace(/\/+$/, "").split("/").at(-1);
  return name === "Test" || name === "Main" ? `${name} graph` : "Graph";
}

export const holdsText = ({ signals }: Pick<GraphSettings, "signals">): string => (signals === 0 ? "Empty" : countText(signals, "piece"));

// ── Language ──

export interface LanguageProject {
  /** A project's stable id; `__workspace__`: the sessions without a project. */
  id: string;
  name: string;
}

const NO_PROJECT: LanguageProject = { id: WORKSPACE_PROJECT_ID, name: "Workspace, no project" };

/** The workspace's projects by name, the sessions without one last. */
export const languageProjects = (projects: readonly Pick<ProjectInfo, "id" | "name">[]): LanguageProject[] => [
  ...projects.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
  NO_PROJECT,
];

/** How many names stand in the row; one more is named too, for "and 1 more" is no shorter. */
const NAMED = 4;

function namesOf(projects: readonly LanguageProject[]): string {
  const names = projects.map((project) => (project.id === NO_PROJECT.id ? "Workspace" : project.name));
  return names.length <= NAMED + 1 ? names.join(", ") : `${names.slice(0, NAMED).join(", ")} and ${names.length - NAMED} more`;
}

/** The row in words. `switchedOff` may name projects that are gone: they are not counted. */
export function languageText(projects: readonly LanguageProject[], switchedOff: ReadonlySet<string>): { head: string; under: string } {
  const off = projects.filter(({ id }) => switchedOff.has(id));
  const on = projects.filter(({ id }) => !switchedOff.has(id));
  if (off.length === 0) return { head: "On for all projects", under: "A new project is on from its first session." };
  if (on.length === 0) return { head: "Off for all projects", under: "No session is read for your language." };
  // The shorter list is the one to read.
  if (on.length <= 3 && off.length > on.length) return { head: `On for ${on.length} only`, under: `On: ${namesOf(on)}` };
  return { head: `On for all but ${off.length}`, under: `Off: ${namesOf(off)}` };
}
