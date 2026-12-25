// What the methods that start an analysis take and refuse.

import { expect, it } from "vitest";

import { analysisStartingHandlers, type AnalysisStarting } from "./analysis-starting-api.ts";

const echo = new Proxy({}, { get: (_, name) => (...given: unknown[]) => [name, ...given] });
const starting = { service: echo, runNow: echo, schedules: echo } as unknown as AnalysisStarting;
const call = async (method: string, params?: unknown, from: AnalysisStarting | null = starting): Promise<unknown> => analysisStartingHandlers(from)[method]?.(params as never, { from: "pomade-agents" });
const source = { kind: "session", id: "a" };

it.each<[string, unknown, unknown[]]>([
  ["analysis.again", { sources: [source], streams: ["knowledge"] }, ["again", { sources: [source], streams: ["knowledge"] }]],
  ["analysis.run", undefined, ["run", {}]],
  ["analysis.run", { what: "work", sources: [{ kind: "project", id: "p" }], again: true, aim: "tokens", agent: "claude", background: true, more: 1 }, ["run", { what: "work", sources: [{ kind: "project", id: "p" }], again: true, aim: "tokens", agent: "claude", background: true }]],
  ["analysis.schedule", undefined, ["read"]],
  ["analysis.setSchedule", { what: "sessions", on: false, time: { every: "day", at: "03:00", more: 1 }, sessionsPerRun: 100 }, ["set", { what: "sessions", on: false, time: { every: "day", at: "03:00" }, sessionsPerRun: 100 }]],
  ["analysis.setSchedule", { what: "work", time: { every: "week", day: "sun", at: "23:59" }, aim: "effort" }, ["set", { what: "work", time: { every: "week", day: "sun", at: "23:59" }, aim: "effort" }]],
])("%s takes %j", async (method, params, expected) => {
  expect(await call(method, params)).toEqual(expected);
});

it.each<[string, unknown]>([
  ["analysis.again", {}],
  ["analysis.run", { what: "facts" }],
  ["analysis.run", { background: "yes" }],
  ["analysis.run", { sources: [] }],
  ["analysis.setSchedule", { on: true }],
  ["analysis.setSchedule", { what: "sessions" }],
  ["analysis.setSchedule", { what: "sessions", time: { every: "day", at: "24:00" } }],
  ["analysis.setSchedule", { what: "work", time: { every: "week", at: "03:00" } }],
  ["analysis.setSchedule", { what: "sessions", sessionsPerRun: 101 }],
  ["analysis.setSchedule", { what: "work", sessionsPerRun: 5 }],
  ["analysis.setSchedule", { what: "sessions", aim: "speed" }],
  ["analysis.setSchedule", { what: "work", aim: "money" }],
])("%s refuses %j", async (method, params) => {
  await expect(call(method, params)).rejects.toMatchObject({ code: "invalid-params" });
});

it("says that no workspace is open", async () => {
  await expect(call("analysis.schedule", {}, null)).rejects.toMatchObject({ code: "not-ready" });
});
