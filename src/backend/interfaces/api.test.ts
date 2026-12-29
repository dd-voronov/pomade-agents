import { HostError } from "pomade-kit/sdk";
import { describe, expect, it } from "vitest";

import type { PreparedText, SessionFacts } from "../../shared/analysis.ts";
import type { GraphMaps } from "../analysis/graph/map/map.ts";
import { isNumbersAnswer } from "../../shared/numbers.ts";
import type { LimitsAnswer } from "../../shared/limits.ts";
import { STARTING_MAP, type ModelChoice, type ModelSettings } from "../../shared/model-choice.ts";
import type { AgentProfile, RosterEntry } from "../../shared/roster.ts";
import type { GraphSettings } from "../../shared/graph-settings.ts";
import type { SessionSettings } from "../../shared/session-settings.ts";
import { testSession, testSummary } from "../../shared/test-sessions.ts";
import { AnalysisError, type Analysis } from "../analysis/analysis.ts";
import { parse } from "../stores/test-helpers.ts";
import type { Spending } from "../stores/timeline.ts";
import { createApi, type ApiSources } from "./api.ts";

const ANSWER = { text: "Done.\n\n- one\n- two", at: "2026-11-17T10:04:00.000Z" };
const LISTED = [
  testSession({ id: "a", summary: testSummary({ id: "a", cwd: "/w/repo", branch: "main", lastAnswer: ANSWER }) }),
  testSession({ id: "b", summary: testSummary({ id: "b", cwd: "/w/repo", startedAt: "2026-11-17T09:00:00.000Z" }) }),
];

/** Session `a`: $3 on 2026-11-02 and $1 on 2026-11-17 (Opus 5.6, $20 per million output tokens); `b`'s transcript has just gone. */
const spentAt = (at: string, out: number): string => `${JSON.stringify({ type: "assistant", timestamp: at, message: { id: at, model: "claude-opus-5-6", content: [], usage: { input_tokens: 0, output_tokens: out } } })}\n`;
const SPENDING: Record<string, Spending> = {
  [LISTED[0]?.summary.transcript ?? ""]: { turns: parse("claude-code", spentAt("2026-11-02T23:30:00.000Z", 150_000) + spentAt("2026-11-17T10:00:00.000Z", 50_000)).timeline, beyond: {} },
};

const PROFILE: AgentProfile = {
  id: "claude",
  provider: "claude",
  kind: "builtin",
  configDir: "~/.claude",
  command: "claude",
  tags: [],
  hidden: false,
  modes: { normal: { enabled: true }, "full-autonomy": { enabled: true } },
};
const LIMITS: LimitsAnswer = { epoch: "m", revision: 3, reading: false, checkedAt: null, problem: null, accounts: [], agents: [{ agent: "claude", state: "signed-out", account: null }] };
const REFUSED: ModelChoice = { chosen: false, code: "not-signed-in", resetsAt: null, reason: "Nobody." };
const MODEL_SETTINGS: ModelSettings = { off: null, levels: STARTING_MAP, automatic: {}, now: { low: REFUSED, medium: REFUSED, high: REFUSED, premium: REFUSED }, limits: LIMITS };
const SESSION_SETTINGS: SessionSettings = { off: null, indexing: false, watch: "all", sessions: { all: 2, workspace: 1 }, folders: [], archive: { on: false, afterDays: 3, oldEnough: 0, archived: 0, freedBytes: 0, left: [], waiting: null } };
const GRAPH_SETTINGS: GraphSettings = { off: null, folder: { path: "/ws/Knowledge/02-Graphs/Test", shown: "Knowledge/02-Graphs/Test" }, usual: true, state: "new", problem: null, signals: 0, entities: 0, links: 0 };
const AGENTS: Record<string, { profile: AgentProfile; orphan: boolean }> = {
  claude: { profile: PROFILE, orphan: false },
  codex: { profile: { ...PROFILE, id: "codex", provider: "codex", configDir: "~/.codex", command: "codex" }, orphan: false },
  locked: { profile: { ...PROFILE, id: "locked", kind: "folder", command: "locked", modes: { normal: { enabled: true }, "full-autonomy": { enabled: false } } }, orphan: false },
  quiet: { profile: { ...PROFILE, id: "quiet", kind: "folder", command: "quiet", hidden: true }, orphan: false },
  gone: { profile: { ...PROFILE, id: "gone", kind: "folder", command: "gone" }, orphan: true },
};
/** Agent tabs: one bound to a listed session, one not prompted yet, one bound to a session with no transcript known. */
const TABS: Record<string, { sessionId: string | null }> = { bound: { sessionId: "a" }, fresh: { sessionId: null }, early: { sessionId: "ghost" } };
const LISTED_AGENTS = ["claude", "codex", "locked"];
const VISIBLE: Record<string, string[]> = { alpha: ["*"], beta: ["codex", "quiet", "ghost"], gamma: [] };

/** Answers for the listed session "a"; what else is asked for has no copy. */
const ANALYSIS: Analysis = {
  facts: (id) => (id === "a" ? Promise.resolve({ id } as SessionFacts) : Promise.reject(new AnalysisError("no-copy", "No copy yet."))),
  text: (params) => {
    if (params.id !== "a") return Promise.reject(new AnalysisError("no-copy", "No copy yet."));
    if ((params.from ?? 0) > 10) return Promise.reject(new AnalysisError("bad-from", "Only 10 lines."));
    return Promise.resolve({ ...params } as unknown as PreparedText);
  },
  unread: () => Promise.reject(new Error("not called")),
  said: () => Promise.reject(new Error("not called")),
  spentOnWork: () => Promise.reject(new Error("not called")),
};

