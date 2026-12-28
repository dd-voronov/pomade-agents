import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { HostError } from "pomade-kit/sdk";
import { createTestProvider } from "pomade-kit/fake-host";
import type { AgentTabInfo, ProviderSession } from "pomade-kit/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WatchChoice } from "../../shared/session-settings.ts";
import type { Session, SessionSummary, SessionsChanged } from "../../shared/sessions.ts";
import { testSummary } from "../../shared/test-sessions.ts";
import { createRealPaths } from "../core/real-paths.ts";
import { SESSIONS_FOLDER, SETTINGS_FILE, openRecordStore, type RecordStore } from "../records/record-store.ts";
import type { SummariesAnswer } from "../stores/session-store.ts";
import type { ProjectPlace } from "./attribution.ts";
import { createBoundTabs, type BoundTabs } from "./bound-tabs.ts";
import { createLiveState, followTabs, type LiveState } from "./live-state.ts";
import { startProviderLive } from "./provider-live.ts";
import { startReports, type Reports } from "./reports.ts";
import { startSessionData, type SessionData, type SessionDataOptions, type SummarySource, type WatchRule } from "./session-data.ts";

const SOON = { timeout: 2000, interval: 20 };
const FIRST_RUN = "2026-11-17T12:00:00.000Z";

/** The session store as the session data sees it: every answer whole. */
function fakeSource(): SummarySource & { put(...s: SessionSummary[]): void; drop(transcript: string): void; indexed(): void } {
  const summaries = new Map<string, SessionSummary>();
  const listeners = new Set<(changed: SessionsChanged) => void>();
  let revision = 0;
  let indexing = true;
  const changed = (): void => {
    revision += 1;
    for (const listener of listeners) listener({ epoch: "store", revision });
  };
  return {
    answer: (): SummariesAnswer => ({ epoch: "store", revision, full: true, summaries: [...summaries.values()], removed: [], indexing }),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    put(...list) {
      for (const s of list) summaries.set(s.transcript, s);
      changed();
    },
    reread: () => Promise.resolve(),
    drop(transcript) {
      summaries.delete(transcript);
      changed();
    },
    indexed() {
      indexing = false;
      changed();
    },
  };
}

const agentTab = (tabId: string, sessionId: string): AgentTabInfo => ({ tabId, projectId: "beta", agentId: "claude", cwd: null, launchedAt: null, sessionId, title: "Claude", titleSource: "default", unnamed: false, state: "idle" });

