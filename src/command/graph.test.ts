// `pomade-agents graph lately | search | show`: what each asks the backend for, and what it refuses.

import { describe, expect, it } from "vitest";

import type { JsonValue } from "pomade-kit/protocol";

import { EXIT, type CommandDeps } from "./calls.ts";
import { runCli } from "./cli.ts";
import { GRAPH_USAGE } from "./graph.ts";

async function run(args: string[]) {
  const result = { code: -1, out: "", err: "", calls: [] as [string, JsonValue][] };
  const deps: CommandDeps = {
    out: (text) => (result.out += text),
    err: (text) => (result.err += text),
    tabId: null,
    sessionId: null,
    workspace: () => "/ws",
    read: () => Promise.resolve(null),
    write: () => Promise.resolve(),
    connect: () =>
      Promise.resolve({
        status: "connected",
        call: (method, params) => {
          result.calls.push([method, params]);
          return Promise.resolve({ a: 1 });
        },
        projectNames: () => Promise.resolve(new Map()),
        close: () => undefined,
      }),
  };
  result.code = await runCli(["graph", ...args], deps);
  return result;
}

describe("pomade-agents graph", () => {
  it.each<[string[], string, JsonValue]>([
    [["lately"], "graph.lately", {}],
    [["lately", "--by", "project"], "graph.lately", { by: "project" }],
    [["lately", "--group", "for all"], "graph.lately", { group: "for all" }],
    [["lately", "--limit", "3", "--after=3.0123456789ab"], "graph.lately", { limit: 3, after: "3.0123456789ab" }],
    [["lately", "--orphans"], "graph.lately", { orphans: true }],
    [["search"], "graph.search", {}],
    [["search", "oboe", "--orphans"], "graph.search", { text: "oboe", orphans: true }],
    [["search", "read", "aloud", "--type", "fact", "--type=decision", "--project", "quizlab", "--from", "2026-09-01", "--replaced"], "graph.search", { text: "read aloud", types: ["fact", "decision"], project: "quizlab", from: "2026-09-01", replaced: true }],
    [["search", "--session", "s-1", "--outcome", "new"], "graph.search", { session: "s-1", outcome: "new" }],
    [["search", "aloud", "--session-name", "step 5"], "graph.search", { text: "aloud", sessionName: "step 5" }],
    [["show", "sig-000001", "--limit", "5"], "graph.node", { id: "sig-000001", limit: 5 }],
  ])("%j asks %s", async (args, method, params) => {
    expect(await run(args)).toEqual({ code: EXIT.ok, err: "", out: '{\n  "a": 1\n}\n', calls: [[method, params]] });
  });

  it.each([
    [[], "graph needs one of lately, search, show."],
    [["toString"], 'graph needs one of lately, search, show (got "toString").'],
    [["show"], "graph show needs one id."],
    [["show", "a", "b"], "graph show needs one id."],
    [["lately", "now"], "Unexpected argument 'now'"],
    [["lately", "--limit", "0"], "--limit needs a number from 1."],
    [["search", "--since", "x"], "Unknown option '--since'"],
  ])("refuses %j as usage, before it connects", async (args, problem) => {
    const r = await run(args);
    expect([r.code, r.calls, r.out]).toEqual([EXIT.usage, [], ""]);
    expect(r.err).toContain(problem);
  });

  it("has its help within a terminal's width", async () => {
    for (const args of [["--help"], ["search", "-h"]]) expect(await run(args)).toMatchObject({ code: 0, out: GRAPH_USAGE, calls: [] });
    for (const line of GRAPH_USAGE.split("\n")) expect(line.length).toBeLessThanOrEqual(100);
  });
});