function api(entries: string[] = [], profilesOff: string | null = null, analysis: Analysis | null = ANALYSIS) {
  const calls: unknown[][] = [];
  const sessions: ApiSources["sessions"] = {
    answer: (since) => {
      calls.push(["answer", since]);
      return { epoch: "e", revision: 0, full: true, sessions: LISTED, removed: [], indexing: false, recordsOff: null };
    },
    changeStatus: (ids, status, note) => {
      calls.push(["changeStatus", ids, status, note]);
      return Promise.resolve(ids.map((id) => testSession({ id })));
    },
    setKind: (ids, kind) => {
      calls.push(["setKind", ids, kind]);
      return Promise.resolve(ids.map((id) => testSession({ id })));
    },
    rename: (id, name) => {
      calls.push(["rename", id, name]);
      return Promise.resolve(testSession({ id }));
    },
    moveToProject: (id, project) => {
      calls.push(["moveToProject", id, project]);
      return Promise.resolve(testSession({ id }));
    },
    list: () => LISTED,
    get: (id) => LISTED.find((s) => s.id === id),
    known: (id) => LISTED.find((s) => s.id === id),
  };
  const reports: ApiSources["reports"] = {
    reportAgent: (app, params) => {
      calls.push(["reportAgent", app, params]);
      return Promise.resolve();
    },
    reportSessions: (app, params) => {
      calls.push(["reportSessions", app, params]);
      return Promise.resolve([{ index: 1, message: "no" }]);
    },
    agents: () => ({ epoch: "p", revision: 0, agents: [] }),
  };
  const usage: ApiSources["usage"] = { spendingOf: (transcript) => SPENDING[transcript] ?? null };
  const live = { entries: () => [] };
  const info = { version: "0", startedAt: "", workspace: null, workspaceReal: null, dataDir: null, stateDir: "/s" };
  const roster: ApiSources["roster"] = {
    answer: () => ({ epoch: "r", revision: 1, agents: entries.map((id) => ({ id, name: id }) as RosterEntry), profilesOff }),
    list: () => LISTED_AGENTS.map((id) => ({ id, name: id, command: id, provider: AGENTS[id]?.profile.provider ?? "claude" })),
    agent: (id) => AGENTS[id],
    updateProfile: (id, edit) => {
      calls.push(["updateProfile", id, edit]);
      const agent = AGENTS[id];
      return agent === undefined ? Promise.reject(new HostError("not-found", `No agent ${id}`)) : Promise.resolve({ ...agent.profile, ...(edit.role === undefined || edit.role === null ? {} : { role: edit.role }), tags: edit.tags ?? agent.profile.tags });
    },
    permissions: () => Promise.reject(new HostError("not-found", "not called")),
    memory: () => Promise.reject(new HostError("not-found", "not called")),
    modelConfig: () => Promise.reject(new HostError("not-found", "not called")),
    setModel: (id, change) => {
      calls.push(["setModel", id, change]);
      return AGENTS[id] === undefined
        ? Promise.reject(new HostError("not-found", `No agent ${id}`))
        : Promise.resolve({ provider: "claude", file: "/s.json", exists: true, problem: null, model: change.model ?? null, effort: change.effort ?? null, writable: true });
    },
    unclaimedFolders: () => Promise.resolve([{ name: "w2", configDir: "Agents/w2" }]),
    relink: (id, folder) => {
      calls.push(["relink", id, folder]);
      const agent = AGENTS[id];
      return agent === undefined
        ? Promise.reject(new HostError("not-found", `No agent ${id}`))
        : Promise.resolve({ profile: { ...agent.profile, configDir: `Agents/${folder}` }, undo: { agent: id, agentText: "id: x\n", folder, profileText: null } });
    },
    undoRelink: (undo) => {
      calls.push(["undoRelink", undo]);
      const agent = AGENTS[undo.agent];
      return agent === undefined ? Promise.reject(new HostError("not-found", `No agent ${undo.agent}`)) : Promise.resolve(agent.profile);
    },
    removeOrphan: (id) => {
      calls.push(["removeOrphan", id]);
      const agent = AGENTS[id];
      return agent === undefined ? Promise.reject(new HostError("not-found", `No agent ${id}`)) : Promise.resolve(agent.profile);
    },
  };
  const projects: ApiSources["projects"] = {
    projects: () => Promise.resolve(Object.keys(VISIBLE)),
    visibleAgents: (id) => {
      const visible = VISIBLE[id];
      return visible === undefined ? Promise.reject(new HostError("not-found", `No project ${id}`)) : Promise.resolve(visible);
    },
  };
  const tabs: ApiSources["tabs"] = { ofTab: (tabId) => TABS[tabId] ?? null };
  return { handlers: createApi({ info, bringBack: (id) => {
    calls.push(["bringBack", id]);
    return Promise.resolve();
  }, sessions, usage, live, tabs, crashes: { dismiss: (id) => {
    calls.push(["dismiss", id]);
    return Promise.resolve();
  } }, liveNow: { answer: () => ({ epoch: "l", revision: 0, rows: [], needsYou: 0, waiting: 0 }) }, realPath: (p) => Promise.resolve(p), reports, analysis, analysisRuns: null, analysisStarting: null, counting: null, now: () => new Date("2026-11-18T12:00:00.000Z"), gitKnowsProviders: () => true, roster, removeLeftovers: (profile) => {
    calls.push(["removeLeftovers", profile.id]);
    return Promise.resolve(["The alias: no"]);
  }, deleteAgent: (id) => {
    calls.push(["deleteAgent", id]);
    return Promise.resolve([]);
  }, projects, open: (id) => {
    calls.push(["open", id]);
    return Promise.resolve({ opened: "resumed", tabId: "t1", session: testSession({ id }) });
  }, limits: { answer: () => LIMITS, refresh: () => {
    calls.push(["refresh"]);
    return { ...LIMITS, reading: true };
  } }, skills: { read: () => Promise.reject(new Error("not called")), setFolders: () => Promise.reject(new Error("not called")), link: (agent, name, target) => {
    calls.push(["link", agent, name, target]);
    return Promise.resolve({ ok: false, reason: "stub" });
  }, unlink: (agent, name) => {
    calls.push(["unlink", agent, name]);
    return Promise.resolve({ ok: false, reason: "stub" });
  } }, models: {
    options: (project, offered) => {
      calls.push(["options", project, offered]);
      return { project, reading: false, checkedAt: null, agents: [], accounts: [] };
    },
    choose: (params, offered) => {
      calls.push(offered === undefined ? ["choose", params] : ["choose", params, offered]);
      return REFUSED;
    },
    settings: () => MODEL_SETTINGS,
    setAccount: (params) => {
      calls.push(["setAccount", params]);
      return Promise.resolve(MODEL_SETTINGS);
    },
    setLevelModel: (params) => {
      calls.push(["setLevelModel", params]);
      return Promise.resolve(MODEL_SETTINGS);
    },
  }, sessionSettings: {
    read: () => Promise.resolve(SESSION_SETTINGS),
    setWatch: (watch) => {
      calls.push(["setWatch", watch]);
      return Promise.resolve(SESSION_SETTINGS);
    },
    addFolder: (folder) => {
      calls.push(["addFolder", folder]);
      return Promise.resolve({ ok: false, reason: "It is not a folder." });
    },
    removeFolder: (path) => {
      calls.push(["removeFolder", path]);
      return Promise.resolve(SESSION_SETTINGS);
    },
    setArchive: (on) => {
      calls.push(["setArchive", on]);
      return Promise.resolve(SESSION_SETTINGS);
    },
  }, languageProjects: {
    read: () => ({ off: null, switchedOff: [] }),
    set: (project, on) => {
      calls.push(["setLanguage", project, on]);
      return Promise.resolve({ off: null, switchedOff: [...project] });
    },
  }, graphFolder: {
    read: () => Promise.resolve(GRAPH_SETTINGS),
    set: (folder) => {
      calls.push(["setGraphFolder", folder]);
      return Promise.resolve({ ok: true, settings: GRAPH_SETTINGS });
    },
  }, graphReads: { lately: () => Promise.reject(new Error("not called")), search: () => Promise.reject(new Error("not called")), node: () => Promise.reject(new Error("not called")) }, graphMaps: {} as Omit<GraphMaps, "stop"> }), calls };
}

