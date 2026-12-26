import { describe, expect, it } from "vitest";

import { FIRST_MODELS } from "../../../shared/analysis-models.ts";
import type { AnalysisSchedule, JobSchedule } from "../../../shared/analysis-starting.ts";
import { withSchedule } from "./schedule-shown.ts";

const job = (path: string): JobSchedule => ({ path, exists: true, problem: null, on: false, schedule: { daily: { at: "3:00" } }, words: "daily at 3:00", next: null, agent: "claude", mode: "auto" });
const now: AnalysisSchedule = { noRunner: null, sessions: job("a.md"), sessionsPerRun: 10, work: job("b.md"), aim: "speed", models: FIRST_MODELS, agents: 4, off: null };

describe("a schedule while a change is on its way", () => {
  it("shows the change in the job it is of, and leaves the other", () => {
    expect(withSchedule(now, { what: "work", on: true })).toEqual({ ...now, work: { ...now.work, on: true } });
    const every = { every: { hours: 6 } };
    expect(withSchedule(now, { what: "sessions", schedule: every, sessionsPerRun: "all" })).toEqual({ ...now, sessions: { ...now.sessions, schedule: every }, sessionsPerRun: "all" });
    expect(withSchedule(now, { what: "work", aim: "tokens" })).toEqual({ ...now, aim: "tokens" });
    expect(withSchedule(now, { what: "sessions", models: { review: "sonnet" }, agents: 2 })).toEqual({ ...now, models: { ...FIRST_MODELS, review: "sonnet" }, agents: 2 });
  });
});
