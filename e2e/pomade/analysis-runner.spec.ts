// The Runner jobs of the analysis with the real Runner app in the same real Pomade: it takes both files as this app writes them, plans the time
// that is set, starts the run at that time in a terminal of its own, and what is changed in Runner is what this app says of the schedule.
// `RUNNER_DIST` names a built Runner.

import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, type FrameLocator } from "@playwright/test";
import type { HostClient } from "pomade-kit/sdk";

import { RUNNER_DIST, RUNNER_ID, commandsOnPath, startRunner, type Runner } from "../../harness/runner.ts";
import { ANALYSIS_LIST_METHOD, type AnalysisList, type NextAnswer, type RunStarted } from "../../src/shared/analysis-runs.ts";
import { ANALYSIS_RUN_METHOD, ANALYSIS_SCHEDULE_METHOD, ANALYSIS_SET_SCHEDULE_METHOD, type AnalysisSchedule, type SetScheduleParams } from "../../src/shared/analysis-starting.ts";
import { SESSIONS_LIST_METHOD, isSessionsAnswer, type Session } from "../../src/shared/sessions.ts";
import { Desk } from "./desk.ts";
import { appClient } from "./pomade.ts";

const SAID = "Every question of the quiz should be read aloud before the answers show, because Nora learns by ear and not by eye.";
const JOBS = "Apps/pomade-runner/jobs";

/** Runner's `runs.list`, as far as it is looked at. */
interface RunsReport {
  jobs: { job: string; next: number | null }[];
}

test.describe.configure({ mode: "serial" });

