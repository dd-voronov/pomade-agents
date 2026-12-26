// The schedules as the page has them: Runner's files are what counts, whoever wrote them last.

import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { openRecordStore, type RecordStore } from "../../records/record-store.ts";
import { createAnalysisSettings } from "../../settings/analysis-keys.ts";
import { createSchedules, type Schedules } from "./schedules.ts";
import { STARTS } from "./starts.ts";

let workspace: string;
let records: RecordStore;
let schedules: Schedules;
const at = (path: string): string => join(workspace, path);
const FILE = STARTS.sessions.file;
const NOW = new Date("2026-11-21T10:00:00.000Z");

beforeEach(async () => {
  workspace = await realpath(await mkdtemp(join(tmpdir(), "pa-schedules-")));
  await mkdir(at("Apps/pomade-agents"), { recursive: true });
  records = await openRecordStore({ dataDir: at("Apps/pomade-agents"), now: () => NOW, log: () => undefined });
  schedules = createSchedules({
    workspace,
    settings: createAnalysisSettings({ store: records, off: "No workspace.", settingsPath: "Apps/pomade-agents/settings.yaml" }),
    skillPath: (skill) => at(`Knowledge/${skill}/SKILL.md`),
    now: () => NOW,
    log: () => undefined,
  });
});
afterEach(async () => {
  schedules.stop();
  await records.stop();
  await rm(workspace, { recursive: true, force: true });
});
const withRunner = (): Promise<unknown> => mkdir(at("Apps/pomade-runner/jobs"), { recursive: true });

it("tells that there is no Runner, and makes nothing", async () => {
  expect(await schedules.read()).toMatchObject({ noRunner: expect.stringContaining("install Runner"), sessions: { exists: false, on: false, next: null }, sessionsPerRun: 10, aim: "speed" });
  await expect(schedules.set({ what: "sessions", on: true })).rejects.toMatchObject({ code: "not-now" });
  expect(await schedules.definition(true)).toMatchObject({ state: "no-runner" });
  expect(await readdir(at("Apps"))).toEqual(["pomade-agents"]);
  // What a run takes is no matter of Runner's.
  expect(await schedules.set({ what: "sessions", sessionsPerRun: 25 })).toMatchObject({ sessionsPerRun: 25 });
});

it("makes the file when it is switched on, and tells the next run", async () => {
  await withRunner();
  expect(await schedules.read()).toMatchObject({ noRunner: null, sessions: { path: FILE, exists: false, problem: null, on: false, schedule: { daily: { at: "3:00" } }, next: null }, work: { exists: false, schedule: { weekly: { days: ["sun"], at: "4:00" } } }, off: null });
  const set = await schedules.set({ what: "sessions", on: true });
  const next = new Date(NOW);
  next.setDate(next.getDate() + (next.getHours() >= 3 ? 1 : 0));
  next.setHours(3, 0, 0, 0);
  expect(set.sessions).toMatchObject({ exists: true, on: true, next: next.toISOString() });
  expect(await schedules.next()).toEqual({ sessions: next.toISOString(), work: null });
  expect(await readdir(at("Apps/pomade-runner/jobs"))).toEqual(["session-analysis.md"]);
  expect(await schedules.definition(true)).toMatchObject({ state: "there" });
  expect((await schedules.set({ what: "work", on: true, schedule: { every: { hours: 6 } }, aim: "tokens" }))).toMatchObject({ work: { on: true, schedule: { every: { hours: 6 } }, words: "every 6 hours" }, aim: "tokens" });
  await expect(schedules.set({ what: "sessions", schedule: { weekly: { days: ["mon"] } }, sessionsPerRun: 5 })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("schedule.weekly.at: required") });
  expect((await schedules.read()).sessionsPerRun).toBe(10);
  expect(await schedules.set({ what: "sessions", sessionsPerRun: "all" })).toMatchObject({ sessionsPerRun: "all" });
  expect(await readFile(at("Apps/pomade-agents/settings.yaml"), "utf8")).toContain("workAim: tokens");
});

it("follows the file as the user changed it in Runner, and leaves one that cannot be set here until another is set", async () => {
  await withRunner();
  const heard = vi.fn();
  schedules.onChange(heard);
  await schedules.set({ what: "sessions", on: true });
  const theirs = (await readFile(at(FILE), "utf8")).replace(/ {2}daily:.*(\n {4}.*)*/, "  weekly: { every: 2, days: [mon, wed], at: 6:30 }\n  start: 2026-11-02").replace("agent: claude", "agent: claude-pm");
  await vi.waitFor(() => expect(heard).toHaveBeenCalled());
  heard.mockClear();
  // A watcher that has only just begun may miss the first write.
  await vi.waitFor(
    async () => {
      await writeFile(at(FILE), theirs);
      await vi.waitFor(() => expect(heard).toHaveBeenCalled(), { timeout: 1000, interval: 20 });
    },
    { timeout: 10_000, interval: 20 },
  );
  expect((await schedules.read()).sessions).toMatchObject({ on: true, schedule: null, words: expect.stringContaining("Mon and Wed"), agent: "claude-pm", next: expect.any(String) });
  await schedules.set({ what: "sessions", on: false });
  expect(await readFile(at(FILE), "utf8")).toBe(theirs.replace("enabled: true", "enabled: false"));
  expect((await schedules.set({ what: "sessions", schedule: { daily: { at: "2:00" } } })).sessions).toMatchObject({ on: false, schedule: { daily: { at: "2:00" } }, agent: "claude-pm" });
});

it("tells of a file it cannot read, and does not touch it nor the settings", async () => {
  await withRunner();
  await writeFile(at(FILE), "---\nkind: [\n---\n");
  expect((await schedules.read()).sessions).toMatchObject({ exists: true, on: false, schedule: null, next: null, problem: expect.stringContaining(`${FILE} cannot be used: its fields are not valid YAML`) });
  await expect(schedules.set({ what: "sessions", on: true, sessionsPerRun: 5 })).rejects.toThrow("cannot be used");
  expect(await readFile(at(FILE), "utf8")).toBe("---\nkind: [\n---\n");
  expect((await schedules.read()).sessionsPerRun).toBe(10);
  expect(await schedules.job("sessions")).toBeNull();
});
