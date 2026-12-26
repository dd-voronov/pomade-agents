// What the methods of the analysis' runs take and refuse, and which code an error of the runs goes out with.

import { expect, it } from "vitest";

import { GraphBusyError } from "../analysis/graph/lock.ts";
import { RunError } from "../analysis/runs/runs.ts";
import type { AnalysisService } from "../analysis/runs/service.ts";
import { analysisHandlers } from "./analysis-api.ts";
import { suggestionHandlers } from "./suggestions-api.ts";

/** Answers each call with its name and what it was given. */
const service = new Proxy({}, { get: (_, name) => (...given: unknown[]) => [name, ...given] }) as unknown as AnalysisService;
const call = async (method: string, params?: unknown, from: AnalysisService | null = service): Promise<unknown> => ({ ...analysisHandlers(from), ...suggestionHandlers(from) })[method]?.(params as never, { from: "pomade-agents" });

it.each<[string, unknown, unknown[]]>([
  ["analysis.start", { limit: 100, sources: [{ kind: "session", id: "a", more: 1 }], streams: ["work"], options: { a: "b" }, tabId: "t", more: 1 }, ["start", { limit: 100, sources: [{ kind: "session", id: "a" }], streams: ["work"], options: { a: "b" }, tabId: "t" }]],
  ["analysis.handIn", { work: 1, result: null, skill: " v1 " }, ["handIn", { work: 1, result: null, skill: "v1" }]],
  ["analysis.fail", { works: [1, 2, 1], reason: "too long" }, ["fail", { works: [1, 2], reason: "too long" }]],
  ["analysis.start", { models: { extract: "opus" }, agents: 2 }, ["start", { models: { extract: "opus" }, agents: 2 }]],
  ["analysis.next", { run: 1 }, ["next", { run: 1 }]],
  ["analysis.next", { run: 1, waitMs: 20_000 }, ["next", { run: 1, waitMs: 20_000 }]],
  ["analysis.language", { source: { kind: "session", id: "a" }, reading: 1 }, ["languageFinds", { source: { kind: "session", id: "a" }, reading: 1 }]],
  ["analysis.list", undefined, ["list", {}]],
  ["analysis.list", { states: ["failed"], limit: 5000 }, ["list", { states: ["failed"], limit: 5000 }]],
  ["analysis.list", { kinds: ["session", "document"] }, ["list", { kinds: ["session", "document"] }]],
  ["analysis.mark", { kind: "signal", id: "sig-000001", wrong: true, note: "no" }, ["mark", { kind: "signal", id: "sig-000001", wrong: true, note: "no" }]],
  ["analysis.mark", { kind: "knowledge", id: 3, wrong: false }, ["mark", { kind: "knowledge", id: 3, wrong: false }]],
  ["analysis.settle", { holds: "sig-000001", gives: "sig-000002" }, ["settle", { holds: "sig-000001", gives: "sig-000002" }]],
  ["analysis.settle", { both: ["sig-000001", "sig-000002"], undo: true }, ["settle", { both: ["sig-000001", "sig-000002"], undo: true }]],
  ["analysis.job", undefined, ["job", false]],
  ["analysis.glance", { kind: "session", id: "a", more: 1 }, ["glance", { kind: "session", id: "a" }]],
  ["analysis.language", undefined, ["languageFinds", {}]],
  ["analysis.language", { types: ["style"], from: "2026-11-01", to: "2026-11-30", project: "alpha", kind: "document", situation: "manager", source: { kind: "document", id: "a.md" }, wrong: true, limit: 5, more: 1 }, ["languageFinds", { types: ["style"], kind: "document", situation: "manager", project: "alpha", from: "2026-11-01", to: "2026-11-30", source: { kind: "document", id: "a.md" }, wrong: true, limit: 5 }]],
  ["analysis.addDocument", { name: "a.md", text: "", for: "Nora" }, ["addDocument", { name: "a.md", text: "", for: "Nora" }]],
  ["analysis.addDocument", { path: "/tmp/a.md", writtenAt: "2026-11-01T00:00:00Z" }, ["addDocument", { path: "/tmp/a.md", writtenAt: "2026-11-01T00:00:00Z" }]],
  ["analysis.setDocument", { name: "a.md", for: null, situation: "a day off" }, ["setDocument", { name: "a.md", situation: "a day off", for: null }]],
  ["analysis.suggestions", undefined, ["suggestions", {}]],
  ["analysis.suggestions", { states: ["new"], project: null, session: "a", limit: 3 }, ["suggestions", { states: ["new"], project: null, session: "a", limit: 3 }]],
  ["analysis.suggestion", { id: 3 }, ["suggestion", 3]],
  ["analysis.accept", { id: 3 }, ["accept", { id: 3 }]],
  ["analysis.accept", { id: 3, text: " Ask first. " }, ["accept", { id: 3, text: "Ask first." }]],
  ["analysis.refuse", { id: 3, inDocs: true }, ["refuse", { id: 3, inDocs: true }]],
  ["analysis.refuse", { id: 3, reason: "no" }, ["refuse", { id: 3, reason: "no" }]],
  ["analysis.refuse", { id: 3 }, ["refuse", { id: 3 }]],
  ["analysis.apply", { id: 3 }, ["apply", 3]],
  ["analysis.takeBack", { id: 3 }, ["takeBack", 3]],
  ["analysis.forAgent", { project: null }, ["forAgent", null]],
  ["analysis.notes", undefined, ["notes", {}]],
  ["analysis.notes", { states: ["open"], project: null, limit: 3 }, ["notes", { states: ["open"], project: null, limit: 3 }]],
])("%s takes %j", async (method, params, expected) => {
  expect(await call(method, params)).toEqual(expected);
});

