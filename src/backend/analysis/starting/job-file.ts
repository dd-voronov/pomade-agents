// A Runner job's file as the app reads and changes it. The file is the truth, and Runner's and the user's as much as the app's: only `enabled` and
// the trigger are changed, every other byte stays, and a file that cannot be understood is told of and left as it is.
//
// Runner writes it too (its own switch, its form), through a file put in its place, and there is no lock the two share. So a change is worked out from the
// file as it is, put in place only while the file is still that one, and looked at again a moment later: when a write that was under way took it
// back, it is made once more on what is there then.

import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

import { removeField, setField, setKeyLines, splitFrontmatter, type FieldWriteResult } from "pomade-kit/frontmatter";
import { describeSchedule, parseSchedule, type Schedule } from "pomade-kit/schedule";
import { isMap, parseDocument } from "yaml";

import type { ScheduleTime } from "../../../shared/analysis-starting.ts";
import { FIRST_MODE, scheduleLines, type Start } from "./starts.ts";

/** How long after a write it is looked at again. */
const LOOK_AGAIN_MS = 200;
const TRIES = 5;

export interface Job {
  name: string;
  on: boolean;
  /** `null`: another trigger, or a schedule the app has no place for. */
  time: ScheduleTime | null;
  words: string;
  /** `null`: it has none, or one that Runner cannot read. */
  schedule: Schedule | null;
  /** Something starts it: a schedule, a hook, another job. */
  starts: boolean;
  agent: string;
  mode: string;
}

/** The file cannot be used, or not as asked; the message is for the user. */
export class JobFileError extends Error {}

const TRIGGERS = ["schedule", "hook", "after"] as const;
const two = (n: number): string => String(n).padStart(2, "0");

function timeOf({ rule, only, start, end }: Schedule, every: Start["every"]): ScheduleTime | null {
  if ((rule.kind !== "daily" && rule.kind !== "weekly") || rule.every !== 1 || only !== null || start !== null || end !== null) return null;
  const [at, ...more] = rule.at;
  if (at === undefined || more.length > 0) return null;
  const time = `${two(at.hour)}:${two(at.minute)}`;
  if (rule.kind === "daily") return every.includes("day") ? { every: "day", at: time } : null;
  const [day, ...others] = rule.days;
  return day === undefined || others.length > 0 || !every.includes("week") ? null : { every: "week", day, at: time };
}

/** What a job's text says. Fails with a `JobFileError` when it is no agent job the app can read. */
export function readJob(text: string, { every }: Pick<Start, "every">): Job {
  const { frontmatter } = splitFrontmatter(text.replaceAll("\r\n", "\n"));
  if (frontmatter === "") throw new JobFileError("it does not begin with a block of fields between two lines ---");
  const doc = parseDocument(frontmatter.replace(/^---\n/, "").replace(/\n---\n*$/, "\n"), { schema: "core", uniqueKeys: true });
  const [error] = doc.errors;
  if (error !== undefined) throw new JobFileError(`its fields are not valid YAML (${error.message.split("\n")[0] ?? ""})`);
  if (!isMap(doc.contents)) throw new JobFileError("it holds no fields");
  const fields = doc.toJS() as Record<string, unknown>;
  const word = (key: string): string | null => {
    const value = fields[key];
    return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
  };
  if (fields.kind !== "agent") throw new JobFileError("it is not the job of an agent (kind: agent)");
  const agent = word("agent");
  if (agent === null) throw new JobFileError("it names no agent");
  const on = fields.enabled ?? true;
  if (typeof on !== "boolean") throw new JobFileError("its enabled is neither true nor false");
  const job = { name: word("name") ?? "", on, agent, mode: word("mode") ?? FIRST_MODE };

  const given = TRIGGERS.filter((key) => fields[key] !== undefined && fields[key] !== null);
  if (given.length === 0) return { ...job, time: null, schedule: null, starts: false, words: "only by hand, in Runner" };
  if (given.length > 1) return { ...job, time: null, schedule: null, starts: false, words: `never: it has ${given.join(" and ")}, and Runner takes only one of them` };
  if (given[0] === "hook") return { ...job, time: null, schedule: null, starts: true, words: "when something happens, as set in Runner" };
  if (given[0] === "after") return { ...job, time: null, schedule: null, starts: true, words: "after another job, as set in Runner" };
  const parsed = parseSchedule(fields.schedule, { resolution: "time" });
  if (!parsed.ok) return { ...job, time: null, schedule: null, starts: false, words: `never: its schedule cannot be read (${parsed.errors.map(({ field, message }) => `${field === "" ? "schedule" : field}: ${message}`).join("; ")})` };
  return { ...job, time: timeOf(parsed.schedule, every), schedule: parsed.schedule, starts: true, words: describeSchedule(parsed.schedule) };
}

export interface JobChange {
  on?: boolean;
  time?: ScheduleTime;
}

const sameTime = (a: ScheduleTime | null, b: ScheduleTime): boolean => a !== null && scheduleLines(a) === scheduleLines(b);
const has = (job: Job, { on, time }: JobChange): boolean => (on === undefined || job.on === on) && (time === undefined || sameTime(job.time, time));

/** The text with the change made, and all else as it was. */
export function withChange(text: string, change: JobChange, start: Pick<Start, "every">): string {
  const job = readJob(text, start);
  let now = text;
  const take = (result: FieldWriteResult): void => {
    if (!result.ok) throw new JobFileError(result.message);
    now = result.text;
  };
  if (change.on !== undefined && change.on !== job.on) take(setField(now, "enabled", change.on));
  if (change.time !== undefined && !sameTime(job.time, change.time)) {
    // A job has one trigger.
    take(removeField(now, "hook"));
    take(removeField(now, "after"));
    take(setKeyLines(now, "schedule", scheduleLines(change.time)));
  }
  const after = readJob(now, start);
  if (!has(after, change)) throw new JobFileError("the change cannot be made in its text; make it in Runner");
  if (change.on === true && !after.starts) throw new JobFileError("nothing starts the job: set a time too");
  return now;
}

export async function textOf(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Runner takes no file whose name begins with a dot for a job. */
const besideOf = (path: string): string => join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);

/** Make the file, unless there is one; false: there is. */
export async function makeJobFile(path: string, text: string): Promise<boolean> {
  await mkdir(dirname(path), { recursive: true });
  const beside = besideOf(path);
  try {
    await writeFile(beside, text);
    await link(beside, path);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw err;
  } finally {
    await rm(beside, { force: true });
  }
}

/** Put `text` in the place of a file that still says `before`; false: it does not. */
async function replaceJobFile(path: string, before: string, text: string): Promise<boolean> {
  const file = await realpath(path);
  const beside = besideOf(file);
  try {
    await writeFile(beside, text);
    if ((await textOf(file)) !== before) return false;
    await rename(beside, file);
    return true;
  } finally {
    await rm(beside, { force: true });
  }
}

/** Make a change in the file at `path`, which is made of `text` when there is none. */
export async function changeJobFile(path: string, start: Pick<Start, "every">, change: JobChange, text: () => string): Promise<void> {
  for (let i = 0; i < TRIES; i += 1) {
    const before = await textOf(path);
    if (before === null) {
      if (!(await makeJobFile(path, withChange(text(), change, start)))) continue;
    } else {
      const after = withChange(before, change, start);
      if (after === before) return;
      if (!(await replaceJobFile(path, before, after))) continue;
    }
    await wait(LOOK_AGAIN_MS);
  }
  const last = await textOf(path);
  if (last === null || !has(readJob(last, start), change)) throw new JobFileError("something else keeps writing it; try again");
}