const call = (method: string, params: unknown): unknown => {
  const { handlers } = api();
  const handler = handlers[method];
  if (!handler) throw new Error(`no ${method}`);
  return handler(params as never, { from: "pomade-agents" });
};

describe("the graph's folder", () => {
  it("is answered, and set to a typed path or back to the usual one", async () => {
    const { handlers, calls } = api();
    const run = (method: string, params: unknown): unknown => handlers[method]?.(params as never, { from: "pomade-agents" });
    await expect(run("settings.graph", {})).resolves.toBe(GRAPH_SETTINGS);
    void run("settings.setGraphFolder", { folder: "~/graph" });
    void run("settings.setGraphFolder", { folder: null });
    expect(calls).toEqual([["setGraphFolder", "~/graph"], ["setGraphFolder", null]]);
    for (const params of [{}, { folder: " " }, { folder: 1 }, []]) expect(() => run("settings.setGraphFolder", params), JSON.stringify(params)).toThrow(HostError);
  });
});

describe("the language switch", () => {
  it("is read, and set for one project", () => {
    const { handlers, calls } = api();
    const run = (method: string, params: unknown): unknown => handlers[method]?.(params as never, { from: "pomade-agents" });
    expect(run("settings.language", {})).toEqual({ off: null, switchedOff: [] });
    void run("settings.setLanguage", { project: "alpha", on: false });
    void run("settings.setLanguage", { project: ["alpha", "beta"], on: true });
    expect(calls).toEqual([["setLanguage", ["alpha"], false], ["setLanguage", ["alpha", "beta"], true]]);
    for (const params of [{}, { project: "alpha" }, { project: "", on: true }, { project: [], on: true }, { project: ["alpha", ""], on: true }, { project: "alpha", on: "no" }]) expect(() => run("settings.setLanguage", params), JSON.stringify(params)).toThrow(HostError);
  });
});

describe("the analysis of a session", () => {
  it("passes on which session, which stream and from where", async () => {
    expect(await call("analysis.facts", { id: "a" })).toEqual({ id: "a" });
    expect(await call("analysis.text", { id: "a" })).toEqual({ id: "a" });
    expect(await call("analysis.text", { id: "a", stream: "work", from: 7, more: 1 })).toEqual({ id: "a", stream: "work", from: 7 });
  });

  it("tells a session without a copy from an id nobody knows, a place past the end, and no workspace", async () => {
    await expect(call("analysis.facts", { id: "b" })).rejects.toMatchObject({ code: "not-ready", message: "No copy yet." });
    await expect(call("analysis.text", { id: "ghost" })).rejects.toMatchObject({ code: "not-found" });
    await expect(call("analysis.text", { id: "a", from: 11 })).rejects.toMatchObject({ code: "invalid-params", message: "Only 10 lines." });
    const { handlers } = api([], null, null);
    await expect(handlers["analysis.facts"]?.({ id: "a" }, { from: "pomade-agents" })).rejects.toMatchObject({ code: "not-ready" });
  });

  it.each([[{}], [{ id: "a", stream: "all" }], [{ id: "a", from: -1 }], [{ id: "a", from: 1.5 }], [{ id: "a", from: "3" }]])("refuses %j", (params) => {
    expect(() => call("analysis.text", params)).toThrow(expect.objectContaining({ code: "invalid-params" }) as Error);
  });
});

