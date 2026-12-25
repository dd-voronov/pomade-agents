// A Runner job's file: what is read of it, and that a change touches nothing but what it names, also while Runner writes.

import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { startsAnalysis } from "../../../shared/analysis-starting.ts";
import { changeJobFile, makeJobFile, readJob, withChange } from "./job-file.ts";
import { STARTS, jobText, messageFor, pathFor, startCommand } from "./starts.ts";

const { sessions, work } = STARTS;
const job = (fields: string, body = "Mine."): string => `---\nkind: agent\nname: Mine\nagent: claude-pm\n${fields}---\n\n${body}\n`;

describe("the text of a new job", () => {
  it("is off, at 03:00 every night, or on Sundays, and begins with the words its session is known by", () => {
    expect(readJob(jobText(sessions, "a/SKILL.md"), sessions)).toMatchObject({ name: "Session analysis", on: false, time: { every: "day", at: "03:00" }, words: "daily at 3:00", agent: "claude", mode: "normal" });
    expect(readJob(jobText(work, null), work)).toMatchObject({ name: "How we work", on: false, time: { every: "week", day: "sun", at: "04:00" } });
    expect(startsAnalysis(jobText(sessions, null).split("\n---\n")[1])).toBe(true);
  });

  it("names the skill by its path and the command to begin with", () => {
    expect(messageFor(sessions, "Knowledge/x/SKILL.md")).toContain("read `Knowledge/x/SKILL.md` and follow it");
    expect(startCommand(sessions)).toBe("pomade-agents analysis start");
    expect(startCommand(sessions, { sources: [{ kind: "session", id: "s-1" }, { kind: "document", id: "it's a.md" }] })).toBe("pomade-agents analysis start --session s-1 --document 'it'\\''s a.md'");
    expect(startCommand(work, { aim: "tokens" })).toBe("pomade-agents analysis start --stream work --set optimiseFor=tokens");
    expect([pathFor("/ws", "/ws/Knowledge/a.md"), pathFor("/ws", "/apps/a.md")]).toEqual(["Knowledge/a.md", "/apps/a.md"]);
  });
});

describe("what a job says", () => {
  it.each<[string, string, unknown]>([
    ["no enabled is on", "schedule:\n  daily:\n    at: 3:00\n", { on: true, time: { every: "day", at: "03:00" }, starts: true }],
    ["two times a day", 'enabled: true\nschedule:\n  daily:\n    at: ["13:00", "20:00"]\n', { time: null, words: "daily at 13:00 and 20:00", starts: true }],
    ["every other day", "schedule:\n  daily: { every: 2, at: 3:00 }\n  start: 2026-11-01\n", { time: null, starts: true }],
    ["one day a week, for one that is daily only", "schedule:\n  weekly: { days: [mon], at: 3:00 }\n", { time: null, words: "every Mon at 3:00" }],
    ["by hand", "", { time: null, starts: false, words: "only by hand, in Runner" }],
    ["after another job", "after: backup\n", { time: null, starts: true, words: "after another job, as set in Runner" }],
    ["two triggers", "after: backup\nschedule:\n  daily: { at: 3:00 }\n", { time: null, starts: false }],
    ["a schedule Runner cannot read", "schedule:\n  daily: { at: 27:00 }\n", { time: null, starts: false, words: expect.stringContaining("cannot be read") }],
  ])("%s", (_, fields, expected) => {
    expect(readJob(job(fields), sessions)).toMatchObject(expected as object);
  });

  it.each([
    ["Mine.\n", /does not begin with a block/],
    [job("schedule: [\n"), /not valid YAML/],
    ["---\nkind: script\nname: x\n---\n", /not the job of an agent/],
    [job("enabled: soon\n"), /neither true nor false/],
  ])("is refused when it cannot be understood: %j", (text, problem) => {
    expect(() => readJob(text, sessions)).toThrow(problem);
  });
});

describe("a change", () => {
  const FULL = '# mine\nenabled: false # not yet\nworth-until: 09:00\nschedule: # twice\n  daily:\n    at: ["13:00", "20:00"]\nmissed: skip\n';

  it("of the switch leaves every other byte, a schedule of another form too", () => {
    expect(withChange(job(FULL), { on: true }, sessions)).toBe(job(FULL.replace("enabled: false", "enabled: true")));
    expect(withChange(job(FULL).replaceAll("\n", "\r\n"), { on: true }, sessions)).toBe(job(FULL.replace("enabled: false", "enabled: true")).replaceAll("\n", "\r\n"));
    expect(withChange(job(FULL), { on: false }, sessions)).toBe(job(FULL));
  });

  it("of the time takes the place of any trigger, and leaves the rest", () => {
    const text = withChange(job(FULL), { time: { every: "day", at: "04:30" } }, sessions);
    expect(readJob(text, sessions)).toMatchObject({ on: false, time: { every: "day", at: "04:30" } });
    for (const kept of ["# mine\n", "enabled: false # not yet\n", "worth-until: 09:00\n", "missed: skip\n", "\nMine.\n"]) expect(text).toContain(kept);
    expect(readJob(withChange(job("after: backup\n"), { time: { every: "week", day: "fri", at: "04:30" } }, work), work)).toMatchObject({ time: { every: "week", day: "fri", at: "04:30" }, starts: true });
  });

  it("to on is refused where nothing starts the job", () => {
    expect(() => withChange(job("enabled: false\n"), { on: true }, sessions)).toThrow("set a time too");
    expect(readJob(withChange(job("enabled: false\n"), { on: true, time: { every: "day", at: "03:00" } }, sessions), sessions)).toMatchObject({ on: true, starts: true });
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
    await changeJobFile(path, sessions, { on: true }, text);
    expect(await readFile(path, "utf8")).toBe(text().replace("enabled: false", "enabled: true"));
    expect(await readdir(join(folder, "jobs"))).toEqual(["a.md"]);
  });

  it("that is a link stays one", async () => {
    await mkdir(join(folder, "jobs"));
    await writeFile(join(folder, "real.md"), text());
    await symlink("../real.md", path);
    await changeJobFile(path, sessions, { on: true }, text);
    expect(await readFile(join(folder, "real.md"), "utf8")).toContain("enabled: true");
    await writeFile(join(folder, "real.md"), "through the link");
    expect(await readFile(path, "utf8")).toBe("through the link");
  });

  it("written by Runner at the same moment has both changes in the end", async () => {
    await makeJobFile(path, text());
    const changing = changeJobFile(path, sessions, { on: true }, text);
    // Runner read it before the change, and writes what it made of that a little after.
    setTimeout(() => void writeFile(path, text().replace("missed: run-on-wake", "missed: skip")), 60);
    await changing;
    const now = await readFile(path, "utf8");
    expect([now.includes("enabled: true"), now.includes("missed: skip")]).toEqual([true, true]);
  });

  it("that cannot be understood stays as it is", async () => {
    await makeJobFile(path, "mine");
    await expect(changeJobFile(path, sessions, { on: true }, text)).rejects.toThrow("does not begin with a block");
    expect(await readFile(path, "utf8")).toBe("mine");
  });
});