describe("the session data", () => {
  let dir: string;
  let dataDir: string;
  let ws: string;
  let records: RecordStore | null = null;
  let data: SessionData | null = null;
  let reports: Reports | null = null;
  let live: LiveState = createLiveState(() => clock);
  /** Session id → when its agent crashed, and who hears of a change (`crash`). */
  const crashedAt = new Map<string, string>();
  let heardCrash: (id: string) => void = () => undefined;
  const crash = (id: string, at: string | null): void => {
    if (at === null) crashedAt.delete(id);
    else crashedAt.set(id, at);
    heardCrash(id);
  };
  const crashes: SessionDataOptions["crashes"] = {
    ofSession: (id) => crashedAt.get(id) ?? null,
    dismiss: (id) => {
      crash(id, null);
      return Promise.resolve();
    },
    onChange(listener) {
      heardCrash = listener;
      return () => undefined;
    },
  };
  let tabs: BoundTabs = createBoundTabs();
  let clock = new Date(FIRST_RUN);
  const lines: string[] = [];

  const PROJECTS = (): ProjectPlace[] => [
    { id: "alpha", root: "Projects/alpha", folder: `${ws}/Projects/alpha` },
    { id: "twin", root: "Projects/alpha", folder: `${ws}/Projects/alpha` },
    { id: "beta", root: "Projects/beta", folder: `${ws}/Projects/beta` },
  ];
  const summary = (id: string, patch: Partial<SessionSummary> = {}): SessionSummary =>
    testSummary({ id, transcript: `/store/${id}.jsonl`, cwd: `${ws}/Projects/beta`, startedAt: "2026-11-10T00:00:00.000Z", ...patch });
  const fileOf = (id: string): string => join(dataDir, SESSIONS_FOLDER, `${id}.yaml`);

  let watch: WatchChoice = "all";
  let watchChanged = (): void => undefined;
  const setWatch = (choice: WatchChoice): void => {
    watch = choice;
    watchChanged();
  };
  const watching: WatchRule = {
    watch: () => watch,
    onChange: (listener) => {
      watchChanged = listener;
      return () => undefined;
    },
  };

  async function start(source: SummarySource, withRecords = true): Promise<SessionData> {
    records = withRecords ? await openRecordStore({ dataDir, now: () => clock, log: (l) => lines.push(l) }) : null;
    live = createLiveState(() => clock);
    tabs = createBoundTabs();
    const quiet = { present: () => false, launched: () => undefined, reported: () => Promise.resolve(), onChange: () => () => undefined };
    const roster = { answer: () => ({ epoch: "r", revision: 0, agents: [], profilesOff: null }), refresh: () => Promise.resolve(), onChange: () => () => undefined, claimProblem: () => Promise.resolve(null) };
    reports = startReports({ store: records, noRecords: "No workspace is open", roster, starts: quiet, running: startProviderLive({ live, agentOf: () => null, log: (l) => lines.push(l) }), log: (l) => lines.push(l) });
    data = startSessionData({ summaries: source, records, noRecords: "No workspace is open", live, crashes, tabs, reports, watching, realPath: createRealPaths(), workspaces: [ws], now: () => clock, log: (l) => lines.push(l) });
    return data;
  }

  const session = (id: string): Session | undefined => data?.answer().sessions.find((s) => s.id === id);
  const status = (id: string): string | undefined => session(id)?.record?.status;

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "pa-data-")));
    ws = join(dir, "ws");
    dataDir = join(ws, "Apps", "pomade-agents");
    clock = new Date(FIRST_RUN);
    crashedAt.clear();
    lines.length = 0;
    watch = "all";
  });

  afterEach(async () => {
    data?.stop();
    data = null;
    reports?.stop();
    reports = null;
    await records?.stop();
    records = null;
    // A write that a stopped part had begun may still end.
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it("with only the workspace watched, a session started elsewhere leaves with its record as it was, and is back as it was", async () => {
    const outside = join(dir, "elsewhere");
    await mkdir(join(ws, "Projects/beta"), { recursive: true });
    await mkdir(outside, { recursive: true });
    await symlink(join(ws, "Projects/beta"), join(dir, "link-in"));
    await symlink(outside, join(ws, "link-out"));
    const source = fakeSource();
    const texts = { firstMessage: { text: "Hello", at: null } };
    source.put(summary("in", texts), summary("linked", { ...texts, cwd: join(dir, "link-in") }), summary("out", { ...texts, cwd: outside }), summary("beside", { ...texts, cwd: `${ws}-other` }), summary("nowhere", { ...texts, cwd: null }), summary("empty", { cwd: outside }));
    source.indexed();
    const d = await start(source);
    await vi.waitFor(() => expect(["in", "linked", "out", "beside"].map(status)).toEqual(["finished", "finished", "finished", "finished"]), SOON);
    await d.changeStatus(["out"], "done", "Shipped");
    const before = session("out");
    const file = await readFile(fileOf("out"), "utf8");
    expect(d.counts()).toEqual({ all: 5, workspace: 2 });
    const since = d.answer();

    setWatch("workspace");
    const changes = d.answer({ epoch: since.epoch, revision: since.revision });
    expect(changes.removed.sort()).toEqual(["beside", "empty", "nowhere", "out"]);
    expect(d.list().map(({ id }) => id).sort()).toEqual(["in", "linked"]);
    expect(d.get("out")).toBeUndefined();
    await expect(d.changeStatus(["out"], "active")).rejects.toMatchObject({ code: "not-found" });
    // Whatever its transcript does, its record stays; a new one there gets none.
    source.put(summary("out", { ...texts, cwd: outside, agent: "claude-libra", lastActiveAt: "2026-11-18T10:00:00.000Z" }), summary("new-out", { ...texts, cwd: outside, startedAt: "2026-11-18T00:00:00.000Z" }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await readFile(fileOf("out"), "utf8")).toBe(file);
    await expect(readFile(fileOf("new-out"), "utf8")).rejects.toThrow("ENOENT");

    source.put(summary("out", { ...texts, cwd: outside }));
    setWatch("all");
    expect(session("out")).toEqual(before);
    await vi.waitFor(() => expect(status("new-out")).toBe("active"), SOON);
    expect(await readFile(fileOf("out"), "utf8")).toBe(file);
  });

  it("with only the workspace watched, lists a session from elsewhere while Pomade holds it, and follows its end", async () => {
    const source = fakeSource();
    source.put(summary("out", { cwd: "/elsewhere", firstMessage: { text: "Hello", at: null }, startedAt: "2026-11-18T00:00:00.000Z" }));
    source.indexed();
    const d = await start(source);
    await vi.waitFor(() => expect(status("out")).toBeDefined(), SOON);
    await d.changeStatus(["out"], "active");
    const tab = { ...agentTab("t1", "out"), cwd: "/elsewhere" };
    tabs.list([tab]);
    setWatch("workspace");
    expect(session("out")).toBeDefined();
    expect(d.counts()).toEqual({ all: 1, workspace: 1 });
    tabs.changed({ ...tab, state: "exited" }, false);
    expect(session("out")).toBeDefined();
    tabs.changed(tab, true);
    expect(session("out")).toBeUndefined();
    await d.happened("out", "tab-closed");
    setWatch("all");
    expect(status("out")).toBe("finished");
  });

  it("with only the workspace watched, lists a session from elsewhere while its crash waits for the user, and never a provider's for one", async () => {
    const source = fakeSource();
    const elsewhere = { cwd: "/elsewhere", firstMessage: { text: "Hello", at: null } };
    source.put(summary("out", elsewhere), summary("theirs", elsewhere));
    source.indexed();
    const d = await start(source);
    await reports?.reportSessions("harbor", { sessions: [{ id: "theirs", member: "m", role: { id: "hand", label: "Hand", labelMany: "Hands" }, place: { project: "beta" } }] });
    crash("out", FIRST_RUN);
    crash("theirs", FIRST_RUN);
    setWatch("workspace");
    expect(d.list().map(({ id }) => id)).toEqual(["out"]);
    expect(session("out")?.crashedAt).toBe(FIRST_RUN);
    expect(d.counts()).toEqual({ all: 2, workspace: 1 });
    const { epoch, revision } = d.answer();
    crash("out", null);
    expect(d.answer({ epoch, revision }).removed).toEqual(["out"]);
    expect(session("out")).toBeUndefined();
  });

  it("answers a status set on a session listed only for its crash without it: it has left the list", async () => {
    const source = fakeSource();
    const texts = { firstMessage: { text: "Hello", at: null } };
    source.put(summary("out", { ...texts, cwd: "/elsewhere" }), summary("in", { ...texts, cwd: ws }));
    source.indexed();
    const d = await start(source);
    await vi.waitFor(() => expect(["out", "in"].map(status)).toEqual(["finished", "finished"]), SOON);
    crash("out", FIRST_RUN);
    setWatch("workspace");
    expect(session("out")).toBeDefined();
    expect((await d.changeStatus(["out", "in"], "done")).map(({ id }) => id)).toEqual(["in"]);
    expect(session("out")).toBeUndefined();
  });

  it("knows a session that is not watched, and tells when a new one came", async () => {
    const source = fakeSource();
    source.put(summary("in"), summary("out", { cwd: "/elsewhere" }), summary("trial", { cwd: "/private/tmp/quizlab" }));
    source.indexed();
    watch = "workspace";
    const d = await start(source, false);
    expect(d.list().map(({ id }) => id)).toEqual(["in"]);
    expect([d.get("out"), d.known("out")?.id, d.known("none")]).toEqual([undefined, "out", undefined]);
    expect(d.allKnown().map(({ id }) => id).sort()).toEqual(["in", "out", "trial"]);
    expect(["in", "out", "trial", "none"].map((id) => d.kindOf(id))).toEqual(["yours", "yours", "test", null]);
    const { epoch, revision } = d.answer();
    source.put(summary("new-out", { cwd: "/elsewhere" }));
    expect(d.answer({ epoch, revision })).toMatchObject({ full: false, revision: revision + 1, sessions: [], removed: [] });
    expect(d.known("new-out")).toBeDefined();
    // Its growth is nobody's news, nor is its original's end.
    source.put(summary("new-out", { cwd: "/elsewhere", lastActiveAt: "2026-11-18T10:00:00.000Z" }));
    source.put(summary("new-out", { cwd: "/elsewhere", lastActiveAt: "2026-11-18T10:00:00.000Z", fromCopy: true }));
    expect(d.answer({ epoch, revision }).revision).toBe(revision + 1);
    expect(d.known("new-out")?.summary.fromCopy).toBe(true);
  });

  it("says what may hold a session: its tab in any state, what runs it, and what runs in its place with no session known", async () => {
    const source = fakeSource();
    const cwd = `${ws}/Projects/beta`;
    source.put(summary("a", { cwd, agent: "claude" }));
    source.indexed();
    const d = await start(source);
    await vi.waitFor(() => expect(status("a")).toBe("finished"), SOON);
    expect(d.mayBeHeld("a")).toBeNull();
    d.tabsKnown([]);
    expect(d.mayBeHeld("a")).toBe(false);
    tabs.list([{ ...agentTab("t1", "a"), state: "exited" }]);
    expect(d.mayBeHeld("a")).toBe(true);
    tabs.list([]);
    expect(d.mayBeHeld("a")).toBe(false);
    const entry = { agent: "claude", cwd, projectId: "beta", state: "working", job: null, terminal: null } as const;
    for (const [source_, sessionId, where, held] of [["run", "a", "/else", true], ["provider", "a", null, true], ["run", null, cwd, true], ["run", null, null, true], ["run", null, "/else", false], ["run", "b", cwd, false]] as const) {
      live.put(source_, "k", { ...entry, sessionId, cwd: where });
      expect(d.mayBeHeld("a"), `${source_} ${sessionId} ${where}`).toBe(held);
      live.put(source_, "k", null);
    }
    d.tabsKnown(null);
    expect(d.mayBeHeld("a")).toBeNull();
    expect(d.mayBeHeld("unknown")).toBeNull();
  });

  it("on the first run records every session found as Finished once indexing ends, then writes adoptedAt; later sessions start Active", async () => {
    const source = fakeSource();
    source.put(summary("old1"), summary("old2", { startedAt: "2026-11-18T00:00:00.000Z" }));
    const d = await start(source);
    expect(d.answer()).toMatchObject({ indexing: true, recordsOff: null });
    expect(session("old1")?.record).toBeNull();
    expect(await readdir(join(dataDir, SESSIONS_FOLDER))).toEqual([]);

    source.indexed();
    await expect.poll(() => readFile(join(dataDir, SETTINGS_FILE), "utf8").catch(() => ""), SOON).toBe(`adoptedAt: ${FIRST_RUN}\n`);
    await expect.poll(() => [status("old1"), status("old2")], SOON).toEqual(["finished", "finished"]);
    expect(await readFile(fileOf("old1"), "utf8")).toContain(`status: finished\nmoved:\n  to: finished\n  why: first-run\n  at: ${FIRST_RUN}\n`);
    expect(session("old1")?.record?.outsidePomade).toBeUndefined();
    // Said once the settings file is written, a moment after its text can be read.
    await expect.poll(() => lines.join("\n"), SOON).toContain("first run — 2 existing sessions recorded as Finished");

    clock = new Date("2026-11-17T13:00:00.000Z");
    source.put(summary("new", { startedAt: "2026-11-17T12:30:00.000Z" }));
    await expect.poll(() => status("new"), SOON).toBe("active");
    expect(session("new")?.record).toMatchObject({ outsidePomade: true, updated: "2026-11-17T13:00:00.000Z" });
  });

  it("adopts nothing on a first run with no sessions, and starts the first later one Active", async () => {
    const source = fakeSource();
    await start(source);
    source.indexed();
    await expect.poll(() => readFile(join(dataDir, SETTINGS_FILE), "utf8").catch(() => ""), SOON).toBe(`adoptedAt: ${FIRST_RUN}\n`);
    source.put(summary("first", { startedAt: "2026-11-17T12:00:01.000Z" }));
    await expect.poll(() => status("first"), SOON).toBe("active");
  });

  it("starts a session it sees after the first run Finished when it started before it (its record went missing, or another Mac's)", async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, SETTINGS_FILE), `adoptedAt: ${FIRST_RUN}\n`);
    const source = fakeSource();
    source.put(summary("before", { startedAt: "2026-11-01T00:00:00.000Z" }), summary("after", { startedAt: "2026-11-18T00:00:00.000Z" }));
    await start(source);
    await expect.poll(() => [status("before"), status("after")], SOON).toEqual(["finished", "active"]);
  });

  it("records the tab that first ran a session, whether the binding comes before or after the record, and so places it", async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, SETTINGS_FILE), `adoptedAt: ${FIRST_RUN}\n`);
    const source = fakeSource();
    const d = await start(source);
    d.setProjects(PROJECTS());
    const later = { cwd: `${ws}/Projects/alpha`, startedAt: "2026-11-18T00:00:00.000Z" };

    d.bind("early", "twin");
    source.put(summary("early", later));
    await expect.poll(() => session("early")?.record?.launchedFrom, SOON).toBe("twin");
    expect(session("early")?.record?.outsidePomade).toBeUndefined();
    expect(session("early")?.attribution).toEqual({ projects: ["twin"], by: "launched", sharedFolder: false });

    source.put(summary("late", later));
    await expect.poll(() => session("late")?.record?.outsidePomade, SOON).toBe(true);
    expect(session("late")?.attribution).toEqual({ projects: ["alpha", "twin"], by: "folder", sharedFolder: true });
    d.bind("late", "alpha");
    d.bind("late", "twin");
    await expect.poll(() => session("late")?.attribution.projects, SOON).toEqual(["alpha"]);
    expect(session("late")?.record).toMatchObject({ launchedFrom: "alpha", project: "alpha", projectRoot: "Projects/alpha" });
    expect(session("late")?.record?.outsidePomade).toBeUndefined();
    expect(await readFile(fileOf("late"), "utf8")).not.toContain("outsidePomade");
  });

  it("marks a session a Runner run started, whether the mark comes before its record or after, changing only that key", async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, SETTINGS_FILE), `adoptedAt: ${FIRST_RUN}\n`);
    const source = fakeSource();
    const d = await start(source);
    const later = { startedAt: "2026-11-18T00:00:00.000Z" };

    d.markStartedByRunner("early", "Morning summary");
    source.put(summary("early", later));
    await expect.poll(() => session("early")?.record?.startedByRunner, SOON).toEqual({ job: "Morning summary" });
    expect(await readFile(fileOf("early"), "utf8")).toContain("startedByRunner:\n  job: Morning summary\n");

    source.put(summary("late", later));
    await expect.poll(() => session("late")?.record?.status, SOON).toBe("active");
    const text = `# kept by hand\n${await readFile(fileOf("late"), "utf8")}`;
    await writeFile(fileOf("late"), text);
    await expect.poll(async () => (await readFile(fileOf("late"), "utf8")).startsWith("# kept by hand"), SOON).toBe(true);
    await expect.poll(() => session("late")?.record !== null, SOON).toBe(true);
    d.markStartedByRunner("late", "Nightly");
    await expect.poll(() => session("late")?.record?.startedByRunner, SOON).toEqual({ job: "Nightly" });
    const marked = await readFile(fileOf("late"), "utf8");
    const others = (t: string): string[] => t.split("\n").filter((line) => !line.startsWith("updated:") && !line.startsWith("startedByRunner:") && !line.startsWith("  job:"));
    expect(others(marked)).toEqual(others(text));
    expect(marked).toContain("startedByRunner:\n  job: Nightly\n");
  });

  it("joins a report made before the transcript, follows its task once per closing, and tells the status listeners all but a closing from before the first report", async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, SETTINGS_FILE), `adoptedAt: ${FIRST_RUN}\n`);
    const source = fakeSource();
    const d = await start(source);
    d.setProjects(PROJECTS());
    const moves: [string, string][] = [];
    d.onStatusChange(({ from, to }) => moves.push([from, to]));
    const role = { id: "crewmate", label: "Crewmate", labelMany: "Crewmates" };
    const task = { id: "quiz-3", label: "QUIZ-3" };
    const report = (closed: boolean) => ({ sessions: [{ id: "crew", member: "m", role, task: { ...task, closed }, place: { project: "alpha" }, startedBy: "mine" }] });
    const tell = (closed: boolean) => reports?.reportSessions("harbor", report(closed));

    expect(await tell(true)).toEqual([]);
    expect(session("crew")).toBeUndefined();
    source.put(summary("crew", { startedAt: "2026-11-18T00:00:00.000Z" }));
    await expect.poll(() => status("crew"), SOON).toBe("done");
    expect(session("crew")).toMatchObject({
      attribution: { projects: ["alpha"], by: "reported" },
      record: { project: "alpha", projectRoot: "Projects/alpha", closedTask: { id: "quiz-3", madeDone: true } },
      reported: { app: "harbor", agent: null, member: "m", role, task: { ...task, closed: true }, group: null, startedBy: "mine", page: null },
    });
    await tell(false);
    await expect.poll(() => status("crew"), SOON).toBe("active");
    await tell(true);
    await expect.poll(() => status("crew"), SOON).toBe("done");
    await d.changeStatus(["crew"], "on-hold");
    // The same report again: nothing moves, the revision included.
    const { revision } = d.answer();
    await tell(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect([d.answer().revision, status("crew")]).toEqual([revision, "on-hold"]);
    await tell(false);
    await expect.poll(() => session("crew")?.record?.closedTask, SOON).toBeUndefined();
    expect(status("crew")).toBe("on-hold");
    expect(moves).toEqual([["done", "active"], ["active", "done"], ["done", "on-hold"]]);

    expect((await d.moveToProject("crew", "beta")).attribution).toMatchObject({ projects: ["beta"], by: "override" });
    expect((await d.moveToProject("crew", null)).attribution).toMatchObject({ projects: ["alpha"], by: "reported" });
  });

  it("lists a session with a transcript once and by its transcript, whether it or a report with \"own\" came first, and by its report's live state", async () => {
    const source = fakeSource();
    const d = await start(source);
    const [, , lookout] = createTestProvider({ projectId: "alpha" }).reports.started as [unknown, unknown, ProviderSession];
    expect(lookout.own?.usage.length).toBeGreaterThan(0);
    const { live: _live, ...over } = lookout;
    const tell = (id: string, live?: "working") => reports?.reportSessions("harbor", { sessions: [{ ...over, id, member: id, ...(live === undefined ? {} : { live: { state: live } }) }] });
    expect(await tell("report-first", "working")).toEqual([]);
    expect(d.answer().sessions).toEqual([]);
    for (const id of ["report-first", "transcript-first"]) source.put(summary(id, { costUsd: 1.5 }));
    expect(await tell("transcript-first", "working")).toEqual([]);

    await expect.poll(() => d.answer().sessions.map((s) => [s.id, s.summary.agent, s.summary.costUsd, s.reported?.member, s.live]).sort(), SOON).toEqual([
      ["report-first", "claude", 1.5, "report-first", "working"],
      ["transcript-first", "claude", 1.5, "transcript-first", "working"],
    ]);
    await tell("report-first");
    expect(session("report-first")?.live).toBe("closed");
  });

  it("knows a session of a provider's own folder as its app's, reported or not, and not as one from outside Pomade", async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, SETTINGS_FILE), `adoptedAt: ${FIRST_RUN}\n`);
    const source = fakeSource();
    const d = await start(source);
    const { agent } = createTestProvider();
    source.put(summary("known", { agent: agent.id }));
    await expect.poll(() => session("known")?.startedByApp, SOON).toBeNull();
    await reports?.reportAgent("harbor", { ...agent, folder: "Harbor-agent" });
    // The claim reaches a session listed before it.
    await expect.poll(() => session("known")?.startedByApp, SOON).toBe("harbor");
    source.put(summary("own", { agent: agent.id, startedAt: "2026-11-18T00:00:00.000Z" }), summary("mine", { startedAt: "2026-11-18T00:00:00.000Z" }));
    await expect.poll(() => [status("own"), status("mine")], SOON).toEqual(["active", "active"]);
    expect(d.answer().sessions.filter((s) => s.id !== "known").map((s) => [s.id, s.startedByApp, s.reported, s.record?.outsidePomade]).sort()).toEqual([["mine", null, null, true], ["own", "harbor", null, undefined]]);
  });

  it("sets statuses and notes in bulk, renames (telling the name listeners) and moves, writing the records", async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, SETTINGS_FILE), `adoptedAt: ${FIRST_RUN}\n`);
    const source = fakeSource();
    source.put(summary("a"), summary("b"), summary("c", { cwd: `${ws}/Projects/alpha` }));
    const d = await start(source);
    d.setProjects(PROJECTS());
    await expect.poll(() => ["a", "b", "c"].map(status), SOON).toEqual(["finished", "finished", "finished"]);

    const held = await d.changeStatus(["a", "b"], "on-hold", "  waiting for review ");
    expect(held.map((s) => [s.id, s.record?.status, s.record?.note])).toEqual([
      ["a", "on-hold", "waiting for review"],
      ["b", "on-hold", "waiting for review"],
    ]);
    expect(await readFile(fileOf("a"), "utf8")).toContain("note: waiting for review");
    expect((await d.changeStatus(["a"], "active"))[0]?.record?.note).toBe("waiting for review");
    expect((await d.changeStatus(["a"], "done", null))[0]?.record?.note).toBeUndefined();

    const named: [string, string | null][] = [];
    d.onNameChange((id, name) => named.push([id, name]));
    expect((await d.rename("a", " Grill ")).record?.name).toBe("Grill");
    expect((await d.rename("a", null)).record?.name).toBeUndefined();
    expect(named).toEqual([
      ["a", "Grill"],
      ["a", null],
    ]);

    // A fork: its parent, and a name unless it has one already.
    expect((await d.recordFork("a", "b", "Grill (fork)")).record).toMatchObject({ name: "Grill (fork)", forkedFrom: "b" });
    expect(await readFile(fileOf("a"), "utf8")).toContain("forkedFrom: b\n");
    expect((await d.recordFork("a", "c", "Other (fork)")).record).toMatchObject({ name: "Grill (fork)", forkedFrom: "c" });
    expect((await d.recordFork("b", "c", null)).record?.name).toBeUndefined();
    expect(named.slice(2)).toEqual([
      ["a", "Grill (fork)"],
      ["a", "Grill (fork)"],
      ["b", null],
    ]);

    // A name for an unnamed session: one with a name keeps it, and the listeners hear which it is.
    expect((await d.nameUnnamed("b", " T-7 Search ")).record?.name).toBe("T-7 Search");
    expect((await d.nameUnnamed("b", "Other")).record?.name).toBe("T-7 Search");
    expect(named.slice(5)).toEqual([
      ["b", "T-7 Search"],
      ["b", "T-7 Search"],
    ]);

    expect((await d.moveToProject("c", "beta")).attribution).toEqual({ projects: ["beta"], by: "override", sharedFolder: false });
    expect(await readFile(fileOf("c"), "utf8")).toMatch(/project: beta\nprojectRoot: Projects\/beta\n(.*\n)*projectOverride: true\n/);
    expect((await d.moveToProject("c", "__workspace__")).attribution).toEqual({ projects: [], by: "override", sharedFolder: false });
    const back = await d.moveToProject("c", null);
    expect(back.attribution).toEqual({ projects: ["alpha", "twin"], by: "folder", sharedFolder: true });
    expect(back.record).toMatchObject({ project: "alpha", projectRoot: "Projects/alpha" });
    expect(back.record?.projectOverride).toBeUndefined();

    await expect(d.moveToProject("c", "nowhere")).rejects.toMatchObject({ code: "not-found" });
    await expect(d.changeStatus(["a", "ghost"], "done")).rejects.toMatchObject({ code: "not-found" });
    expect(status("a")).toBe("done");
  });

  it("tells its listeners every status changeStatus changes, from what to what, and nothing for one that stays", async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, SETTINGS_FILE), `adoptedAt: ${FIRST_RUN}\n`);
    const source = fakeSource();
    source.put(summary("a"), summary("b"));
    const d = await start(source);
    await expect.poll(() => ["a", "b"].map(status), SOON).toEqual(["finished", "finished"]);
    const heard: unknown[] = [];
    const unsubscribe = d.onStatusChange((change) => heard.push(change));

    await d.changeStatus(["a", "b"], "on-hold");
    await d.changeStatus(["a"], "on-hold", "a note only");
    clock = new Date("2026-11-17T12:05:00.000Z");
    await d.changeStatus(["a"], "active");
    expect(heard).toEqual([
      { id: "a", from: "finished", to: "on-hold", at: FIRST_RUN },
      { id: "b", from: "finished", to: "on-hold", at: FIRST_RUN },
      { id: "a", from: "on-hold", to: "active", at: "2026-11-17T12:05:00.000Z" },
    ]);
    unsubscribe();
    await d.changeStatus(["b"], "done");
    expect(heard).toHaveLength(3);
    expect(d.get("b")?.record?.status).toBe("done");
    expect(d.get("ghost")).toBeUndefined();
  });

  it("refreshes the project root after a rename and keeps the session in its project", async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, SETTINGS_FILE), `adoptedAt: ${FIRST_RUN}\n`);
    const source = fakeSource();
    source.put(summary("s", { cwd: `${ws}/Projects/beta/src` }));
    const d = await start(source);
    d.setProjects(PROJECTS());
    await expect.poll(() => session("s")?.record?.projectRoot, SOON).toBe("Projects/beta");
    d.setProjects(PROJECTS().map((p) => (p.id === "beta" ? { ...p, root: "Projects/gamma", folder: `${ws}/Projects/gamma` } : p)));
    await expect.poll(() => session("s")?.record?.projectRoot, SOON).toBe("Projects/gamma");
    expect(session("s")?.attribution).toEqual({ projects: ["beta"], by: "remembered", sharedFolder: false });
    expect(await readFile(fileOf("s"), "utf8")).toContain("projectRoot: Projects/gamma");
  });

  it("follows the agent its store belongs to — a re-link, then its Undo — in the session, the change notices and the record", async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, SETTINGS_FILE), `adoptedAt: ${FIRST_RUN}\n`);
    const source = fakeSource();
    source.put(summary("s", { agent: "claude-writer-v2" }));
    const d = await start(source);
    d.setProjects(PROJECTS());
    await expect.poll(() => readFile(fileOf("s"), "utf8").catch(() => ""), SOON).toContain("agent: claude-writer-v2\n");
    const before = d.answer();
    source.put(summary("s", { agent: "claude-writer" }));
    const delta = d.answer({ epoch: before.epoch, revision: before.revision });
    expect(delta.sessions.map((s) => [s.id, s.summary.agent])).toEqual([["s", "claude-writer"]]);
    await expect.poll(() => readFile(fileOf("s"), "utf8"), SOON).toContain("agent: claude-writer\n");
    await expect.poll(() => session("s")?.record?.agent, SOON).toBe("claude-writer");
    source.put(summary("s", { agent: "claude-writer-v2" }));
    await expect.poll(() => readFile(fileOf("s"), "utf8"), SOON).toContain("agent: claude-writer-v2\n");
    expect(session("s")?.summary.agent).toBe("claude-writer-v2");
  });

  it("places a session started through a symlinked folder in the project the folder is in, keeping the folder as recorded", async () => {
    await mkdir(join(ws, "Projects", "beta", "src"), { recursive: true });
    await symlink(join(ws, "Projects", "beta"), join(dir, "beta-link"));
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, SETTINGS_FILE), `adoptedAt: ${FIRST_RUN}\n`);
    const source = fakeSource();
    source.put(summary("s", { cwd: join(dir, "beta-link", "src") }));
    const d = await start(source);
    d.setProjects(PROJECTS());
    await expect.poll(() => session("s")?.record?.project, SOON).toBe("beta");
    expect(session("s")).toMatchObject({ attribution: { projects: ["beta"], by: "folder" }, folderInProject: "src" });
    expect(session("s")?.record?.cwd).toBe(join(dir, "beta-link", "src"));
  });

  it("leaves an unreadable record alone, refuses changes to it, and takes it back once fixed", async () => {
    await mkdir(join(dataDir, SESSIONS_FOLDER), { recursive: true });
    await writeFile(join(dataDir, SETTINGS_FILE), `adoptedAt: ${FIRST_RUN}\n`);
    await writeFile(fileOf("s"), "id: s\nstatus: [broken\n");
    const source = fakeSource();
    source.put(summary("s"));
    const d = await start(source);
    d.setProjects(PROJECTS());
    await expect.poll(() => session("s")?.recordProblem ?? null, SOON).toContain("not valid YAML");
    expect(session("s")?.record).toBeNull();
    const refused = d.changeStatus(["s"], "done");
    await expect(refused).rejects.toBeInstanceOf(HostError);
    await expect(refused).rejects.toMatchObject({ code: "io-error" });
    expect(await readFile(fileOf("s"), "utf8")).toBe("id: s\nstatus: [broken\n");

    await writeFile(fileOf("s"), "id: s\nprovider: claude-code\nagent: claude\nstatus: on-hold\n");
    await expect.poll(() => status("s"), SOON).toBe("on-hold");
    expect(session("s")?.recordProblem).toBeNull();
    await expect.poll(() => readFile(fileOf("s"), "utf8"), SOON).toContain("project: beta");
  });

  it("drops a session whose transcript is gone, keeps its record, and joins it again when the transcript is back", async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, SETTINGS_FILE), `adoptedAt: ${FIRST_RUN}\n`);
    const source = fakeSource();
    source.put(summary("s"));
    const d = await start(source);
    await expect.poll(() => status("s"), SOON).toBe("finished");
    await d.changeStatus(["s"], "on-hold", "keep me");
    const before = d.answer();

    source.drop("/store/s.jsonl");
    await expect.poll(() => session("s"), SOON).toBeUndefined();
    expect(d.answer({ epoch: before.epoch, revision: before.revision })).toMatchObject({ full: false, sessions: [], removed: ["s"] });
    expect(await readFile(fileOf("s"), "utf8")).toContain("note: keep me");
    await expect(d.changeStatus(["s"], "done")).rejects.toMatchObject({ code: "not-found" });

    source.put(summary("s", { transcript: "/store/moved/s.jsonl" }));
    await expect.poll(() => session("s")?.record?.note, SOON).toBe("keep me");
    await expect.poll(() => session("s")?.record?.transcript, SOON).toBe("/store/moved/s.jsonl");
    expect(status("s")).toBe("on-hold");
  });

  it("answers only what changed since a revision", async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, SETTINGS_FILE), `adoptedAt: ${FIRST_RUN}\n`);
    const source = fakeSource();
    source.put(summary("a"), summary("b"));
    const d = await start(source);
    await expect.poll(() => [status("a"), status("b")], SOON).toEqual(["finished", "finished"]);
    const notices: SessionsChanged[] = [];
    d.onChange((n) => notices.push(n));
    const before = d.answer();
    await d.rename("b", "Bee");
    const delta = d.answer({ epoch: before.epoch, revision: before.revision });
    expect(delta).toMatchObject({ full: false, removed: [] });
    expect(delta.sessions.map((s) => s.id)).toEqual(["b"]);
    expect(d.answer({ epoch: "another", revision: 0 }).full).toBe(true);
    await expect.poll(() => notices.at(-1)?.revision, SOON).toBe(d.answer().revision);
  });

  it("answers each session's live state, and a change of it as a change since a revision with a notice", async () => {
    const source = fakeSource();
    source.put(summary("a"), summary("b"));
    source.indexed();
    const d = await start(source, false);
    expect(session("a")).toMatchObject({ live: "closed", liveSince: null });
    const notices: SessionsChanged[] = [];
    d.onChange((n) => notices.push(n));
    const before = d.answer();

    clock = new Date("2026-11-17T12:30:00.000Z");
    const followed = followTabs(live);
    followed.list([{ tabId: "t", projectId: "beta", agentId: "claude", cwd: `${ws}/Projects/beta`, launchedAt: null, sessionId: "a", title: "Claude", titleSource: "default", unnamed: false, state: "working" }]);
    const delta = d.answer({ epoch: before.epoch, revision: before.revision });
    expect(delta.sessions.map((s) => [s.id, s.live, s.liveSince])).toEqual([["a", "working", "2026-11-17T12:30:00.000Z"]]);
    await expect.poll(() => notices.at(-1)?.revision, SOON).toBe(d.answer().revision);

    followed.list([]);
    expect(session("a")).toMatchObject({ live: "closed", liveSince: "2026-11-17T12:30:00.000Z" });
    expect(d.list().map((s) => s.id).sort()).toEqual(["a", "b"]);
  });

  it("answers when a session's agent crashed, once nothing runs it, and never for a provider's session", async () => {
    const source = fakeSource();
    source.put(summary("a"), summary("theirs"));
    source.indexed();
    await start(source);
    await reports?.reportSessions("harbor", { sessions: [{ id: "theirs", member: "m", role: { id: "hand", label: "Hand", labelMany: "Hands" }, place: { project: "beta" } }] });
    await expect.poll(() => session("theirs")?.record?.id, SOON).toBe("theirs");
    const followed = followTabs(live);
    const running = { tabId: "t", projectId: "beta", agentId: "claude", cwd: `${ws}/Projects/beta`, launchedAt: null, sessionId: "a", title: "Claude", titleSource: "default" as const, unnamed: false, state: "idle" as const, seen: false };
    followed.list([running]);
    expect(session("a")).toMatchObject({ live: "idle", waiting: true, crashedAt: null });
    crash("a", FIRST_RUN);
    crash("theirs", FIRST_RUN);
    expect(session("a")?.crashedAt).toBeNull();
    followed.list([]);
    expect(session("a")).toMatchObject({ live: "closed", waiting: false, crashedAt: FIRST_RUN });
    expect(session("theirs")).toMatchObject({ startedByApp: "harbor", crashedAt: null });
    crash("a", null);
    expect(session("a")?.crashedAt).toBeNull();
  });

  it("answers the agent tab each session is bound to, and a change of it as a change since a revision", async () => {
    const source = fakeSource();
    source.put(summary("a"), summary("b"));
    source.indexed();
    const d = await start(source, false);
    expect(session("a")?.tab).toBeNull();
    const before = d.answer();

    const tab = { tabId: "t", projectId: "beta", agentId: "claude", cwd: `${ws}/Projects/beta`, launchedAt: null, sessionId: "a", title: "Claude", titleSource: "default", unnamed: false, state: "exited" } as const;
    tabs.list([tab]);
    const delta = d.answer({ epoch: before.epoch, revision: before.revision });
    expect(delta.sessions.map((s) => [s.id, s.tab])).toEqual([["a", { tabId: "t", projectId: "beta" }]]);

    tabs.changed({ ...tab, projectId: "alpha" }, false);
    expect(session("a")?.tab).toEqual({ tabId: "t", projectId: "alpha" });
    tabs.changed(tab, true);
    expect(session("a")?.tab).toBeNull();
    expect(session("b")?.tab).toBeNull();
  });

  it("marks a session without messages hidden as empty and lists it, and shows it from its first message as a change since a revision", async () => {
    const source = fakeSource();
    source.put(summary("bare"), summary("talk", { firstMessage: { text: "Hi", at: null }, lastMessage: { text: "Hi", at: null } }));
    source.indexed();
    const d = await start(source, false);
    expect([session("bare")?.hidden, session("talk")?.hidden]).toEqual(["empty", null]);
    expect(d.list().map((s) => s.id).sort()).toEqual(["bare", "talk"]);

    const before = d.answer();
    source.put(summary("bare", { firstMessage: { text: "Start over", at: null }, lastMessage: { text: "Start over", at: null } }));
    await expect.poll(() => session("bare")?.hidden, SOON).toBeNull();
    expect(d.answer({ epoch: before.epoch, revision: before.revision }).sessions.map((s) => s.id)).toEqual(["bare"]);
  });

  it("without a workspace keeps no records, answers the sessions with why, and refuses changes", async () => {
    const source = fakeSource();
    source.put(summary("s"));
    source.indexed();
    const d = await start(source, false);
    expect(d.answer()).toMatchObject({ recordsOff: "No workspace is open", indexing: false });
    expect(session("s")).toMatchObject({ record: null, recordProblem: null });
    await expect(d.changeStatus(["s"], "done")).rejects.toMatchObject({ code: "not-ready" });
  });

  it("with unreadable settings creates no record and says why, and adopts once the file is fixed", async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, SETTINGS_FILE), "adoptedAt: [\n");
    const source = fakeSource();
    source.put(summary("s"));
    source.indexed();
    const d = await start(source);
    expect(d.answer().recordsOff).toContain("settings.yaml cannot be used");
    expect(session("s")?.record).toBeNull();
    await writeFile(join(dataDir, SETTINGS_FILE), "# fixed\n");
    await expect.poll(() => status("s"), SOON).toBe("finished");
    expect(d.answer().recordsOff).toBeNull();
    await expect.poll(() => readFile(join(dataDir, SETTINGS_FILE), "utf8"), SOON).toBe(`# fixed\n\nadoptedAt: ${FIRST_RUN}\n`);
  });

  // ── The status Finished, kinds and the app's moves ───────────────────────

  const AFTER = "2026-11-18T00:00:00.000Z";
  const adopted = async (more = `finishedSince: ${FIRST_RUN}\n`): Promise<void> => {
    await mkdir(join(dataDir, SESSIONS_FOLDER), { recursive: true });
    await writeFile(join(dataDir, SETTINGS_FILE), `adoptedAt: ${FIRST_RUN}\n${more}`);
  };
  const recordFile = (id: string, lines: string): Promise<void> => writeFile(fileOf(id), `id: ${id}\nprovider: claude-code\nagent: claude\n${lines}`);
  const tabOf = (sessionId: string | null, patch: Partial<AgentTabInfo> = {}): AgentTabInfo => ({ tabId: `t-${sessionId ?? "new"}`, projectId: "beta", agentId: "claude", cwd: `${ws}/Projects/beta`, launchedAt: null, sessionId, title: "Claude", titleSource: "default", unnamed: false, state: "exited", ...patch });
  const wait = (ms = 100): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  it("on the first run keeps a session in an open tab Active, a tab not brought back yet too, once the tabs are known", async () => {
    const source = fakeSource();
    source.put(summary("in-tab"), summary("closed"));
    const d = await start(source);
    source.indexed();
    await expect.poll(() => [status("in-tab"), status("closed")], SOON).toEqual(["finished", "finished"]);
    tabs.list([tabOf("in-tab")]);
    d.tabsKnown([tabOf("in-tab")]);
    await expect.poll(() => status("in-tab"), SOON).toBe("active");
    await expect.poll(() => d.sorted(), SOON).toBe(true);
    expect([session("in-tab")?.move, session("closed")?.move]).toEqual([null, { to: "finished", why: "first-run", at: FIRST_RUN }]);
    expect(await readFile(fileOf("in-tab"), "utf8")).not.toContain("moved");
  });

  it("sorts the Active sessions without an open tab into Finished once: when the tabs are known, silently, and goes on after a restart in the middle", async () => {
    await adopted("");
    for (const id of ["gone", "in-tab", "maybe", "runs", "cut"]) await recordFile(id, "status: active\n");
    await recordFile("held", "status: on-hold\n");
    await recordFile("old", "status: done\nupdated: 2026-11-01T00:00:00.000Z\n");
    await recordFile("by-user", "status: active\nmoved:\n  to: active\n  at: 2026-11-17T11:00:00.000Z\n");
    // What a sorting cut short left: some done already, the mark not written.
    await recordFile("sorted", "status: finished\nmoved:\n  to: finished\n  why: no-tab\n  at: 2026-11-17T11:00:00.000Z\n");
    const old = await readFile(fileOf("old"), "utf8");
    const source = fakeSource();
    source.put(...["gone", "in-tab", "runs", "cut", "held", "old", "by-user", "sorted"].map((id) => summary(id)), summary("maybe", { agent: "claude-libra", cwd: `${ws}/Projects/alpha`, lastActiveAt: "2026-11-17T09:30:00.000Z" }));
    const d = await start(source);
    const heard: unknown[] = [];
    d.onStatusChange((change) => heard.push(change));
    const open = [tabOf("in-tab"), tabOf(null, { agentId: "claude-libra", cwd: null, launchedAt: "2026-11-17T09:00:00.000Z" })];
    live.put("run", "r", { sessionId: "runs", agent: "claude", cwd: `${ws}/Projects/beta`, projectId: "beta", state: "working", job: "Nightly", terminal: null });
    tabs.list(open);
    // Not while the stores are still read, nor while the tabs are not known.
    d.tabsKnown(open);
    await wait();
    d.tabsKnown(null);
    source.indexed();
    await wait();
    expect([status("gone"), d.sorted()]).toEqual(["active", false]);

    d.tabsKnown(open);
    await expect.poll(() => d.sorted(), SOON).toBe(true);
    const all = ["gone", "cut", "in-tab", "maybe", "runs", "held", "old", "by-user", "sorted"];
    expect(Object.fromEntries(all.map((id) => [id, status(id)]))).toEqual({ gone: "finished", cut: "finished", "in-tab": "active", maybe: "active", runs: "active", held: "on-hold", old: "done", "by-user": "active", sorted: "finished" });
    expect(session("gone")?.move).toEqual({ to: "finished", why: "no-tab", at: FIRST_RUN });
    expect(session("sorted")?.move?.at).toBe("2026-11-17T11:00:00.000Z");
    expect(heard).toEqual([]);
    expect(await readFile(join(dataDir, SETTINGS_FILE), "utf8")).toBe(`adoptedAt: ${FIRST_RUN}\nfinishedSince: ${FIRST_RUN}\n`);
    expect((await readFile(fileOf("old"), "utf8")).startsWith(old.split("updated")[0] ?? "")).toBe(true);
    expect(await readFile(fileOf("old"), "utf8")).not.toContain("moved");

    // Never again: a session Active with no tab stays so.
    await d.changeStatus(["held"], "active");
    d.tabsKnown([]);
    await wait();
    expect(status("held")).toBe("active");
  });

  it("does not sort a session it first sees in this run", async () => {
    await adopted("");
    const source = fakeSource();
    source.put(summary("new", { startedAt: AFTER }));
    const d = await start(source);
    await expect.poll(() => status("new"), SOON).toBe("active");
    source.indexed();
    d.tabsKnown([]);
    await expect.poll(() => d.sorted(), SOON).toBe(true);
    expect(status("new")).toBe("active");
  });

  it("a new turn makes a Finished, On hold or Done session Active; the turn it had, a Done–skip and a closed task's do not", async () => {
    await adopted();
    const moved = (to: string, why = ""): string => `status: ${to}\nmoved:\n  to: ${to}\n${why}  at: 2026-11-17T10:00:00.000Z\n`;
    await recordFile("finished", moved("finished", "  why: exit\n"));
    await recordFile("on-hold", moved("on-hold"));
    await recordFile("done", moved("done"));
    await recordFile("done-skip", moved("done-skip"));
    await recordFile("task", `${moved("done", "  why: task-closed\n")}closedTask:\n  id: quiz-3\n  madeDone: true\n`);
    // Records of a version that kept no change: the turn there when the backend starts is none.
    await recordFile("plain", "status: on-hold\n");
    const ids = ["finished", "on-hold", "done", "done-skip", "task", "plain"];
    const at = (turnAt: string): SessionSummary[] => ids.map((id) => summary(id, { turnAt }));
    const source = fakeSource();
    source.put(...at("2026-11-17T09:59:59.000Z"));
    source.indexed();
    const d = await start(source);
    const heard: string[] = [];
    d.onStatusChange(({ id, from, to }) => heard.push(`${id}: ${from} → ${to}`));
    await wait();
    const stay = ["finished", "on-hold", "done", "done-skip", "done", "on-hold"];
    expect(ids.map(status)).toEqual(stay);
    source.put(...at("2026-11-17T09:59:59.000Z").map((s) => ({ ...s, lastActiveAt: "2026-11-17T11:00:00.000Z" })));
    await wait();
    expect(ids.map(status)).toEqual(stay);

    source.put(...at("2026-11-17T11:00:00.000Z"));
    await expect.poll(() => ids.map(status), SOON).toEqual(["active", "active", "active", "done-skip", "done", "active"]);
    expect(session("finished")?.move).toEqual({ to: "active", why: "new-turn", at: FIRST_RUN });
    expect(heard.sort()).toEqual(["done: done → active", "finished: finished → active", "on-hold: on-hold → active", "plain: on-hold → active"]);
  });

  it("sees a turn made while it was down, and starts anew from a status set by hand in the file", async () => {
    await adopted();
    await recordFile("s", "status: finished\nmoved:\n  to: finished\n  why: exit\n  at: 2026-11-17T10:00:00.000Z\n");
    const source = fakeSource();
    source.put(summary("s", { turnAt: "2026-11-17T11:00:00.000Z" }));
    source.indexed();
    await start(source);
    await expect.poll(() => status("s"), SOON).toBe("active");
    // The app writes twice: the status, then the session's folder and transcript.
    await expect.poll(() => readFile(fileOf("s"), "utf8"), SOON).toContain("cwd:");
    await writeFile(fileOf("s"), (await readFile(fileOf("s"), "utf8")).replace("status: active", "status: done"));
    await expect.poll(() => status("s"), SOON).toBe("done");
    await expect.poll(() => readFile(fileOf("s"), "utf8"), SOON).not.toContain("moved");
    await wait();
    expect([status("s"), session("s")?.move]).toEqual(["done", null]);
    source.put(summary("s", { turnAt: "2026-11-17T11:30:00.000Z" }));
    await expect.poll(() => status("s"), SOON).toBe("active");
  });

  it("moves a status by what happened, counting a turn it did not follow yet first, and tells who listens but for a run's end", async () => {
    await adopted();
    const source = fakeSource();
    source.put(...["mine", "job", "late", "held"].map((id) => summary(id, { startedAt: AFTER })));
    source.indexed();
    const d = await start(source);
    d.markStartedByRunner("job", "Nightly");
    await expect.poll(() => ["mine", "job", "late", "held"].map(status), SOON).toEqual(["active", "active", "active", "active"]);
    await d.changeStatus(["held"], "on-hold");
    const heard: string[] = [];
    d.onStatusChange(({ id, to }) => heard.push(`${id} → ${to}`));

    await d.happened("mine", "tab-closed");
    await d.happened("job", "run-ended");
    await d.happened("held", "exit");
    await d.happened("late", "exit", () => false);
    expect(["mine", "job", "held", "late"].map(status)).toEqual(["finished", "done", "on-hold", "active"]);
    expect([session("mine")?.move, session("job")?.move]).toEqual([{ to: "finished", why: "tab-closed", at: FIRST_RUN }, { to: "done", why: "run-ended", at: FIRST_RUN }]);
    expect(await readFile(fileOf("mine"), "utf8")).toContain(`moved:\n  to: finished\n  why: tab-closed\n  at: ${FIRST_RUN}\n`);

    // Resumed, one turn, closed at once: the turn's record may come with the end.
    clock = new Date("2026-11-17T13:00:00.000Z");
    source.put(summary("mine", { startedAt: AFTER, turnAt: "2026-11-17T12:59:00.000Z" }));
    await d.happened("mine", "exit");
    expect(session("mine")?.move).toEqual({ to: "finished", why: "exit", at: "2026-11-17T13:00:00.000Z" });
    await wait();
    expect(status("mine")).toBe("finished");
    // The turn may be followed by itself just before the end: the status window makes both one, or none.
    expect(heard[0]).toBe("mine → finished");
    expect([heard.at(-1), heard.filter((line) => !line.startsWith("mine"))]).toEqual(["mine → finished", []]);
    await expect(d.happened("ghost", "exit")).rejects.toMatchObject({ code: "not-found" });
  });

  it("treats a session whose original is gone, read from its copy, like any other: sorted once, its kind kept, no turn new when the original is back", async () => {
    await adopted("");
    await recordFile("gone", "status: active\n");
    await recordFile("held", "status: on-hold\nkind: background\n");
    const copied = { fromCopy: true, turnAt: "2026-11-10T09:00:00.000Z" };
    const source = fakeSource();
    source.put(summary("gone", copied), summary("held", copied));
    const d = await start(source);
    source.indexed();
    d.tabsKnown([]);
    await expect.poll(() => d.sorted(), SOON).toBe(true);
    expect([status("gone"), session("gone")?.move?.why, status("held"), session("held")?.kind]).toEqual(["finished", "no-tab", "on-hold", "background"]);

    // Its copy was made before its last turns.
    const back = { turnAt: "2026-11-10T11:00:00.000Z" };
    source.put(summary("gone", back), summary("held", back));
    await wait();
    expect([status("gone"), status("held")]).toEqual(["finished", "on-hold"]);
    source.put(summary("held", { turnAt: "2026-11-17T12:30:00.000Z" }));
    await expect.poll(() => status("held"), SOON).toBe("active");
  });

  it("knows the kind of a session no notice told of yet", async () => {
    await adopted();
    const source = fakeSource();
    const summaries = [summary("t", { cwd: join(dir, "elsewhere") })];
    const d = await start({ ...source, answer: () => ({ ...source.answer(), summaries }) });
    summaries.push(summary("late", { cwd: join(dir, "elsewhere") }));
    expect([d.kindOf("t"), d.kindOf("late"), d.kindOf("ghost")]).toEqual(["test", "test", null]);
  });

  it("keeps a status set while the transcript's clock runs ahead", async () => {
    await adopted();
    const source = fakeSource();
    const ahead = "2026-11-17T12:00:05.000Z";
    source.put(summary("s", { startedAt: AFTER, turnAt: ahead }));
    source.indexed();
    const d = await start(source);
    await expect.poll(() => status("s"), SOON).toBe("active");
    await d.changeStatus(["s"], "on-hold");
    await wait();
    expect([status("s"), session("s")?.record?.moved]).toEqual(["on-hold", { to: "on-hold", at: ahead }]);
  });

  it("clears why when the user sets another status, and keeps it when they only change the note", async () => {
    await adopted();
    const source = fakeSource();
    source.put(summary("s", { startedAt: AFTER }));
    const d = await start(source);
    await expect.poll(() => status("s"), SOON).toBe("active");
    await d.happened("s", "exit");
    expect((await d.changeStatus(["s"], "finished", "look again"))[0]?.move?.why).toBe("exit");
    expect((await d.changeStatus(["s"], "done"))[0]).toMatchObject({ move: null, record: { status: "done", moved: { to: "done", at: FIRST_RUN } } });
  });

  it("ends a crash with a status the user sets, and leaves it for a call that keeps the status and for a move of the app's own", async () => {
    await adopted();
    const source = fakeSource();
    source.put(summary("s", { startedAt: AFTER }));
    const d = await start(source);
    await expect.poll(() => status("s"), SOON).toBe("active");
    crash("s", FIRST_RUN);
    await d.changeStatus(["s"], "active", "look again");
    expect(session("s")?.crashedAt).toBe(FIRST_RUN);
    await d.happened("s", "exit");
    expect(session("s")).toMatchObject({ crashedAt: FIRST_RUN, record: { status: "finished" } });
    expect((await d.changeStatus(["s"], "done"))[0]).toMatchObject({ crashedAt: null, record: { status: "done" } });
  });

  it("finds a session's kind, lets the user set another and takes it back, and moves no status for it", async () => {
    await adopted();
    const source = fakeSource();
    source.put(summary("mine", { startedAt: AFTER }), summary("job", { startedAt: AFTER }), summary("script", { startedAt: AFTER, unattended: true }), summary("test", { startedAt: AFTER, cwd: join(dir, "elsewhere") }));
    source.indexed();
    const d = await start(source);
    d.markStartedByRunner("job", "Nightly");
    const kinds = (): unknown[] => ["mine", "job", "script", "test"].map((id) => session(id)?.kind);
    await expect.poll(kinds, SOON).toEqual(["yours", "job", "background", "test"]);
    await expect.poll(() => session("job")?.record?.startedByRunner, SOON).toEqual({ job: "Nightly" });

    await d.happened("job", "run-ended");
    const [set] = await d.setKind(["job"], "yours");
    expect(set).toMatchObject({ kind: "yours", kindFound: "job", kindByHand: true, record: { status: "done", kind: "yours" }, move: { why: "run-ended" } });
    expect(await readFile(fileOf("job"), "utf8")).toContain("kind: yours\n");
    // The new kind's rules hold from the next event on.
    await d.changeStatus(["job"], "active");
    await d.happened("job", "run-failed");
    expect(session("job")?.record?.status).toBe("finished");
    const [back] = await d.setKind(["job"], null);
    expect(back).toMatchObject({ kind: "job", kindByHand: false, record: { status: "finished" } });
    expect(back?.record?.kind).toBeUndefined();

    // The user's own message in a job's session makes it theirs.
    source.put(summary("job", { startedAt: AFTER, prompts: 2 }));
    expect(session("job")?.kind).toBe("yours");
    await expect(d.setKind(["ghost"], "test")).rejects.toMatchObject({ code: "not-found" });
  });

  it("tells once that a session became Done, whatever moved it there, and not of one that was", async () => {
    await adopted();
    for (const id of ["was", "by-hand", "by-user", "job"]) await recordFile(id, `status: ${id === "was" ? "done" : "active"}\n${id === "job" ? "startedByRunner:\n  job: Nightly\n" : ""}`);
    const source = fakeSource();
    source.put(...["was", "by-hand", "by-user", "job"].map((id) => summary(id)));
    source.indexed();
    const d = await start(source);
    const became: [string, string | undefined, string][] = [];
    const unsubscribe = d.onDone((s) => became.push([s.id, s.record?.status, s.kind]));
    await expect.poll(() => status("by-hand"), SOON).toBe("active");
    await d.changeStatus(["by-user", "was"], "done", "a note");
    await d.happened("job", "run-ended");
    await writeFile(fileOf("by-hand"), (await readFile(fileOf("by-hand"), "utf8")).replace("status: active", "status: done"));
    await expect.poll(() => became, SOON).toEqual([["by-user", "done", "yours"], ["job", "done", "job"], ["by-hand", "done", "yours"]]);
    await wait();
    expect(became).toHaveLength(3);
    unsubscribe();
    await d.changeStatus(["by-user"], "active");
    await d.changeStatus(["by-user"], "done");
    expect(became).toHaveLength(3);
  });

  it("tells that a session that is not watched became Done: its run's end, a hand edit", async () => {
    await adopted();
    for (const id of ["job", "by-hand"]) await recordFile(id, `status: active\n${id === "job" ? "startedByRunner:\n  job: Nightly\n" : ""}`);
    const source = fakeSource();
    source.put(...["job", "by-hand"].map((id) => summary(id, { cwd: "/elsewhere" })));
    source.indexed();
    watch = "workspace";
    const d = await start(source);
    const became: string[] = [];
    d.onDone(({ id }) => became.push(id));
    await d.happened("job", "run-ended");
    await writeFile(fileOf("by-hand"), (await readFile(fileOf("by-hand"), "utf8")).replace("status: active", "status: done"));
    await expect.poll(() => became, SOON).toEqual(["job", "by-hand"]);
    expect(d.list()).toEqual([]);
  });
});