describe("the API's params", () => {
  it("answers the limits as last read, and has them read when asked", () => {
    const { handlers, calls } = api();
    const ctx = { from: "pomade-agents" };
    expect(handlers["limits.list"]?.({}, ctx)).toBe(LIMITS);
    expect(calls).toEqual([]);
    expect(handlers["limits.refresh"]?.({}, ctx)).toEqual({ ...LIMITS, reading: true });
    expect(calls).toEqual([["refresh"]]);
  });

  it("dismisses the crash of a session it knows, and answers the session", async () => {
    const { handlers, calls } = api();
    const dismiss = async (id: unknown): Promise<unknown> => handlers["sessions.dismissCrash"]?.({ id } as never, { from: "pomade-agents" });
    expect(await dismiss("a")).toMatchObject({ sessions: [{ id: "a" }] });
    await expect(dismiss("nope")).rejects.toMatchObject({ code: "not-found" });
    await expect(dismiss("")).rejects.toMatchObject({ code: "invalid-params" });
    expect(calls).toEqual([["dismiss", "a"]]);
  });

  it("takes a provider's reports as its caller's, whatever the params say", async () => {
    const { handlers, calls } = api();
    const ctx = { from: "harbor" };
    expect(await handlers["provider.reportAgent"]?.({ app: "other" }, ctx)).toEqual({});
    expect(await handlers["provider.reportSessions"]?.({ from: "other", sessions: [] }, ctx)).toEqual({ refused: [{ index: 1, message: "no" }] });
    expect(calls).toEqual([
      ["reportAgent", "harbor", { app: "other" }],
      ["reportSessions", "harbor", { from: "other", sessions: [] }],
    ]);
    expect(handlers["provider.agents"]?.({}, ctx)).toEqual({ epoch: "p", revision: 0, agents: [] });
  });

  it("passes a well-formed choice and well-formed model settings on, and refuses the rest", async () => {
    const { handlers, calls } = api();
    const ctx = { from: "pomade-crew" };
    const run = (method: string, params: unknown): unknown => handlers[method]?.(params as never, ctx);
    expect(run("models.choose", {})).toBe(REFUSED);
    run("models.choose", { level: "premium", agents: ["claude"], model: "opus[1m]" });
    void run("settings.setAccount", { account: "a", name: " Work " });
    void run("settings.setAccount", { account: "a", name: "", automatic: false });
    void run("settings.setLevelModel", { level: "low", model: "fable" });
    expect(run("settings.modelChoice", {})).toBe(MODEL_SETTINGS);
    await expect(run("settings.sessions", {})).resolves.toBe(SESSION_SETTINGS);
    void run("settings.setWatch", { watch: "workspace" });
    await expect(run("settings.addTranscriptFolder", { folder: "~/old/projects" })).resolves.toEqual({ ok: false, reason: "It is not a folder." });
    void run("settings.removeTranscriptFolder", { path: "/old/projects" });
    void run("settings.setArchive", { on: true });
    expect(calls).toEqual([
      ["choose", {}],
      ["choose", { level: "premium", agents: ["claude"], model: "opus[1m]" }],
      ["setAccount", { account: "a", name: " Work " }],
      ["setAccount", { account: "a", name: "", automatic: false }],
      ["setLevelModel", { level: "low", model: "fable" }],
      ["setWatch", "workspace"],
      ["addFolder", "~/old/projects"],
      ["removeFolder", "/old/projects"],
      ["setArchive", true],
    ]);
    for (const [method, params] of [
      ["models.choose", []],
      ["models.choose", { level: "hard" }],
      ["models.choose", { agents: [] }],
      ["models.choose", { agents: "claude" }],
      ["models.choose", { model: "" }],
      ["models.choose", { model: "--danger" }],
      ["settings.setAccount", { account: "a" }],
      ["settings.setAccount", { name: "Work" }],
      ["settings.setAccount", { account: "a", name: "me@example.com" }],
      ["settings.setAccount", { account: "a", name: "x".repeat(25) }],
      ["settings.setAccount", { account: "a", automatic: "yes" }],
      ["settings.setLevelModel", { level: "low", model: "opus[1m]" }],
      ["settings.setLevelModel", { level: "x", model: "opus" }],
      ["settings.setWatch", { watch: "some" }],
      ["settings.addTranscriptFolder", { folder: " " }],
      ["settings.addTranscriptFolder", {}],
      ["settings.removeTranscriptFolder", { path: 1 }],
      ["settings.setArchive", { on: "true" }],
      ["settings.setArchive", {}],
    ] as const) {
      expect(() => run(method, params), JSON.stringify(params)).toThrow(HostError);
    }
    expect(calls).toHaveLength(9);
  });

  it("puts a project's agents to the choice and the project roster, and fails for a project that is not there", async () => {
    const { handlers, calls } = api();
    const run = async (method: string, params: unknown): Promise<unknown> => handlers[method]?.(params as never, { from: "pomade-crew" });
    const [project = "", visible = []] = Object.entries(VISIBLE).find(([, agents]) => agents.length > 0 && !agents.includes("*")) ?? [];
    const offered = LISTED_AGENTS.filter((id) => visible.includes(id));
    await run("models.choose", { project, model: "opus" });
    await run("roster.options", { project });
    await run("roster.options", { project: "__workspace__" });
    await run("roster.options", {});
    expect(calls).toEqual([
      ["choose", { project, model: "opus" }, offered],
      ["options", project, offered],
      ["options", "__workspace__", LISTED_AGENTS],
      ["options", null, LISTED_AGENTS],
    ]);
    for (const method of ["models.choose", "roster.options"]) {
      await expect(run(method, { project: "nowhere" })).rejects.toMatchObject({ code: "not-found" });
      for (const bad of ["", null, 3]) await expect(run(method, { project: bad })).rejects.toMatchObject({ code: "invalid-params" });
    }
    expect(calls).toHaveLength(4);
  });

  it("passes well-formed changes on and answers the changed sessions", async () => {
    const { handlers, calls } = api();
    const ctx = { from: "pomade-agents" };
    expect(await handlers["sessions.setStatus"]?.({ ids: ["a", "b", "a"], status: "on-hold", note: "why" }, ctx)).toMatchObject({ sessions: [{ id: "a" }, { id: "b" }] });
    await handlers["sessions.setStatus"]?.({ ids: ["a"], status: "done" }, ctx);
    await handlers["sessions.setStatus"]?.({ ids: ["a"], status: "done", note: null }, ctx);
    await handlers["sessions.setStatus"]?.({ ids: ["a"], status: "finished" }, ctx);
    expect(await handlers["sessions.setKind"]?.({ ids: ["a", "b", "a"], kind: "test" }, ctx)).toMatchObject({ sessions: [{ id: "a" }, { id: "b" }] });
    await handlers["sessions.setKind"]?.({ ids: ["a"], kind: null }, ctx);
    expect(await handlers["sessions.rename"]?.({ id: "a", name: null }, ctx)).toMatchObject({ sessions: [{ id: "a" }] });
    await handlers["sessions.moveToProject"]?.({ id: "a", project: "__workspace__" }, ctx);
    expect(await handlers["sessions.open"]?.({ id: "a" }, ctx)).toMatchObject({ opened: "resumed", tabId: "t1", session: { id: "a" } });
    await handlers["sessions.list"]?.({ since: { epoch: "e", revision: 3 } }, ctx);
    await handlers["sessions.list"]?.({ since: { epoch: "e", revision: -1 } }, ctx);
    expect(calls).toEqual([
      ["changeStatus", ["a", "b"], "on-hold", "why"],
      ["changeStatus", ["a"], "done", undefined],
      ["changeStatus", ["a"], "done", null],
      ["changeStatus", ["a"], "finished", undefined],
      ["setKind", ["a", "b"], "test"],
      ["setKind", ["a"], null],
      ["rename", "a", null],
      ["moveToProject", "a", "__workspace__"],
      ["open", "a"],
      ["answer", { epoch: "e", revision: 3 }],
      ["answer", undefined],
    ]);
  });

  it.each<[string, unknown]>([
    ["sessions.setStatus", null],
    ["sessions.setStatus", { ids: [], status: "done" }],
    ["sessions.setStatus", { ids: ["a", 1], status: "done" }],
    ["sessions.setStatus", { ids: ["a"], status: "over" }],
    ["sessions.setStatus", { ids: ["a"], status: "done", note: "two\nlines" }],
    ["sessions.setStatus", { ids: ["a"], status: "done", note: "x".repeat(501) }],
    ["sessions.setKind", { ids: ["a"] }],
    ["sessions.setKind", { ids: ["a"], kind: "mine" }],
    ["sessions.setKind", { ids: [], kind: null }],
    ["sessions.rename", { id: "a" }],
    ["sessions.open", { id: "" }],
    ["sessions.open", null],
    ["sessions.rename", { id: "", name: "x" }],
    ["sessions.rename", { id: "a", name: "x".repeat(201) }],
    ["sessions.moveToProject", { id: "a" }],
    ["sessions.moveToProject", { id: "a", project: "" }],
  ])("refuses %s with %j as invalid-params", (method, params) => {
    expect(() => call(method, params)).toThrow(expect.objectContaining({ code: "invalid-params" }));
  });

  it("answers git's questions for a well-formed folder and branch", async () => {
    const ctx = { from: "pomade" };
    const { handlers } = api();
    expect(await handlers["sessions.forRepo"]?.({ folder: "/w" }, ctx)).toMatchObject({ sessions: [{ id: "a", cwd: "/w/repo" }, { id: "b" }] });
    expect(await handlers["sessions.forRepo"]?.({ folder: "/w", branch: "other" }, ctx)).toEqual({ sessions: [] });
    expect(await handlers["sessions.liveIn"]?.({ folder: "/w" }, ctx)).toEqual({ live: false, sessions: [] });
  });

  it.each<[string, unknown]>([
    ["sessions.forRepo", null],
    ["sessions.forRepo", {}],
    ["sessions.forRepo", { folder: "relative/path" }],
    ["sessions.forRepo", { folder: "/w", branch: "" }],
    ["sessions.forRepo", { folder: "/w", branch: 3 }],
    ["sessions.liveIn", { folder: 1 }],
    ["sessions.liveIn", { folder: "/w\nx" }],
  ])("refuses %s with %j as invalid-params", async (method, params) => {
    await expect(Promise.resolve().then(() => call(method, params))).rejects.toMatchObject({ code: "invalid-params" });
  });

  it("answers a session, its last answer, and the sessions started in a folder in a window", async () => {
    const ctx = { from: "pomade-runner" };
    const { handlers } = api();
    expect(await handlers["sessions.get"]?.({ id: "a" }, ctx)).toEqual({ session: LISTED[0] });
    expect(await handlers["sessions.lastMessage"]?.({ id: "a" }, ctx)).toEqual({ message: ANSWER });
    expect(await handlers["sessions.lastMessage"]?.({ id: "b" }, ctx)).toEqual({ message: null });
    const window = { cwd: "/w/repo", startedFrom: "2026-11-17T09:00:00.000Z", startedTo: "2026-11-17T10:00:00Z" };
    expect(await handlers["sessions.find"]?.(window, ctx)).toEqual({
      sessions: [
        { id: "b", provider: "claude-code", agent: "claude", cwd: "/w/repo", startedAt: "2026-11-17T09:00:00.000Z", lastActiveAt: "2026-11-17T10:05:00.000Z" },
        { id: "a", provider: "claude-code", agent: "claude", cwd: "/w/repo", startedAt: "2026-11-17T10:00:00.000Z", lastActiveAt: "2026-11-17T10:05:00.000Z" },
      ],
    });
    expect(await handlers["sessions.find"]?.({ ...window, agent: "codex" }, ctx)).toEqual({ sessions: [] });
  });

  it("answers the session an agent tab is bound to; none for an agent tab without one, or a tab that is no agent's", async () => {
    const ctx = { from: "pomade-agents" };
    const { handlers } = api();
    expect(await handlers["sessions.ofTab"]?.({ tabId: "bound" }, ctx)).toEqual({ agentTab: true, session: LISTED[0] });
    expect(await handlers["sessions.ofTab"]?.({ tabId: "fresh" }, ctx)).toEqual({ agentTab: true, session: null });
    expect(await handlers["sessions.ofTab"]?.({ tabId: "early" }, ctx)).toEqual({ agentTab: true, session: null });
    expect(await handlers["sessions.ofTab"]?.({ tabId: "plain-terminal" }, ctx)).toEqual({ agentTab: false, session: null });
  });

  it("answers the agent counts over every session, with the sessions' epoch and revision", async () => {
    const { handlers } = api();
    const answer = await handlers["sessions.agentCounts"]?.({ weekFrom: "2026-11-16T00:00:00.000Z", projectsFrom: "2026-08-18T00:00:00Z" }, { from: "pomade-agents" });
    expect(answer).toEqual({
      epoch: "e",
      revision: 0,
      indexing: false,
      agents: [{ agent: "claude", lastActiveAt: "2026-11-17T10:05:00.000Z", week: { sessions: 2, costUsd: 1 }, projects: [{ project: "__workspace__", sessions: 2, lastAt: "2026-11-17T10:05:00.000Z" }] }],
      providers: [],
      withSessions: ["claude"],
    });
  });

  it.each([null, {}, { weekFrom: "2026-11-16T00:00:00Z" }, { weekFrom: "monday", projectsFrom: "2026-08-18T00:00:00Z" }, { weekFrom: 1, projectsFrom: 2 }, { weekFrom: "2026-11-16T00:00:00Z", projectsFrom: "2026-08-18T00:00:00Z", timeZone: "Mars/Olympus" }])(
    "refuses sessions.agentCounts with %j as invalid-params",
    async (params) => {
      await expect(Promise.resolve().then(() => call("sessions.agentCounts", params))).rejects.toMatchObject({ code: "invalid-params" });
    },
  );

  it("answers named sessions' tokens and ~$ per day of the caller's zone, leaving out the ones it has no transcript of", async () => {
    const { handlers } = api();
    const spent = (output: number, costUsd: number) => ({ tokens: { input: 0, output, cacheRead: 0, cacheWrite: 0 }, costUsd });
    const ask = (timeZone: string) => handlers["sessions.usageByDay"]?.({ ids: ["ghost", "a", "b", "a"], timeZone }, { from: "pomade-crew" });
    expect(await ask("UTC")).toEqual({
      sessions: [{ id: "a", total: spent(200_000, 4), days: [{ date: "2026-11-02", ...spent(150_000, 3) }, { date: "2026-11-17", ...spent(50_000, 1) }], undated: null }],
    });
    expect(await ask("Europe/Madrid")).toMatchObject({ sessions: [{ id: "a", days: [{ date: "2026-11-03" }, { date: "2026-11-17" }] }] });
  });

  it.each([null, {}, { ids: ["a"] }, { ids: [], timeZone: "UTC" }, { ids: "a", timeZone: "UTC" }, { ids: [""], timeZone: "UTC" }, { ids: ["a"], timeZone: "" }, { ids: ["a"], timeZone: "Mars/Olympus" }, { ids: ["a"], timeZone: 1 }])(
    "refuses sessions.usageByDay with %j as invalid-params",
    async (params) => {
      await expect(Promise.resolve().then(() => call("sessions.usageByDay", params))).rejects.toMatchObject({ code: "invalid-params" });
    },
  );

  it("answers the numbers of a period, by project or of one", async () => {
    const week = await call("sessions.numbers", { period: "this-week", timeZone: "UTC" });
    expect(isNumbersAnswer(week)).toBe(true);
    expect(week).toMatchObject({ epoch: "e", revision: 0, total: { costUsd: 1, sessions: 1, uncounted: 1 }, projects: [{ project: "__workspace__", costUsd: 1 }], uncounted: { withoutCopy: 1 } });
    expect(await call("sessions.numbers", { period: "all", timeZone: "UTC", project: "alpha" })).toMatchObject({ total: { sessions: 0 }, projects: [], split: "kind" });
  });

  it.each([null, {}, { period: "today", timeZone: "UTC" }, { period: "all" }, { period: "all", timeZone: "Mars/Olympus" }, { period: "all", timeZone: "UTC", project: "" }, { period: "all", timeZone: "UTC", project: null }])(
    "refuses sessions.numbers with %j as invalid-params",
    async (params) => {
      await expect(Promise.resolve().then(() => call("sessions.numbers", params))).rejects.toMatchObject({ code: "invalid-params" });
    },
  );

  it.each([null, {}, { tabId: "" }, { tabId: 3 }])("refuses sessions.ofTab with %j as invalid-params", async (params) => {
    await expect(Promise.resolve().then(() => call("sessions.ofTab", params))).rejects.toMatchObject({ code: "invalid-params" });
  });

  it.each(["sessions.get", "sessions.lastMessage"])("answers %s for an unknown session as not-found", async (method) => {
    await expect(Promise.resolve().then(() => call(method, { id: "ghost" }))).rejects.toMatchObject({ code: "not-found" });
  });

  const FIND = { cwd: "/w", startedFrom: "2026-11-17T09:00:00Z", startedTo: "2026-11-17T10:00:00Z" };
  it.each<[string, unknown]>([
    ["sessions.get", {}],
    ["sessions.get", { id: "" }],
    ["sessions.lastMessage", null],
    ["sessions.find", { ...FIND, cwd: "w" }],
    ["sessions.find", { ...FIND, cwd: undefined }],
    ["sessions.find", { ...FIND, startedFrom: "yesterday" }],
    ["sessions.find", { ...FIND, startedFrom: "2026-11-17" }],
    ["sessions.find", { ...FIND, startedTo: "2026-13-45T99:00:00Z" }],
    ["sessions.find", { ...FIND, startedFrom: FIND.startedTo, startedTo: FIND.startedFrom }],
    ["sessions.find", { ...FIND, agent: "" }],
    ["sessions.find", { ...FIND, agent: 1 }],
  ])("refuses %s with %j as invalid-params", async (method, params) => {
    await expect(Promise.resolve().then(() => call(method, params))).rejects.toMatchObject({ code: "invalid-params" });
  });
});

