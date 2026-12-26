// What the methods that look through the graph take and refuse.

import { expect, it } from "vitest";

import { PageMarkError, type GraphReads } from "../analysis/graph/page.ts";
import { graphHandlers } from "./graph-api.ts";

/** Answers each call with its name and what it was given. */
const reads = new Proxy({}, { get: (_, name) => (...given: unknown[]) => Promise.resolve([name, ...given]) }) as unknown as GraphReads;
const call = async (method: string, params?: unknown, from: GraphReads = reads): Promise<unknown> => graphHandlers(from)[method]?.(params as never, { from: "pomade-agents" });

const FULL = { text: "read aloud", topic: "quizlab", session: "s-1", sessionName: "step 5", outcome: "repeat", project: "quizlab", types: ["fact"], from: "2026-09-01", to: "2026-09-30", replaced: true, disputed: false, undated: false, orphans: true, order: "changed", by: "session", after: "50.0123456789ab", limit: 200 };
it.each<[string, unknown, unknown[]]>([
  ["graph.lately", undefined, ["lately", {}]],
  ["graph.lately", { limit: 200, after: "x", group: "quizlab", more: 1 }, ["lately", { group: "quizlab", limit: 200, after: "x" }]],
  ["graph.lately", { by: "project", limit: 50 }, ["lately", { by: "project", limit: 50 }]],
  ["graph.lately", { orphans: true }, ["lately", { orphans: true }]],
  ["graph.search", { disputed: "only" }, ["search", { disputed: "only" }]],
  ["graph.search", undefined, ["search", {}]],
  ["graph.search", { text: "" }, ["search", { text: "" }]],
  ["graph.search", FULL, ["search", FULL]],
  ["graph.node", { id: "nora", limit: 50 }, ["node", { id: "nora", limit: 50 }]],
])("%s takes %j", async (method, params, expected) => {
  expect(await call(method, params)).toEqual(expected);
});

it.each<[string, unknown]>([
  ["graph.lately", []],
  ["graph.lately", { limit: 0 }],
  ["graph.lately", { limit: 201 }],
  ["graph.lately", { by: "session", limit: 51 }],
  ["graph.lately", { by: "topic" }],
  ["graph.lately", { by: "project", group: "quizlab" }],
  ["graph.search", { text: 1 }],
  ["graph.search", { text: "a".repeat(501) }],
  ["graph.search", { session: "" }],
  ["graph.search", { sessionName: 5 }],
  ["graph.search", { outcome: "added" }],
  ["graph.search", { types: [] }],
  ["graph.search", { types: "fact" }],
  ["graph.search", { from: "2026-09-31" }],
  ["graph.search", { to: "2026-09-01T10:00Z" }],
  ["graph.search", { replaced: "yes" }],
  ["graph.search", { disputed: "yes" }],
  ["graph.search", { orphans: 1 }],
  ["graph.search", { order: "said" }],
  ["graph.search", { by: "topic" }],
  ["graph.lately", { orphans: "yes" }],
  ["graph.search", { project: " " }],
  ["graph.node", {}],
  ["graph.node", undefined],
  ["graph.node", { id: "nora", limit: 1.5 }],
])("%s refuses %j", async (method, params) => {
  await expect(call(method, params)).rejects.toMatchObject({ code: "invalid-params" });
});

it("takes a wrong mark of a page for a wrong param", async () => {
  const failing = { lately: () => Promise.reject(new PageMarkError("x")) } as unknown as GraphReads;
  await expect(call("graph.lately", {}, failing)).rejects.toMatchObject({ code: "invalid-params" });
});
