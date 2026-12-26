// What the methods that start an analysis take and refuse.

import { expect, it } from "vitest";

import { analysisStartingHandlers, type AnalysisStarting } from "./analysis-starting-api.ts";

const echo = new Proxy({}, { get: (_, name) => (...given: unknown[]) => [name, ...given] });
const starting = { service: echo, runNow: echo, leads: echo, schedules: echo } as unknown as AnalysisStarting;
const call = async (method: string, params?: unknown, from: AnalysisStarting | null = starting): Promise<unknown> => analysisStartingHandlers(from)[method]?.(params as never, { from: "pomade-agents" });
const source = { kind: "session", id: "a" };

it.each<[string, unknown, unknown[]]>([
  ["analysis.again", { sources: [source], streams: ["knowledge"] }, ["again", { sources: [source], streams: ["knowledge"] }]],
  ["analysis.run", undefined, ["run", {}]],
  ["analysis.run", { what: "work", sources: [{ kind: "project", id: "p" }], again: true, aim: "tokens", agent: "claude", more: 1 }, ["run", { what: "work", sources: [{ kind: "project", id: "p" }], again: true, aim: "tokens", agent: "claude" }]],
  ["analysis.leads", undefined, ["read"]],
  ["analysis.stop", { lead: "lead:1" }, ["stop", "lead:1"]],
  ["analysis.schedule", undefined, ["read"]],
  ["analysis.setSchedule", { what: "sessions", on: false, schedule: { daily: { at: "3:00" } }, sessionsPerRun: 100, more: 1 }, ["set", { what: "sessions", on: false, schedule: { daily: { at: "3:00" } }, sessionsPerRun: 100 }]],
  ["analysis.setSchedule", { what: "sessions", models: { lead: "opus" }, agents: 10 }, ["set", { what: "sessions", models: { lead: "opus" }, agents: 10 }]],
  ["analysis.setSchedule", { what: "sessions", sessionsPerRun: "all" }, ["set", { what: "sessions", sessionsPerRun: "all" }]],
  ["analysis.setSchedule", { what: "work", schedule: { every: { minutes: 30 } }, aim: "effort" }, ["set", { what: "work", schedule: { every: { minutes: 30 } }, aim: "effort" }]],
  ["analysis.run", { limit: "all" }, ["run", { limit: "all" }]],
])("%s takes %j", async (method, params, expected) => {
  expect(await call(method, params)).toEqual(expected);
});

it.each<[string, unknown]>([
  ["analysis.again", {}],
  ["analysis.run", { what: "facts" }],
  ["analysis.stop", {}],
  ["analysis.stop", { lead: 1 }],
  ["analysis.run", { sources: [] }],
  ["analysis.setSchedule", { on: true }],
  ["analysis.setSchedule", { what: "sessions" }],
  ["analysis.setSchedule", { what: "sessions", models: { lead: "best" } }],
  ["analysis.setSchedule", { what: "sessions", models: [] }],
  ["analysis.setSchedule", { what: "sessions", agents: 0 }],
  ["analysis.setSchedule", { what: "sessions", schedule: "daily" }],
  ["analysis.setSchedule", { what: "work", schedule: ["daily"] }],
  ["analysis.setSchedule", { what: "sessions", sessionsPerRun: 101 }],
  ["analysis.setSchedule", { what: "sessions", sessionsPerRun: "every" }],
  ["analysis.run", { limit: 0 }],
  ["analysis.setSchedule", { what: "work", sessionsPerRun: 5 }],
  ["analysis.setSchedule", { what: "sessions", aim: "speed" }],
  ["analysis.setSchedule", { what: "work", aim: "money" }],
])("%s refuses %j", async (method, params) => {
  await expect(call(method, params)).rejects.toMatchObject({ code: "invalid-params" });
});

it("says that no workspace is open", async () => {
  await expect(call("analysis.schedule", {}, null)).rejects.toMatchObject({ code: "not-ready" });
});
