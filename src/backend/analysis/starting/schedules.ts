// The schedules by which Runner starts an analysis: what each job's file says now, and the changes the user makes here. Nothing of them is kept
// by the app: the file is read anew each time, whoever changed it. How many sessions a run takes and what "how we work" optimises for are the
// app's own settings and hold for every run, also one that is started by hand.

import { watch, type FSWatcher } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, join } from "node:path";

import { nextOccurrence } from "pomade-kit/schedule";

import type { JobAnswer } from "../../../shared/analysis-runs.ts";
import { START_KINDS, type AnalysisSchedule, type JobSchedule, type NextRuns, type SetScheduleParams, type StartKind } from "../../../shared/analysis-starting.ts";
import type { AnalysisSettings } from "../../settings/analysis-keys.ts";
import { RunError } from "../runs/runs.ts";
import { JobFileError, changeJobFile, fieldsOf, makeJobFile, readJob, textOf, type Job } from "./job-file.ts";
import { JOBS_FOLDER, RUNNER_FOLDER, STARTS, jobText, pathFor, scheduleOf } from "./starts.ts";

const NO_RUNNER = `Runner has no folder in this workspace (${RUNNER_FOLDER}), so nothing can start by a schedule: install Runner and open it once.`;
/** Runner puts a file in place in more than one step. */
const SETTLE_MS = 150;

export interface SchedulesOptions {
  workspace: string;
  settings: AnalysisSettings;
  /** The lead's `SKILL.md`, absolute; `null`: the app has none. */
  skillPath: (skill: string) => string | null;
  now: () => Date;
  log: (line: string) => void;
}

export interface Schedules {
  read(): Promise<AnalysisSchedule>;
  set(params: SetScheduleParams): Promise<AnalysisSchedule>;
  next(): Promise<NextRuns>;
  /** The job of a start; `null`: there is none, or its file cannot be used. */
  job(what: StartKind): Promise<Job | null>;
  /** The skill's path as an agent in the workspace is told it. */
  skillFor(what: StartKind): string | null;
  /** The file of the session analysis: shown, or made where there is none, switched off. */
  definition(write: boolean): Promise<JobAnswer>;
  /** A job's file or a setting of the runs changed. */
  onChange(listener: () => void): () => void;
  stop(): void;
}

export function createSchedules({ workspace, settings, skillPath, now, log }: SchedulesOptions): Schedules {
  const listeners = new Set<() => void>();
  const files = new Set(START_KINDS.map((what) => basename(STARTS[what].file)));
  let watcher: FSWatcher | null = null;
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  const changed = (): void => {
    timer ??= setTimeout(() => {
      timer = null;
      for (const listener of listeners) listener();
    }, SETTLE_MS);
  };
  const unwatch = (): void => {
    watcher?.close();
    watcher = null;
  };
  /** Runner's folder may come later, so each read sees to it. */
  const watchJobs = (): void => {
    if (watcher !== null || stopped) return;
    try {
      const made = watch(join(workspace, JOBS_FOLDER), (event, name) => {
        if (name === null || files.has(name)) changed();
        // The folder itself went, or another took its place.
        else if (event === "rename" && name === basename(JOBS_FOLDER)) {
          unwatch();
          changed();
        }
      });
      made.on("error", unwatch);
      watcher = made;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") log(`analysis: the folder of Runner's jobs is not watched: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const unlisten = settings.onChange(changed);

  const hasRunner = (): Promise<boolean> => stat(join(workspace, RUNNER_FOLDER)).then((found) => found.isDirectory(), () => false);
  const skillFor = (what: StartKind): string | null => {
    const path = skillPath(STARTS[what].skill);
    return path === null ? null : pathFor(workspace, path);
  };
  const pathOf = (what: StartKind): string => join(workspace, STARTS[what].file);
  const firstText = (what: StartKind): string => jobText(STARTS[what], skillFor(what));

  const look = async (what: StartKind): Promise<{ exists: boolean; job: Job; problem: string | null }> => {
    const start = STARTS[what];
    const first = readJob(firstText(what));
    let exists = true;
    try {
      const text = await textOf(pathOf(what));
      exists = text !== null;
      return { exists, job: text === null ? first : readJob(text), problem: null };
    } catch (err) {
      return { exists, job: { ...first, on: false, schedule: null, settable: false, starts: false, words: "not known" }, problem: `${start.file} cannot be used: ${err instanceof Error ? err.message : String(err)}. Mend it in Runner, or delete it.` };
    }
  };
  const nextOf = ({ on, schedule }: Job): string | null => (on && schedule !== null ? (nextOccurrence(schedule, now())?.toISOString() ?? null) : null);

  const told = async (what: StartKind, runner: boolean): Promise<JobSchedule> => {
    const { exists, job, problem } = await look(what);
    return { path: STARTS[what].file, exists, problem, on: job.on, schedule: job.schedule !== null && job.settable ? fieldsOf(job.schedule) : null, words: job.words, next: runner ? nextOf(job) : null, agent: job.agent, mode: job.mode };
  };

  const read = async (): Promise<AnalysisSchedule> => {
    watchJobs();
    const runner = await hasRunner();
    const [sessions, work] = await Promise.all([told("sessions", runner), told("work", runner)]);
    const { sessionsPerRun, aim, off } = settings.read();
    return { noRunner: runner ? null : NO_RUNNER, sessions, sessionsPerRun, work, aim, off };
  };

  return {
    read,
    skillFor,

    async set({ what, on, schedule: fields, sessionsPerRun, aim }) {
      const start = STARTS[what];
      const schedule = fields === undefined ? undefined : scheduleOf(fields);
      const ofFile = on !== undefined || schedule !== undefined;
      if (ofFile) {
        if (!(await hasRunner())) throw new RunError("not-now", NO_RUNNER);
        const { problem } = await look(what);
        if (problem !== null) throw new RunError("not-now", problem);
      }
      if (sessionsPerRun !== undefined || aim !== undefined) await settings.set({ ...(sessionsPerRun === undefined ? {} : { sessionsPerRun }), ...(aim === undefined ? {} : { aim }) });
      if (ofFile) {
        try {
          await changeJobFile(pathOf(what), { ...(on === undefined ? {} : { on }), ...(schedule === undefined ? {} : { schedule }) }, () => firstText(what));
        } catch (err) {
          if (err instanceof JobFileError) throw new RunError("not-now", `${start.file} was not changed: ${err.message}`);
          throw err;
        }
      }
      changed();
      return read();
    },

    async next() {
      watchJobs();
      const runner = await hasRunner();
      const [sessions, work] = await Promise.all(START_KINDS.map(async (what) => (runner ? nextOf((await look(what)).job) : null)));
      return { sessions: sessions ?? null, work: work ?? null };
    },

    async job(what) {
      const { exists, job, problem } = await look(what);
      return exists && problem === null ? job : null;
    },

    async definition(write) {
      const { file } = STARTS.sessions;
      const answer = (state: JobAnswer["state"]): JobAnswer => ({ text: firstText("sessions"), path: file, state });
      if (!write) return answer("shown");
      if (!(await hasRunner())) return answer("no-runner");
      return answer((await makeJobFile(join(workspace, file), firstText("sessions"))) ? "written" : "there");
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      stopped = true;
      unlisten();
      unwatch();
      if (timer !== null) clearTimeout(timer);
    },
  };
}
