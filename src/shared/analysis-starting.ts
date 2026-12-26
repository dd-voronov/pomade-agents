// How an analysis is started, as the backend, the command and the UI know it (docs/CONTRACTS.md "Starting an analysis"): now, by a Runner job's
// schedule, and once more for what was read already.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import type { JsonValue } from "pomade-kit/protocol";
import { parseSchedule, type Schedule, type ScheduleError, type ScheduleParseResult } from "pomade-kit/schedule";

import type { Stream } from "./analysis.ts";
import type { AgentModel, StepModels } from "./analysis-models.ts";
import type { Asked, RunLimit, SourceRef } from "./analysis-runs.ts";
import { PASTE_CLOSES, PASTE_OPENS } from "./paste-tags.ts";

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
const PASTE_OPENS_RE = new RegExp(`^${PASTE_OPENS}\\s*`);
const MORE_AFTER_PASTE_RE = new RegExp(`${PASTE_CLOSES}\\s*\\S`);

/** Whether a session's first message is one of those, typed, given at the start or pasted whole: the session is then the analysis' own, from its
 *  first line on. */
export function startsAnalysis(firstMessage: string | null | undefined): boolean {
  const text = firstMessage?.trimStart() ?? "";
  const pasted = text.replace(PASTE_OPENS_RE, "");
  return pasted.startsWith(SAYS_SO) && (pasted === text || !MORE_AFTER_PASTE_RE.test(pasted));
}

/** What each start is called: its Runner job, and a session that leads one. */
export const START_NAMES: Readonly<Record<StartKind, string>> = { sessions: "Session analysis", work: "How we work" };
const BEGINS_WORK_RE = /^\s*pomade-agents analysis start\b.*--stream work\b/m;

/** What the session with this first message is called; `null`: it leads no analysis. */
export const nameOfAnalysis = (firstMessage: string | null | undefined): string | null =>
  startsAnalysis(firstMessage) ? START_NAMES[BEGINS_WORK_RE.test(firstMessage ?? "") ? "work" : "sessions"] : null;

// ── Now ──

export type RunNowParams = {
  /** Absent: `sessions`. */
  what?: StartKind;
  /** Only these, due or not; absent: all that waits. */
  sources?: SourceRef[];
  /** How many sources the run takes at most; absent: as `StartRunParams.limit`. */
  limit?: RunLimit;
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
  launch: { agentId: string; projectId: string; mode: string; prompt: string; model?: AgentModel; background?: boolean };
  /** The streams that cannot run now, as in `RunStarted`; the others do. */
  left: { stream: Stream; why: string }[];
  /** With `sources`: what became of each. */
  sources: Asked["sources"];
};

// ── By schedule ──

/** A schedule as the `schedule:` of a Runner job holds it, `{ "daily": { "at": "3:00" } }`: the format of `pomade-kit/schedule`, by whose functions
 *  a screen puts one in words and tells its next runs while the user is still at it. */
export type ScheduleFields = { [field: string]: JsonValue };

/** What a schedule has that Runner's form has no control for. */
function beyondForm({ rule, start, end }: Schedule): ScheduleError[] {
  const no = (field: string, message: string): ScheduleError => ({ field, message });
  return [
    ...(rule.kind === "once" || rule.kind === "always" || rule.kind === "after-completion" ? [no(rule.kind, "it does not repeat at fixed times: use every, daily, weekly or monthly")] : []),
    ...((rule.kind === "daily" || rule.kind === "weekly") && rule.every !== 1 ? [no(`${rule.kind}.every`, "only every day or every week can be set here")] : []),
    ...(rule.kind === "monthly" && rule.months !== null ? [no("monthly.months", "only every month can be set here")] : []),
    ...(rule.kind === "monthly" && rule.days.some((day) => typeof day === "object" && day.nth === 5) ? [no("monthly.days", "a fifth weekday cannot be set here: use first to fourth, or last")] : []),
    ...(start === null ? [] : [no("start", "a first day cannot be set here")]),
    ...(end === null ? [] : [no("end", "a last day cannot be set here")]),
  ];
}

/** Read a schedule that repeats, as Runner's form makes them: every so many minutes or hours, daily, weekly, monthly. Each error names its field, as those of
 *  `parseSchedule` do. */
export function readRepeating(value: unknown): ScheduleParseResult {
  const parsed = parseSchedule(value, { resolution: "time" });
  if (!parsed.ok) return parsed;
  const errors = beyondForm(parsed.schedule);
  return errors.length === 0 ? parsed : { ok: false, errors };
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
  /** One that `readRepeating` takes. `null`: the job has another schedule or trigger, set in Runner; `words` tells it, and it stays until a schedule
   *  is set. */
  schedule: ScheduleFields | null;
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
  sessionsPerRun: RunLimit;
  work: JobSchedule;
  aim: Aim;
  /** The model of the lead and of each step, and how many sub-agents a run has at a time, unless it is started with others. */
  models: StepModels;
  agents: number;
  /** Why `sessionsPerRun`, `aim`, `models` and `agents` cannot be changed now; `null`: they can. */
  off: string | null;
};
export type SetScheduleParams = {
  what: StartKind;
  on?: boolean;
  /** One that `readRepeating` takes. */
  schedule?: ScheduleFields;
  /** With `sessions`. */
  sessionsPerRun?: RunLimit;
  /** With `work`. */
  aim?: Aim;
  /** With either: only the steps that are to change. */
  models?: Partial<StepModels>;
  agents?: number;
};

/** When each is started next by its schedule, ISO 8601; `null`: it is off, or has no schedule. */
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
  /** The models that did it, by step, as the agents' transcripts name them; a step of which none is known is left out. */
  models: Record<string, string[]>;
  /** The folders of the graphs its finds went into. */
  graphs: string[];
};