describe("the roster API", () => {
  const ctx = { from: "pomade-runner" };
  const spec = async (params: unknown): Promise<unknown> => api().handlers["roster.launchSpec"]?.(params as never, ctx);

  it("puts a session's files back before it answers the line that resumes it, and only then", async () => {
    const { handlers, calls } = api();
    await handlers["roster.launchSpec"]?.({ agent: "claude", mode: "normal", resume: "abc-1" }, ctx);
    await handlers["roster.launchSpec"]?.({ agent: "claude", mode: "normal" }, ctx);
    await Promise.resolve(handlers["roster.launchSpec"]?.({ agent: "claude", mode: "no-such", resume: "abc-2" }, ctx)).catch(() => undefined);
    expect(calls).toEqual([["bringBack", "abc-1"]]);
  });

  it("answers a launch spec per mode, new, with a session id, resuming, with a prompt", async () => {
    expect(await spec({ agent: "claude", mode: "normal" })).toEqual({ command: "claude", args: [], line: "claude", sessionId: null, exit: "/exit" });
    expect(await spec({ agent: "claude", mode: "full-autonomy", resume: "abc-1" })).toEqual({
      command: "claude",
      args: ["--dangerously-skip-permissions", "--resume", "abc-1"],
      line: "claude --dangerously-skip-permissions --resume abc-1",
      sessionId: "abc-1",
      exit: "/exit",
    });
    const id = "0b9c5d4e-1f2a-4b3c-8d4e-5f6a7b8c9d0e";
    expect(await spec({ agent: "claude", mode: "normal", sessionId: id, prompt: "it's $HOME" })).toMatchObject({
      args: ["--session-id", id, "it's $HOME"],
      line: `claude --session-id ${id} 'it'\\''s $HOME'`,
      sessionId: id,
    });
    expect(await spec({ agent: "codex", mode: "full-autonomy", resume: "019a", prompt: "-v please" })).toMatchObject({
      args: ["--dangerously-bypass-approvals-and-sandbox", "resume", "019a", "--", "-v please"],
      sessionId: "019a",
    });
    expect(await spec({ agent: "codex", mode: "normal", sessionId: id })).toMatchObject({ args: [], sessionId: null });
    expect(await spec({ agent: "quiet", mode: "normal" })).toMatchObject({ command: "quiet" });
    expect(await spec({ agent: "claude", mode: "normal", model: " opus ", effort: "high" })).toMatchObject({ line: "claude --model opus --effort high" });
    expect(await spec({ agent: "codex", mode: "normal", model: "gpt-5.5", effort: "high" })).toMatchObject({ line: "codex --model gpt-5.5 -c model_reasoning_effort=high" });
  });

  it.each<[string, unknown]>([
    ["no params", null],
    ["no agent", { mode: "normal" }],
    ["no mode", { agent: "claude" }],
    ["an unknown mode", { agent: "claude", mode: "turbo" }],
    ["a disabled mode", { agent: "locked", mode: "full-autonomy" }],
    ["resume and sessionId", { agent: "claude", mode: "normal", resume: "a", sessionId: "0b9c5d4e-1f2a-4b3c-8d4e-5f6a7b8c9d0e" }],
    ["a sessionId that is not a UUID", { agent: "claude", mode: "normal", sessionId: "abc" }],
    ["a resume id with a space", { agent: "claude", mode: "normal", resume: "a b" }],
    ["an empty prompt", { agent: "claude", mode: "normal", prompt: "  " }],
    ["a prompt with a NUL", { agent: "claude", mode: "normal", prompt: "a\0b" }],
    ...["model", "effort"].flatMap((key) =>
      [" ", "two words", "a\nb", "a\x07b", "-x", 5, null].map((value): [string, unknown] => [`${key} ${JSON.stringify(value)}`, { agent: "claude", mode: "normal", [key]: value }]),
    ),
    ["a prompt too long", { agent: "claude", mode: "normal", prompt: "x".repeat(16385) }],
  ])("refuses a launch spec with %s as invalid-params", async (_, params) => {
    await expect(Promise.resolve().then(() => spec(params))).rejects.toMatchObject({ code: "invalid-params" });
  });

  it.each(["ghost", "gone"])("refuses a launch spec for %s, not in the roster, as not-found", async (agent) => {
    await expect(Promise.resolve().then(() => spec({ agent, mode: "normal" }))).rejects.toMatchObject({ code: "not-found" });
  });

  it("takes a role and tags edit to the roster, trimmed, and answers the profile as written", async () => {
    const { handlers, calls } = api();
    const update = (params: unknown): unknown => handlers["roster.updateProfile"]?.(params as never, ctx);
    expect(await update({ agent: "claude", role: "  Reviews code.  ", tags: [" a ", "b"] })).toEqual({ profile: { ...PROFILE, role: "Reviews code.", tags: ["a", "b"] } });
    expect(calls.at(-1)).toEqual(["updateProfile", "claude", { role: "Reviews code.", tags: ["a", "b"] }]);
    expect(await update({ agent: "claude", role: null })).toMatchObject({ profile: { id: "claude" } });
    expect(calls.at(-1)).toEqual(["updateProfile", "claude", { role: null }]);
    await expect(Promise.resolve().then(() => update({ agent: "ghost", tags: [] }))).rejects.toMatchObject({ code: "not-found" });
  });

  it.each<[string, unknown]>([
    ["no agent", { role: "x" }],
    ["nothing to change", { agent: "claude" }],
    ["a role of two lines", { agent: "claude", role: "a\nb" }],
    ["a blank role", { agent: "claude", role: "   " }],
    ["a role that is not text", { agent: "claude", role: 3 }],
    ["tags that are not a list", { agent: "claude", tags: "a" }],
    ["a tag too long", { agent: "claude", tags: ["x".repeat(25)] }],
    ["a repeated tag", { agent: "claude", tags: ["a", " a"] }],
    ["a blank tag", { agent: "claude", tags: [""] }],
  ])("refuses a profile edit with %s as invalid-params", async (_, params) => {
    await expect(Promise.resolve().then(() => api().handlers["roster.updateProfile"]?.(params as never, ctx))).rejects.toMatchObject({ code: "invalid-params" });
  });

  it("takes a mode switch to the roster with the profile edit", async () => {
    const { handlers, calls } = api();
    await handlers["roster.updateProfile"]?.({ agent: "claude", modes: { "full-autonomy": false } }, ctx);
    expect(calls.at(-1)).toEqual(["updateProfile", "claude", { modes: { "full-autonomy": false } }]);
  });

  it.each<[string, unknown]>([
    ["Normal switched off", { agent: "claude", modes: { normal: false } }],
    ["an unknown mode", { agent: "claude", modes: { yolo: true } }],
    ["a mode that is not on or off", { agent: "claude", modes: { "full-autonomy": "no" } }],
    ["no mode", { agent: "claude", modes: {} }],
  ])("refuses a modes edit with %s as invalid-params", async (_, params) => {
    await expect(Promise.resolve().then(() => api().handlers["roster.updateProfile"]?.(params as never, ctx))).rejects.toMatchObject({ code: "invalid-params" });
  });

  it("takes the hidden mark to the roster with the profile edit, and refuses one that is not true or false", async () => {
    const { handlers, calls } = api();
    await handlers["roster.updateProfile"]?.({ agent: "claude", hidden: true }, ctx);
    expect(calls.at(-1)).toEqual(["updateProfile", "claude", { hidden: true }]);
    await expect(Promise.resolve().then(() => handlers["roster.updateProfile"]?.({ agent: "claude", hidden: "yes" } as never, ctx))).rejects.toMatchObject({ code: "invalid-params" });
  });

  it("answers the unclaimed folders, re-links an orphan to one and removes an orphan, each naming the agent", async () => {
    const { handlers, calls } = api();
    expect(await handlers["roster.unclaimedFolders"]?.({} as never, ctx)).toEqual({ folders: [{ name: "w2", configDir: "Agents/w2" }] });
    expect(await handlers["roster.relink"]?.({ agent: "claude", folder: "w2" } as never, ctx)).toMatchObject({ profile: { id: "claude", configDir: "Agents/w2" }, undo: { agent: "claude", folder: "w2" } });
    expect(calls.at(-1)).toEqual(["relink", "claude", "w2"]);
    const undo = { agent: "claude", agentText: "id: claude\n", folder: "w2", profileText: "id: w2\n" };
    expect(await handlers["roster.undoRelink"]?.(undo as never, ctx)).toMatchObject({ profile: { id: "claude" } });
    expect(calls.at(-1)).toEqual(["undoRelink", undo]);
    for (const params of [{ ...undo, profileText: 3 }, { ...undo, profileText: "x".repeat(65_537) }, { ...undo, folder: "" }, { ...undo, agentText: "" }]) {
      await expect(Promise.resolve().then(() => handlers["roster.undoRelink"]?.(params as never, ctx))).rejects.toMatchObject({ code: "invalid-params" });
    }
    expect(await handlers["roster.removeOrphan"]?.({ agent: "claude" } as never, ctx)).toEqual({ agent: "claude", left: ["The alias: no"] });
    expect(calls.slice(-2)).toEqual([["removeOrphan", "claude"], ["removeLeftovers", "claude"]]);
    expect(await handlers["roster.delete"]?.({ agent: "claude" } as never, ctx)).toEqual({ agent: "claude", left: [] });
    expect(calls.at(-1)).toEqual(["deleteAgent", "claude"]);
    for (const params of [{ folder: "w2" }, { agent: "claude" }, { agent: "claude", folder: "" }]) {
      await expect(Promise.resolve().then(() => handlers["roster.relink"]?.(params as never, ctx))).rejects.toMatchObject({ code: "invalid-params" });
    }
    await expect(Promise.resolve().then(() => handlers["roster.removeOrphan"]?.({} as never, ctx))).rejects.toMatchObject({ code: "invalid-params" });
  });

  it("takes a model and effort change to the roster; null removes a key", async () => {
    const { handlers, calls } = api();
    const set = (params: unknown): unknown => handlers["roster.setModel"]?.(params as never, ctx);
    expect(await set({ agent: "claude", effort: "high" })).toMatchObject({ effort: "high" });
    expect(calls.at(-1)).toEqual(["setModel", "claude", { effort: "high" }]);
    await set({ agent: "claude", model: "claude-opus-4-8[1m]", effort: null });
    expect(calls.at(-1)).toEqual(["setModel", "claude", { model: "claude-opus-4-8[1m]", effort: null }]);
    await set({ agent: "claude", model: null });
    expect(calls.at(-1)).toEqual(["setModel", "claude", { model: null }]);
    await expect(Promise.resolve().then(() => set({ agent: "ghost", model: "opus" }))).rejects.toMatchObject({ code: "not-found" });
  });

  it.each<[string, unknown]>([
    ["no agent", { model: "opus" }],
    ["nothing to change", { agent: "claude" }],
    ["an unknown effort", { agent: "claude", effort: "max!" }],
    ["a model of two lines", { agent: "claude", model: "opus\nx" }],
    ["a model with a space", { agent: "claude", model: "opus x" }],
    ["a blank model", { agent: "claude", model: "" }],
    ["a model too long", { agent: "claude", model: "o".repeat(129) }],
  ])("refuses a model change with %s as invalid-params", async (_, params) => {
    await expect(Promise.resolve().then(() => api().handlers["roster.setModel"]?.(params as never, ctx))).rejects.toMatchObject({ code: "invalid-params" });
  });

  it("answers the connection: a project's offered agents, an agent's projects", async () => {
    const { handlers } = api();
    const agentsFor = (project: string): unknown => handlers["roster.agentsFor"]?.({ project }, ctx);
    const projectsFor = (agent: string): unknown => handlers["roster.projectsFor"]?.({ agent }, ctx);
    expect(await agentsFor("alpha")).toEqual({ agents: LISTED_AGENTS });
    expect(await agentsFor("beta")).toEqual({ agents: ["codex"] });
    expect(await agentsFor("gamma")).toEqual({ agents: [] });
    expect(await agentsFor("__workspace__")).toEqual({ agents: LISTED_AGENTS });
    await expect(Promise.resolve().then(() => agentsFor("nowhere"))).rejects.toMatchObject({ code: "not-found" });
    expect(await projectsFor("claude")).toEqual({ projects: ["alpha"] });
    expect(await projectsFor("codex")).toEqual({ projects: ["alpha", "beta"] });
    expect(await projectsFor("quiet")).toEqual({ projects: [] });
    await expect(Promise.resolve().then(() => projectsFor("ghost"))).rejects.toMatchObject({ code: "not-found" });
    await expect(Promise.resolve().then(() => handlers["roster.agentsFor"]?.({ project: "" }, ctx))).rejects.toMatchObject({ code: "invalid-params" });
    await expect(Promise.resolve().then(() => handlers["roster.projectsFor"]?.({}, ctx))).rejects.toMatchObject({ code: "invalid-params" });
  });

  it("answers every agent's connected projects at once: a hidden agent by the project setting, an orphan left out", async () => {
    const { handlers } = api(["claude", "codex", "locked", "quiet", "gone"]);
    expect(await handlers["roster.connections"]?.({}, ctx)).toEqual({
      connections: [
        { agent: "claude", projects: ["alpha"] },
        { agent: "codex", projects: ["alpha", "beta"] },
        { agent: "locked", projects: ["alpha"] },
        { agent: "quiet", projects: ["alpha", "beta"] },
      ],
    });
  });

  it("answers no connected project to any agent while no workspace is open", async () => {
    const { handlers } = api(["claude", "codex"], "No workspace is open.");
    expect(await handlers["roster.connections"]?.({}, ctx)).toEqual({ connections: [{ agent: "claude", projects: [] }, { agent: "codex", projects: [] }] });
  });
});

