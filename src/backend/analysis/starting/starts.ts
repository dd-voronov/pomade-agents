// What can be started, each with its Runner job: "sessions", the reading of what waits, and "work", how we work. One more is one more entry.
//
// The app's own tab and the Runner job give an agent the same first message: which skill leads a run, by its path, for an agent need not have it
// among its own, and the command that begins it. The settings a run takes (`settings/analysis-keys.ts`) are not in the job's text: the
// app adds them when the run begins, so they hold whatever the user made of that text.

import { isAbsolute, relative } from "node:path";

import { formatSchedule, parseSchedule } from "pomade-kit/schedule";

import type { Stream } from "../../../shared/analysis.ts";
import type { SourceRef } from "../../../shared/analysis-runs.ts";
import { AIM_OPTION, startingMessage, type Aim, type ScheduleTime, type StartKind } from "../../../shared/analysis-starting.ts";

export const RUNNER_FOLDER = "Apps/pomade-runner";
export const JOBS_FOLDER = `${RUNNER_FOLDER}/jobs`;

/** What the agent that leads a run follows. */
export const LEAD_SKILL = "analysis-run";

/** The agent and mode a job begins with. */
export const FIRST_AGENT = "claude";
export const FIRST_MODE = "normal";

export interface Start {
  /** The job's file, workspace-relative. */
  file: string;
  name: string;
  description: string;
  /** What the agent is to do, up to where the skill is named. */
  task: string;
  skill: string;
  /** Only these; absent: every stream that does not want a run of its own. */
  streams?: readonly Stream[];
  /** The time it begins with, and which kinds of times the app can show for it. */
  time: ScheduleTime;
  every: readonly ScheduleTime["every"][];
}

export const STARTS: Readonly<Record<StartKind, Start>> = {
  sessions: {
    file: `${JOBS_FOLDER}/session-analysis.md`,
    name: "Session analysis",
    description: "Reads the sessions that became Done and keeps what they teach",
    task: "Analyse the sessions that are due",
    skill: LEAD_SKILL,
    time: { every: "day", at: "03:00" },
    every: ["day"],
  },
  work: {
    file: `${JOBS_FOLDER}/how-we-work.md`,
    name: "How we work",
    description: "Looks through the sessions of each project for a better way to work, and suggests it",
    task: "Find out how the work in the sessions could go better",
    skill: LEAD_SKILL,
    streams: ["work"],
    time: { every: "week", day: "sun", at: "04:00" },
    every: ["day", "week"],
  },
};

/** A word of a command line, as a shell reads it back. */
const quoted = (word: string): string => (/^[\w.:/@-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);

export interface RunOptions {
  sources?: readonly SourceRef[];
  aim?: Aim;
}

/** The command that begins the run. */
export function startCommand({ streams = [] }: Start, { sources = [], aim }: RunOptions = {}): string {
  const words = [...streams.flatMap((stream) => ["--stream", stream]), ...sources.flatMap(({ kind, id }) => [`--${kind}`, quoted(id)]), ...(aim === undefined ? [] : ["--set", `${AIM_OPTION}=${aim}`])];
  return ["pomade-agents analysis start", ...words].join(" ");
}

/** How a file is named to an agent that works in the workspace: by its path in there, so that it holds on another Mac too. */
export function pathFor(workspace: string, file: string): string {
  const inside = relative(workspace, file);
  return inside.startsWith("..") || isAbsolute(inside) ? file : inside;
}

/** The first message of the agent. `skill`: the path of its `SKILL.md`; `null`: the app has none, and it is only named. */
export function messageFor(start: Start, skill: string | null, options: RunOptions = {}): string {
  const task = options.sources === undefined ? start.task : "Analyse the sources that the command below names";
  return startingMessage(
    `${task}, with the skill \`${start.skill}\`: read \`${skill ?? `${start.skill}/SKILL.md`}\` and follow it.\nBegin the run with this command, as it stands:\n\n    ${startCommand(start, options)}\n\nGive each piece of work it hands out to a fresh sub-agent, and end the run when nothing is left.`,
  );
}

/** A time as the `schedule` of a job, in the form Runner writes. */
export function scheduleLines(time: ScheduleTime): string {
  const parsed = parseSchedule(time.every === "day" ? { daily: { at: time.at } } : { weekly: { days: [time.day], at: time.at } }, { resolution: "time" });
  if (!parsed.ok) throw new Error(`${JSON.stringify(time)} is no schedule: ${parsed.errors.map(({ message }) => message).join("; ")}`);
  return formatSchedule("schedule", parsed.schedule).trimEnd();
}

/** A new job, a Markdown file of Runner's. */
export const jobText = (start: Start, skill: string | null, { on = false, time = start.time }: { on?: boolean; time?: ScheduleTime } = {}): string => `---
kind: agent
name: ${start.name}
description: ${start.description}
enabled: ${on}
folder: .
agent: ${FIRST_AGENT}
mode: ${FIRST_MODE}
${scheduleLines(time)}
missed: run-on-wake
---

${messageFor(start, skill)}
`;
