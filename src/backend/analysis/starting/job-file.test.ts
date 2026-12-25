// A Runner job's file: what is read of it, and that a change touches nothing but what it names, also while Runner writes.

import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { startsAnalysis, type ScheduleFields } from "../../../shared/analysis-starting.ts";
import { changeJobFile, fieldsOf, makeJobFile, readJob, withChange, type Job } from "./job-file.ts";
import { STARTS, jobText, messageFor, pathFor, scheduleOf, startCommand } from "./starts.ts";

const { sessions, work } = STARTS;
const job = (fields: string, body = "Mine."): string => `---\nkind: agent\nname: Mine\nagent: claude-pm\n${fields}---\n\n${body}\n`;
/** The schedule a job is told with; `null`: one that cannot be set here, or none. */
const told = ({ schedule, settable }: Job): ScheduleFields | null => (schedule !== null && settable ? fieldsOf(schedule) : null);

describe("the text of a new job", () => {
  it("is off, at 03:00 every night, or on Sundays, and begins with the words its session is known by", () => {
    expect(readJob(jobText(sessions, "a/SKILL.md"))).toMatchObject({ name: "Session analysis", on: false, settable: true, words: "daily at 3:00", agent: "claude", mode: "normal" });
    expect(readJob(jobText(work, null))).toMatchObject({ name: "How we work", on: false, settable: true, words: "every Sun at 4:00" });
    expect(startsAnalysis(jobText(sessions, null).split("\n---\n")[1])).toBe(true);
  });

  it("names the skill by its path and the command to begin with", () => {
    expect(messageFor(sessions, "Knowledge/x/SKILL.md")).toContain("read `Knowledge/x/SKILL.md` and follow it");
    expect(startCommand(sessions)).toBe("pomade-agents analysis start");
    expect(startCommand(sessions, { sources: [{ kind: "session", id: "s-1" }, { kind: "document", id: "it's a.md" }] })).toBe("pomade-agents analysis start --session s-1 --document 'it'\\''s a.md'");
    expect(startCommand(work, { aim: "tokens" })).toBe("pomade-agents analysis start --stream work --set optimiseFor=tokens");
    expect(startCommand(sessions, { limit: "all" })).toBe("pomade-agents analysis start --limit all");
    expect([pathFor("/ws", "/ws/Knowledge/a.md"), pathFor("/ws", "/apps/a.md")]).toEqual(["Knowledge/a.md", "/apps/a.md"]);
  });
});

describe("what a job says", () => {
  it.each<[string, string, ScheduleFields | null, object]>([
    ["no enabled is on", "schedule:\n  daily:\n    at: 03:00\n", { daily: { at: "3:00" } }, { on: true, starts: true }],
    ["two times a day", 'enabled: true\nschedule:\n  daily:\n    at: ["13:00", "20:00"]\n', { daily: { at: ["13:00", "20:00"] } }, { words: "daily at 13:00 and 20:00", starts: true }],
    ["every other day", "schedule:\n  daily: { every: 2, at: 3:00 }\n  start: 2026-11-01\n", null, { starts: true, words: expect.stringContaining("every 2 days") }],
    ["until a day", "schedule:\n  daily: { at: 3:00 }\n  end: 2027-11-01\n", null, { starts: true }],
    ["in some months", "schedule:\n  monthly: { days: [1], months: [jan], at: 3:00 }\n", null, { starts: true }],
    ["once", "schedule:\n  once: 2027-01-01 3:00\n", null, { starts: true }],
    ["without a pause", "schedule:\n  always: true\n", null, { starts: true }],
    ["by hand", "", null, { starts: false, words: "only by hand, in Runner" }],
    ["after another job", "after: backup\n", null, { starts: true, words: "after another job, as set in Runner" }],
    ["two triggers", "after: backup\nschedule:\n  daily: { at: 3:00 }\n", null, { starts: false }],
    ["a schedule Runner cannot read", "schedule:\n  daily: { at: 27:00 }\n", null, { starts: false, words: expect.stringContaining("cannot be read") }],
  ])("%s", (_, fields, schedule, expected) => {
    const read = readJob(job(fields));
    expect(read).toMatchObject(expected);
    expect(told(read)).toEqual(schedule);
  });

  it.each([
    ["Mine.\n", /does not begin with a block/],
    [job("schedule: [\n"), /not valid YAML/],
    ["---\nkind: script\nname: x\n---\n", /not the job of an agent/],
    [job("enabled: soon\n"), /neither true nor false/],
  ])("is refused when it cannot be understood: %j", (text, problem) => {
    expect(() => readJob(text)).toThrow(problem);
  });
});