test.describe("the analysis' jobs in Runner", () => {
  // eslint-disable-next-line playwright/no-skipped-test -- it needs a build of another app
  test.skip(RUNNER_DIST === undefined, "RUNNER_DIST names no built Runner");
  let desk: Desk;
  let runner: Runner | undefined;
  /** Runner's own window onto Pomade. */
  let asRunner: HostClient | undefined;

  const schedule = async (): Promise<AnalysisSchedule> => (await desk.call(ANALYSIS_SCHEDULE_METHOD, {})) as AnalysisSchedule;
  const set = async (params: SetScheduleParams): Promise<AnalysisSchedule> => (await desk.call(ANALYSIS_SET_SCHEDULE_METHOD, params)) as AnalysisSchedule;
  const list = async (): Promise<AnalysisList> => (await desk.call(ANALYSIS_LIST_METHOD, {})) as AnalysisList;
  const runnerSays = async (...args: string[]): Promise<string> => {
    const { code, stdout, stderr } = (await runner?.command(...args)) ?? { code: -1, stdout: "", stderr: "Runner does not run" };
    expect({ code, stderr }, args.join(" ")).toEqual({ code: 0, stderr: "" });
    return stdout;
  };
  /** When Runner starts each job next, as it says itself. */
  const planned = async (): Promise<Record<string, string>> => {
    const { jobs } = (await asRunner?.apps.call(RUNNER_ID, "runs.list", {})) as unknown as RunsReport;
    return Object.fromEntries(jobs.flatMap(({ job, next }) => (next === null ? [] : [[job, new Date(next).toISOString()]])));
  };

  test.beforeAll(async () => {
    desk = await Desk.open({
      claude: true,
      commands: true,
      apps: [RUNNER_DIST ?? ""],
      seed: async (sandbox) => {
        await mkdir(join(sandbox.workspace, "Knowledge"), { recursive: true });
        await commandsOnPath(sandbox, join(sandbox.root, "pomade-home"));
      },
    });
    runner = await startRunner(desk.sandbox, desk.pomadeHome ?? "");
    asRunner = await appClient(desk.sandbox, RUNNER_ID);
    await desk.goTo("alpha");
  });

  test.afterAll(async () => {
    asRunner?.close();
    await runner?.stop();
    await desk?.close();
  });

  test("Runner takes both job files, shows them on and off, and plans the times that are set", async () => {
    await mkdir(join(desk.sandbox.workspace, "Apps/pomade-runner"), { recursive: true });
    expect(await schedule()).toMatchObject({ noRunner: null, sessions: { exists: false, on: false }, work: { exists: false, on: false } });
    await set({ what: "sessions", on: true });
    await set({ what: "work", on: true, time: { every: "week", day: "fri", at: "18:15" } });
    expect(await runnerSays("check")).not.toMatch(/Fix:/);
    await expect.poll(() => runnerSays("list")).toMatch(/Session analysis[\s\S]*3:00/);
    const { next } = await list();
    await expect.poll(planned).toEqual({ "session-analysis": next.sessions, "how-we-work": next.work });
    await set({ what: "work", on: false });
    await expect.poll(async () => Object.keys(await planned())).toEqual(["session-analysis"]);
  });

  test("what is changed in Runner is what the app says", async () => {
    await runnerSays("disable", "session-analysis");
    await expect.poll(async () => (await schedule()).sessions).toMatchObject({ on: false, time: { every: "day", at: "03:00" }, next: null });
    await runnerSays("enable", "how-we-work");
    await expect.poll(async () => (await schedule()).work).toMatchObject({ on: true, time: { every: "week", day: "fri", at: "18:15" } });

    // Another time and Enabled again, in the form of Runner's tab.
    const before = await readFile(join(desk.sandbox.workspace, JOBS, "session-analysis.md"), "utf8");
    await asRunner?.tabs.openApp({ route: "edit/session-analysis" });
    const form: FrameLocator = desk.page.frameLocator(`[data-testid="app-frame-${RUNNER_ID}"]`);
    await expect(form.getByTestId("form-title")).toHaveText("Jobs / Session analysis");
    await form.getByTestId("schedule-times").getByRole("textbox").first().fill("5:45");
    await form.getByTestId("form-enabled").click();
    await form.getByTestId("form-save").click();
    await expect.poll(async () => (await schedule()).sessions, { timeout: 10_000 }).toMatchObject({ on: true, time: { every: "day", at: "05:45" } });
    const after = await readFile(join(desk.sandbox.workspace, JOBS, "session-analysis.md"), "utf8");
    expect(after.split("\n---\n")[1]).toBe(before.split("\n---\n")[1]);
  });

  test("at its time Runner starts the run in a terminal of its own; the agent leads it, and its session is a Job", async () => {
    test.setTimeout(180_000);
    const talk = await desk.beginAndRest(SAID);
    await desk.setStatus(talk.id, "done");
    await expect.poll(async () => (await list()).totals.waiting, { timeout: 20_000 }).toBe(1);

    // The next minute, or the one after it when that one is too near.
    const at = new Date(Date.now() + 75_000);
    const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
    await set({ what: "sessions", time: { every: "day", at: time } });
    let started: Session | undefined;
    await expect
      .poll(async () => {
        const answer = await desk.call(SESSIONS_LIST_METHOD, {});
        started = isSessionsAnswer(answer) ? answer.sessions.find(({ kind, summary, record }) => kind === "job" && summary.firstMessage !== null && record?.startedByRunner !== undefined) : undefined;
        return started !== undefined;
      }, { message: runner?.output() ?? "", timeout: 100_000 })
      .toBe(true);
    const { id = "", summary, record } = started ?? {};
    expect(record).toMatchObject({ startedByRunner: { job: "Session analysis" } });
    expect(summary?.firstMessage?.text).toMatch(/^\[pomade-agents\] context \(not the user\): an analysis of sessions\n/);
    await expect(desk.call(ANALYSIS_RUN_METHOD, {})).rejects.toThrow("Runner is running this analysis already");

    const told = async <T>(args: string): Promise<T> => {
      const run = await desk.runs(id, `pomade-agents ${args}`);
      expect(run, args).toMatchObject({ code: 0, stderr: "" });
      return JSON.parse(run.stdout) as T;
    };
    const { run, waiting } = await told<RunStarted>("analysis start");
    expect(waiting).toBe(1);
    for (;;) {
      const { assignment } = await told<NextAnswer>(`analysis next --run ${run}`);
      if (assignment === null) break;
      await told(`analysis fail --work ${assignment.work} --reason "a stand-in"`);
    }
    await told(`analysis end --run ${run}`);
    // The turn is over: Runner ends the agent, and the run is done.
    await desk.order(id, "done");
    await expect.poll(() => runnerSays("history", "session-analysis"), { timeout: 30_000 }).toContain("done");
    expect(await list()).toMatchObject({ lastRun: { run, session: id, endedHow: "ended" }, running: [] });
    await expect.poll(async () => (await desk.session(id))?.live).toBe("closed");
  });
});