it.each<[string, unknown]>([
  ["analysis.start", []],
  ["analysis.start", { limit: 101 }],
  ["analysis.start", { sources: [] }],
  ["analysis.start", { sources: [{ kind: "facts", id: "a" }] }],
  ["analysis.start", { streams: ["facts"] }],
  ["analysis.start", { options: { a: 1 } }],
  ["analysis.next", { run: "1" }],
  ["analysis.handIn", { work: 1 }],
  ["analysis.fail", { works: [1], reason: " " }],
  ["analysis.fail", { works: [], reason: "x" }],
  ["analysis.fail", { works: ["1"], reason: "x" }],
  ["analysis.next", { run: 1, waitMs: 60_000 }],
  ["analysis.start", { models: { extract: "gpt" } }],
  ["analysis.start", { models: { reading: "opus" } }],
  ["analysis.start", { agents: 11 }],
  ["analysis.language", { reading: 0 }],
  ["analysis.list", { states: ["done"] }],
  ["analysis.glance", { id: "a" }],
  ["analysis.mark", { kind: "knowledge", id: "3", wrong: true }],
  ["analysis.list", { kinds: ["page"] }],
  ["analysis.mark", { kind: "signal", id: "sig-000001" }],
  ["analysis.settle", { holds: "sig-000001" }],
  ["analysis.language", { types: ["typo"] }],
  ["analysis.language", { from: "last week" }],
  ["analysis.language", { kind: "project" }],
  ["analysis.addDocument", { name: "a.md" }],
  ["analysis.addDocument", { text: "x" }],
  ["analysis.addDocument", { name: "a.md", text: "x", path: "/a.md" }],
  ["analysis.addDocument", { name: "a.md", base64: "not base64!" }],
  ["analysis.addDocument", { path: "a.md" }],
  ["analysis.setDocument", { name: "a.md" }],
  ["analysis.settle", { both: ["sig-000001"] }],
  ["analysis.settle", { both: ["sig-000001", "sig-000002"], holds: "sig-000001" }],
  ["analysis.suggestions", { states: ["open"] }],
  ["analysis.suggestions", { project: 1 }],
  ["analysis.suggestion", {}],
  ["analysis.accept", { id: 3, text: " " }],
  ["analysis.refuse", { id: 3, reason: " " }],
  ["analysis.refuse", { id: 3, inDocs: "yes" }],
  ["analysis.forAgent", {}],
  ["analysis.notes", { states: ["new"] }],
])("%s refuses %j", async (method, params) => {
  await expect(call(method, params)).rejects.toMatchObject({ code: "invalid-params" });
});

it("tells what kind of error it is", async () => {
  const failing = (err: Error): AnalysisService => ({ end: () => { throw err; } }) as unknown as AnalysisService;
  for (const [err, code] of [[new RunError("unknown", "x"), "not-found"], [new RunError("not-now", "x"), "not-ready"], [new RunError("invalid", "x"), "invalid-params"], [new GraphBusyError("x"), "not-ready"]] as const) {
    await expect(call("analysis.end", { run: 1 }, failing(err))).rejects.toMatchObject({ code });
  }
  await expect(call("analysis.list", {}, null)).rejects.toMatchObject({ code: "not-ready" });
});