describe("a change", () => {
  const FULL = '# mine\nenabled: false # not yet\nworth-until: 09:00\nschedule: # twice\n  daily:\n    at: ["13:00", "20:00"]\nmissed: skip\n';

  it("of the switch leaves every other byte, a schedule of another form too", () => {
    expect(withChange(job(FULL), { on: true })).toBe(job(FULL.replace("enabled: false", "enabled: true")));
    expect(withChange(job(FULL).replaceAll("\n", "\r\n"), { on: true })).toBe(job(FULL.replace("enabled: false", "enabled: true")).replaceAll("\n", "\r\n"));
    expect(withChange(job(FULL), { on: false })).toBe(job(FULL));
  });

  it("of the schedule takes the place of any trigger, and leaves the rest", () => {
    const text = withChange(job(FULL), { schedule: scheduleOf({ daily: { at: "4:30" } }) });
    expect(text).toBe(job('# mine\nenabled: false # not yet\nworth-until: 09:00\nschedule:\n  daily: { at: 4:30 }\nmissed: skip\n'));
    expect(told(readJob(withChange(job("after: backup\n"), { schedule: scheduleOf({ weekly: { days: ["fri"], at: "4:30" } }) })))).toEqual({ weekly: { days: ["fri"], at: "4:30" } });
    // The same one written another way is no change.
    expect(withChange(job(FULL), { schedule: scheduleOf({ daily: { at: ["20:00", "13:00"] } }) })).toBe(job(FULL));
  });

  // What Runner's form can make.
  it.each<[ScheduleFields, string]>([
    [{ every: { minutes: 30 } }, "every 30 min"],
    [{ every: { hours: 2, from: "9:00", to: "19:00" }, only: "weekdays" }, "every 2 hours on weekdays, 9:00–19:00"],
    [{ daily: { at: "9:00" }, only: "weekends" }, "weekends at 9:00"],
    [{ daily: { at: ["9:00", "13:00", "21:30"] } }, "daily at 9:00, 13:00 and 21:30"],
    [{ weekly: { days: ["mon", "thu"], at: ["9:00", "18:00"] } }, "every Mon and Thu at 9:00 and 18:00"],
    [{ monthly: { days: [1, 15, "last"], at: "9:00" } }, "monthly on the 1st, 15th and the last day at 9:00"],
    [{ monthly: { days: ["first mon", "last fri"], at: "9:00" } }, "monthly on the first Monday and the last Friday at 9:00"],
  ])("takes %j, and tells it again", (schedule, words) => {
    const read = readJob(withChange(job(FULL), { on: true, schedule: scheduleOf(schedule) }));
    expect([told(read), read.words, read.on]).toEqual([schedule, words, true]);
  });

  it.each<[ScheduleFields, string]>([
    [{ once: "2027-01-01 3:00" }, "schedule.once: it does not repeat"],
    [{ always: true }, "schedule.always: it does not repeat"],
    [{ daily: { every: 2, at: "3:00" }, start: "2026-11-01" }, "schedule.daily.every: only every day"],
    [{ monthly: { days: [1], months: ["jan"], at: "3:00" } }, "schedule.monthly.months"],
    [{ monthly: { days: ["fifth mon"], at: "3:00" } }, "schedule.monthly.days: a fifth weekday"],
    [{ weekly: { days: [], at: "3:00" } }, "schedule.weekly.days"],
    [{ daily: {} }, "schedule.daily.at: required"],
    [{}, "schedule: no schedule shape"],
  ])("does not take %j", (schedule, problem) => {
    expect(() => scheduleOf(schedule)).toThrow(problem);
  });

  it("to on is refused where nothing starts the job", () => {
    expect(() => withChange(job("enabled: false\n"), { on: true })).toThrow("set a schedule too");
    expect(readJob(withChange(job("enabled: false\n"), { on: true, schedule: sessions.schedule }))).toMatchObject({ on: true, starts: true });
  });
});

describe("the file", () => {
  let folder: string;
  let path: string;
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "pa-job-"));
    path = join(folder, "jobs/a.md");
  });
  afterEach(() => rm(folder, { recursive: true, force: true }));
  const text = (): string => jobText(sessions, null);

  it("is made once, and changed in place; nothing else is left beside it", async () => {
    expect([await makeJobFile(path, "mine"), await makeJobFile(path, "other"), await readFile(path, "utf8")]).toEqual([true, false, "mine"]);
    await rm(path);
    await changeJobFile(path, { on: true }, text);
    expect(await readFile(path, "utf8")).toBe(text().replace("enabled: false", "enabled: true"));
    expect(await readdir(join(folder, "jobs"))).toEqual(["a.md"]);
  });

  it("that is a link stays one", async () => {
    await mkdir(join(folder, "jobs"));
    await writeFile(join(folder, "real.md"), text());
    await symlink("../real.md", path);
    await changeJobFile(path, { on: true }, text);
    expect(await readFile(join(folder, "real.md"), "utf8")).toContain("enabled: true");
    await writeFile(join(folder, "real.md"), "through the link");
    expect(await readFile(path, "utf8")).toBe("through the link");
  });

  it("written by Runner at the same moment has both changes in the end", async () => {
    await makeJobFile(path, text());
    const changing = changeJobFile(path, { on: true }, text);
    // Runner read it before the change, and writes what it made of that a little after.
    setTimeout(() => void writeFile(path, text().replace("missed: run-on-wake", "missed: skip")), 60);
    await changing;
    const now = await readFile(path, "utf8");
    expect([now.includes("enabled: true"), now.includes("missed: skip")]).toEqual([true, true]);
  });

  it("that cannot be understood stays as it is", async () => {
    await makeJobFile(path, "mine");
    await expect(changeJobFile(path, { on: true }, text)).rejects.toThrow("does not begin with a block");
    expect(await readFile(path, "utf8")).toBe("mine");
  });
});
