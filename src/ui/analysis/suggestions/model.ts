// What the page Suggestions shows, worked out of the answers: which cards in which order, what is said of a run, and how a proof reads.

import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import type { SignalTold } from "../../../shared/analysis-runs.ts";
import type { AnalysisSchedule } from "../../../shared/analysis-starting.ts";
import type { Session } from "../../../shared/sessions.ts";
import { SUGGESTION_STATES, type Proof, type Strength, type SuggestionState, type SuggestionTold, type Suggestions } from "../../../shared/suggestions.ts";
import { inlineStamp } from "../../sessions/table-model.ts";
import { costText, countText, durationText, numberText, tokensText } from "../parts/format.ts";

/** Names by project id. */
export type ProjectNames = ReadonlyMap<string, { name: string }>;

export const projectName = (id: string, names: ProjectNames): string => names.get(id)?.name ?? (id === WORKSPACE_PROJECT_ID ? "Workspace" : id);

export const whereText = (project: string | null, names: ProjectNames): string => (project === null ? "Applies everywhere" : `Related to ${projectName(project, names)}`);

/** What holds everywhere holds for the chosen project too. `filter`: `null`: all projects. */
export const fits = ({ project }: Pick<SuggestionTold, "project">, filter: string | null): boolean => filter === null || project === null || project === filter;

/** The wording that counts: the user's own where there is one. */
export const ruleOf = ({ text, ownText }: Pick<SuggestionTold, "text" | "ownText">): string => ownText ?? text;

const RANK: Record<Strength, number> = { strong: 0, fair: 1, weak: 2 };
const dayOf = (iso: string): number => new Date(iso).setHours(0, 0, 0, 0);
const later = (a: string, b: string): number => Date.parse(b) - Date.parse(a);

/** The suggestions of each state that fit the filter. New ones: the last day's first, the best proven of a day first, else as they were handed in. The others: the last decided first. */
export function byState(all: readonly SuggestionTold[], filter: string | null): Record<SuggestionState, SuggestionTold[]> {
  const of = Object.fromEntries(SUGGESTION_STATES.map((state) => [state, all.filter((one) => one.state === state && fits(one, filter))])) as Record<SuggestionState, SuggestionTold[]>;
  of.new.sort((a, b) => dayOf(b.madeAt) - dayOf(a.madeAt) || RANK[a.strength] - RANK[b.strength] || later(a.madeAt, b.madeAt) || a.id - b.id);
  for (const state of ["accepted", "applied", "refused"] as const) of[state].sort((a, b) => later(a.since, b.since) || b.id - a.id);
  return of;
}

/** The accepted ones by where they go: everywhere first, then the projects by name. */
export function groupsToApply(accepted: readonly SuggestionTold[], names: ProjectNames): { project: string | null; name: string; list: SuggestionTold[] }[] {
  return [...new Set(accepted.map(({ project }) => project))]
    .map((project) => ({ project, name: project === null ? "Everywhere" : projectName(project, names), list: accepted.filter((one) => one.project === project) }))
    .sort((a, b) => Number(b.project === null) - Number(a.project === null) || a.name.localeCompare(b.name));
}

/** `suggestions` with those of `changed` in the place of the ones they were. */
export function withTold(now: Suggestions, changed: ReadonlyMap<number, Partial<SuggestionTold>>): Suggestions {
  return changed.size === 0 ? now : { ...now, suggestions: now.suggestions.map((one) => ({ ...one, ...changed.get(one.id) })) };
}

// ── Refusing ──

/** Beside "Already in the docs", which is a reason of its own (`RefuseParams.inDocs`). */
export const REASONS = ["Not true", "Not worth it", "Only for that one time", "Too general to help"] as const;
export const IN_DOCS = "Already in the docs";

/** Why it was refused; `null`: the user did not say. */
export const reasonText = (refused: SuggestionTold["refused"]): string | null => [refused?.inDocs === true ? IN_DOCS : null, refused?.reason ?? null].filter((part) => part !== null).join(". ") || null;

// ── The runs ──

/** Sessions no run looked at yet. */
export const freshSessions = ({ waiting }: Suggestions): number => waiting.reduce((sum, { sessions }) => sum + sessions, 0);

/** What there is for the next run. */
export function newsText(now: Suggestions): string {
  const fresh = freshSessions(now);
  if (now.lastRun === null) return fresh === 0 ? "No session is analyzed yet" : countText(fresh, "new session");
  return fresh === 0 ? "No new sessions since the last time" : `${countText(fresh, "new session")} since the last time`;
}