describe("the skills links API", () => {
  const ctx = { from: "pomade-agents" };
  it("passes a link and an unlink on to the catalog", async () => {
    const { handlers, calls } = api();
    await handlers["skills.link"]?.({ agent: "claude-pm", name: "grill-me", target: "Agents/_shared/skills/grill-me" }, ctx);
    expect(calls.at(-1)).toEqual(["link", "claude-pm", "grill-me", "Agents/_shared/skills/grill-me"]);
    await handlers["skills.unlink"]?.({ agent: "claude-pm", name: "grill-me" }, ctx);
    expect(calls.at(-1)).toEqual(["unlink", "claude-pm", "grill-me"]);
  });

  it.each<[string, string, unknown]>([
    ["skills.link", "no agent", { name: "x", target: "y" }],
    ["skills.link", "no name", { agent: "a", target: "y" }],
    ["skills.link", "no target", { agent: "a", name: "x" }],
    ["skills.link", "a target that is not text", { agent: "a", name: "x", target: 3 }],
    ["skills.unlink", "no name", { agent: "a" }],
    ["skills.unlink", "params that are not an object", "a"],
  ])("refuses %s with %s as invalid-params", async (method, _, params) => {
    await expect(Promise.resolve().then(() => api().handlers[method]?.(params as never, ctx))).rejects.toMatchObject({ code: "invalid-params" });
  });
});
