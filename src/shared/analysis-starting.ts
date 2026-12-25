// How an analysis is started, as the backend, the command and the UI know it (docs/CONTRACTS.md "Starting an analysis"): now, by a Runner job's
// schedule, and once more for what was read already.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import type { Stream } from "./analysis.ts";
import type { Asked, SourceRef } from "./analysis-runs.ts";

export const ANALYSIS_AGAIN_METHOD = "analysis.again";
export const ANALYSIS_RUN_METHOD = "analysis.run";
export const ANALYSIS_SCHEDULE_METHOD = "analysis.schedule";
export const ANALYSIS_SET_SCHEDULE_METHOD = "analysis.setSchedule";

/** What can be started: the reading of what waits, or "how we work" over the sessions of projects. */
export type StartKind = "sessions" | "work";
export const START_KINDS: readonly StartKind[] = ["sessions", "work"];
export const isStartKind = (v: unknown): v is StartKind => (START_KINDS as readonly unknown[]).includes(v);

/** What "how we work" optimises for: the time work takes, what the user has to do for it, or what it uses up. All three are looked for; this one
 *  wins where they conflict. `AIM_OPTION`: the option its run is told it by. */
export type Aim = "speed" | "effort" | "tokens";
export const AIMS: readonly Aim[] = ["speed", "effort", "tokens"];
export const isAim = (v: unknown): v is Aim => (AIMS as readonly unknown[]).includes(v);
export const AIM_OPTION = "optimiseFor";
export const FIRST_AIM: Aim = "speed";

// ── The first message of an agent that leads a run ──

const SAYS_SO = "[pomade-agents] context (not the user): an analysis of sessions";

/** The first message of an agent the app or its Runner job starts to lead a run: the words by which its session is known. */
export const startingMessage = (task: string): string => `${SAYS_SO}\n\n${task}`;

/** Pomade hands the message to an agent in a tab as one paste, and Claude Code records a paste of four lines or more, or of more than 800
 *  characters, in tags. */
const PASTE_OPENS_RE = /^<pasted_content(?: id="[^"]*")?>\s*/;
const MORE_AFTER_PASTE_RE = /<\/pasted_content[^>]*>\s*\S/;

/** Whether a session's first message is one of those, typed, given at the start or pasted whole: the session is then the analysis' own, from its
 *  first line on. */
export function startsAnalysis(firstMessage: string | null | undefined): boolean {
  const text = firstMessage?.trimStart() ?? "";
  const pasted = text.replace(PASTE_OPENS_RE, "");
  return pasted.startsWith(SAYS_SO) && (pasted === text || !MORE_AFTER_PASTE_RE.test(pasted));
}

// ── Now ──

export type RunNowParams = {
  /** Absent: `sessions`. */
  what?: StartKind;
  /** Only these, due or not; absent: all that waits. */
  sources?: SourceRef[];
  /** With `sources`: from their beginning, though they were read. */
  again?: boolean;
  /** With `work`; absent: the one set for its schedule. */
  aim?: Aim;
  /** The roster id of the agent that leads; absent: the one of the Runner job, else `claude`. */
  agent?: string;
  /** Open the tab without bringing it to the front. */
  background?: boolean;
};
/** The agent tab that was opened. */
export type RunNowAnswer = {
  tabId: string;
  /** As Pomade was asked to open it (`agentTabs.launch`). */
  launch: { agentId: string; projectId: string; mode: string; prompt: string; background?: boolean };
  /** The streams that cannot run now, as in `RunStarted`; the others do. */
  left: { stream: Stream; why: string }[];
  /** With `sources`: what became of each. */
  sources: Asked["sources"];
};

// ── By schedule ──

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
/** `at`: `HH:MM`, 24 hours, the Mac's time. */
export type ScheduleTime = { every: "day"; at: string } | { every: "week"; day: Weekday; at: string };
const AT_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export function isScheduleTime(v: unknown): v is ScheduleTime {
  if (typeof v !== "object" || v === null) return false;
  const { every, at, day } = v as Record<string, unknown>;
  return typeof at === "string" && AT_RE.test(at) && (every === "day" || (every === "week" && (WEEKDAYS as readonly unknown[]).includes(day)));
}

/** A Runner job as its file says. */
export type JobSchedule = {
  /** Its file, workspace-relative. */
  path: string;
  /** The file is there; without it the rest is what it would be made with. */
  exists: boolean;
  /** Why the file cannot be used here, for the user: it is left as it is, and `set` refuses. */
  problem: string | null;
  on: boolean;
  /** `null`: the job has another schedule or trigger, set in Runner; `words` tells it, and it stays until a time is set. */
  time: ScheduleTime | null;
  /** When it runs, in words: `daily at 3:00`. */
  words: string;
  /** The next run, ISO 8601; `null`: it is off, or has none. */
  next: string | null;
  agent: string;
  mode: string;
};
export type AnalysisSchedule = {
  /** Why there is no schedule at all, for the user; `null`: Runner is there. */
  noRunner: string | null;
  sessions: JobSchedule;
  /** How many sources a run takes at most, sessions and documents alike, unless it is started with another number. */
  sessionsPerRun: number;
  work: JobSchedule;
  aim: Aim;
  /** Why `sessionsPerRun` and `aim` cannot be changed now; `null`: they can. */
  off: string | null;
};
export type SetScheduleParams = {
  what: StartKind;
  on?: boolean;
  time?: ScheduleTime;
  /** With `sessions`: 1 to `RUN_LIMIT_MAX`. */
  sessionsPerRun?: number;
  /** With `work`. */
  aim?: Aim;
};

/** When each is started next by its schedule, ISO 8601; `null`: it is off, or has no such time. */
export type NextRuns = Record<StartKind, string | null>;

// ── Once more ──

/** One reading of a source by a stream: from its beginning, and on as it grew. */
export type ReadingTold = {
  stream: Stream;
  /** From 1. */
  number: number;
  /** When the user asked to read it once more; `null`: the first. */
  askedAt: string | null;
  /** Its pieces, by their numbers (`PieceTold.number`); `null`: none was given out yet. */
  pieces: { from: number; through: number } | null;
  begunAt: string | null;
  /** `null`: some of it is not done. */
  endedAt: string | null;
  /** The versions of the skills that did it, by step. */
  skills: Record<string, string[]>;
  /** The folders of the graphs its finds went into. */
  graphs: string[];
};