const sentence = (text: string): string => (/[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** What went wrong with the runs and was not made good yet; `null`: nothing, or a run is on. */
export function failureText(now: Suggestions, names: ProjectNames, at: Date): string | null {
  const { lastRun, running, waiting } = now;
  if (running !== null) return null;
  const held = waiting.flatMap(({ project, failed }) => (failed === undefined ? [] : [{ project, failed }]));
  const last = `The last optimization failed (${inlineStamp(lastRun?.startedAt ?? null, at)})`;
  if (held.length > 0) {
    const why = sentence([...new Set(held.map(({ failed }) => failed.trim().replace(/\.$/, "")))].join("; "));
    // The last run may have gone well, over other projects.
    return lastRun !== null && lastRun.steps.failed > 0 ? `${last}: ${why}` : `The optimization failed for ${held.map(({ project }) => projectName(project, names)).join(", ")}: ${why}`;
  }
  if (lastRun === null || lastRun.endedAt === null || freshSessions(now) === 0) return null;
  const { done, failed, stopped } = lastRun.steps;
  if (failed > 0) return `${last}. Run it again to try once more.`;
  if (lastRun.endedHow === "ended" || (stopped === 0 && done > 0)) return null;
  return `${last}: ${lastRun.endedHow === "silent" ? "nothing was heard of its agent for too long." : "its agent was closed before it was done."}`;
}

/** What stands in place of the schedule's words while it does not run by itself; `why`: what keeps it from being turned on, whole. */
export function offText({ noRunner, work }: Pick<AnalysisSchedule, "noRunner" | "work">): { text: string; why: string | null } {
  if (noRunner !== null) return { text: "Runs only when you start it. To run automatically it needs Runner", why: noRunner };
  if (work.problem !== null) return { text: "Its schedule cannot be used. Runs only when you start it", why: work.problem };
  return { text: "Runs only when you start it. Switch to run automatically", why: null };
}

// ── Proof ──

export const STRENGTH_LABELS: Record<Strength, string> = { strong: "Strong proof", fair: "Fair proof", weak: "Weak proof" };

type Reading = [value: (n: number) => string, one: string, many?: string];
const minutes = (n: number): string => durationText(n * 60_000);
const thousands = (n: number): string => tokensText(n * 1000);
const OF_SESSION: Record<string, Reading> = {
  costUsd: [costText, "estimated cost"],
  tokensK: [thousands, "tokens"],
  turns: [numberText, "turn", "turns"],
  messages: [numberText, "message of yours", "messages of yours"],
  words: [numberText, "word you typed", "words you typed"],
  workedMin: [minutes, "of work by the agent"],
  waitedForEventsMin: [minutes, "of waiting for something in the background"],
  testRuns: [numberText, "test run", "test runs"],
  testsFailed: [numberText, "test run that failed", "test runs that failed"],
  testMin: [minutes, "of waiting for tests"],
  subAgents: [numberText, "sub-agent", "sub-agents"],
  subAgentsUsd: [costText, "estimated cost of the sub-agents"],
  compactions: [numberText, "compaction of the context", "compactions of the context"],
  mostLoadedK: [thousands, "tokens in the largest file loaded"],
  refusals: [numberText, "refusal of yours", "refusals of yours"],
  interruptions: [numberText, "time you stopped the agent", "times you stopped the agent"],
  failures: [numberText, "failure of a tool", "failures of tools"],
};
/** Of one turn, test run or compaction. */
const OF_LINE: Record<string, Reading> = {
  costUsd: [costText, "estimated cost of one turn"],
  tokensK: [thousands, "tokens at one point"],
  workedMin: [minutes, "of work in one turn"],
  tools: [numberText, "tool used in one turn", "tools used in one turn"],
  minutes: [minutes, "for one test run"],
};

/** A counted proof as "9m" "of waiting for tests". One this build has no words for keeps its name. */
export function numberProof({ number, value, line }: Extract<Proof, { kind: "number" }>): { value: string; label: string } {
  const of = line === null ? OF_SESSION : OF_LINE;
  const [text, one, many = one] = (Object.hasOwn(of, number) ? of[number] : undefined) ?? [String, number];
  return { value: text(value), label: value === 1 ? one : many };
}

export const speakerText = (by: Extract<Proof, { kind: "quote" }>["by"]): string => ({ user: "You said it", agent: "The agent said it", other: "Neither you nor the agent said it" })[by];

// ── Contradictions ──

const TOPICS_SHOWN = 3;
/** What the two of a pair are about together, by the topics they share. */
export function sharedTopics([a, b]: readonly [SignalTold, SignalTold]): string {
  const names = a.entities.filter(({ id }) => b.entities.some((other) => other.id === id)).map(({ name }) => name);
  return names.length === 0 ? "No topic in common" : names.slice(0, TOPICS_SHOWN).join(" · ");
}

const PROJECT_TYPES: readonly string[] = ["project", "app"];
/** The projects a piece belongs to: those of its sessions, else the ones it is about. `text`: "No project" when the graph does not say. */
export function placeOf({ sessions, entities }: SignalTold, known: ReadonlyMap<string, Session>, names: ProjectNames): { ids: string[]; text: string } {
  const own = sessions.flatMap(({ id }) => {
    const projects = known.get(id)?.attribution.projects;
    return projects === undefined ? [] : projects.length === 0 ? [WORKSPACE_PROJECT_ID] : projects;
  });
  const ids = [...new Set(own)];
  if (ids.length > 0) return { ids, text: ids.map((id) => projectName(id, names)).join(", ") };
  const about = entities.filter(({ type }) => PROJECT_TYPES.includes(type));
  const same = (text: string): string | undefined => [...names].find(([id, { name }]) => [id, name].some((one) => one.toLowerCase() === text.toLowerCase()))?.[0];
  return { ids: about.flatMap(({ id, name }) => same(id) ?? same(name) ?? []), text: about.map(({ name }) => name).join(", ") || "No project" };
}

/** "fact" → "Fact". */
export const typeLabel = (type: string): string => type.charAt(0).toUpperCase() + type.slice(1);
