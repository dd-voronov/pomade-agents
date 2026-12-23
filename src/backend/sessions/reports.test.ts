import { mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createTestProvider } from "pomade-kit/fake-host";
import type { ProviderAgent, ProviderSession } from "pomade-kit/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { RosterChanged, RosterEntry } from "../../shared/roster.ts";
import { createRealPaths } from "../core/real-paths.ts";
import type { KeptReport } from "../records/record-file.ts";
import { openRecordStore, type FileSet, type RecordStore } from "../records/record-store.ts";
import { liveSessions } from "./for-git.ts";
import { createLiveState, type LiveState } from "./live-state.ts";
import { startProviderLive } from "./provider-live.ts";
import { PROVIDER_STARTS_FILE, openProviderStarts, type ProviderStarts } from "./provider-starts.ts";
import { startReports, type Reports } from "./reports.ts";

const SOON = { timeout: 2000, interval: 20 };
const PROVIDER = createTestProvider();
const [MATE, CREW, LOOKOUT] = PROVIDER.reports.started as [ProviderSession, ProviderSession, ProviderSession];

describe("what agent providers report", () => {
  let dir: string;
  let store: RecordStore | null = null;
  let reports: Reports;
  let starts: ProviderStarts;
  let live: LiveState;
  /** Before a report is written to its file: resolves when the write may go on. */
  let beforeWrite: (id: string) => Promise<void> = () => Promise.resolve();
  let rosterIds: string[] = [];
  const rosterListeners = new Set<(changed: RosterChanged) => void>();
  const lines: string[] = [];

  const roster = {
    answer: () => ({ epoch: "r", revision: 0, agents: rosterIds.map((id) => ({ id }) as RosterEntry), profilesOff: null }),
    refresh: () => Promise.resolve(),
    onChange: (listener: (changed: RosterChanged) => void) => {
      rosterListeners.add(listener);
      return () => rosterListeners.delete(listener);
    },
    claimProblem: (folder: string) => Promise.resolve(folder === "claude-pm" ? "Agents/claude-pm is an agent the user set up" : null),
  };
  const file = (...path: string[]): string => join(dir, "data", ...path);

  /** The backend started (again) under the launch `startId`. */
  async function start(startId = "launch-1"): Promise<void> {
    await stop();
    store = await openRecordStore({ dataDir: file(), now: () => new Date(0), log: (l) => lines.push(l) });
    starts = await openProviderStarts(join(dir, "state"), (l) => lines.push(l));
    live = createLiveState(() => new Date(0));
    const { providers, reports: files } = store;
    const slowly: FileSet<KeptReport> = {
      ...files,
      create: (value) => beforeWrite(value.id).then(() => files.create(value)),
      update: (id, change) => beforeWrite(id).then(() => files.update(id, change)),
    };
    const running = startProviderLive({ live, agentOf: (app) => providers.get(app)?.value?.agent.id ?? null, log: (l) => lines.push(l) });
    reports = startReports({ store: { providers, reports: slowly }, noRecords: "No workspace", roster, starts, running, log: (l) => lines.push(l) });
    starts.launched(startId);
  }
  async function stop(): Promise<void> {
    if (store === null) return;
    reports.stop();
    await store.stop();
    store = null;
  }

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "pa-reports-")));
    rosterIds = ["claude", "codex"];
    beforeWrite = () => Promise.resolve();
    lines.length = 0;
    await start();
  });
  afterEach(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });

  const kept = (id: string): ProviderSession | undefined => {
    const report = reports.ofSession(id);
    if (report === null) return undefined;
    const { app: _app, closedBefore: _closedBefore, ...session } = report;
    return session;
  };
  const tell = (sessions: unknown, app = "harbor") => reports.reportSessions(app, { sessions });
  /** A session as it is kept: without whether it runs. */
  const still = ({ live: _live, ...session }: ProviderSession): ProviderSession => session;
  /** What git hears of the crewmate's folder. */
  const liveIn = async (): Promise<(string | null)[]> =>
    (await liveSessions(live.entries(), { folder: CREW.live?.cwd ?? "" }, createRealPaths(), { providers: true })).sessions.map((s) => s.sessionId);

  it("keeps the sessions over a restart, and writes and tells nothing for the same report again", async () => {
    expect(await tell(PROVIDER.reports.started)).toEqual([]);
    await reports.reportAgent("harbor", PROVIDER.agent);
    await start();
    expect([MATE, CREW, LOOKOUT].map((s) => kept(s.id))).toEqual([MATE, CREW, LOOKOUT].map(still));

    const files = [...(await readdir(file("reports"))).map((f) => file("reports", f)), file("providers", "harbor.yaml"), join(dir, "state", PROVIDER_STARTS_FILE)];
    expect(files).toHaveLength(5);
    const marks = async (): Promise<string[]> => Promise.all(files.map(async (f) => stat(f).then((s) => `${s.ino} ${s.mtimeMs}`)));
    const before = await marks();
    const heard: unknown[] = [];
    reports.onSession((id) => heard.push(id));
    reports.onAgents((changed) => heard.push(changed));
    expect(await tell(PROVIDER.reports.started)).toEqual([]);
    await reports.reportAgent("harbor", PROVIDER.agent);
    expect(await marks()).toEqual(before);
    expect(heard).toEqual([]);
  });

  it("has a session live by the answer to its report and over by the answer to the next, while another report's file is still being written", async () => {
    let write = (): void => undefined;
    const slow = new Promise<void>((resolve) => (write = resolve));
    beforeWrite = (id) => (id === LOOKOUT.id ? slow : Promise.resolve());
    const other = tell([LOOKOUT]);

    expect(await tell([CREW])).toEqual([]);
    expect(await liveIn()).toEqual([CREW.id]);
    expect(await tell([still(CREW)])).toEqual([]);
    expect(await liveIn()).toEqual([]);

    write();
    expect(await other).toEqual([]);
    expect(await liveIn()).toEqual([]);
  });

  it("leaves a session over when an earlier call that said it runs is answered after the one that ended it", async () => {
    let write = (): void => undefined;
    const slow = new Promise<void>((resolve) => (write = resolve));
    beforeWrite = (id) => (id === LOOKOUT.id ? slow : Promise.resolve());
    const earlier = tell([CREW, LOOKOUT]);
    expect(await tell([still(CREW)])).toEqual([]);
    expect(await liveIn()).toEqual([]);
    write();
    expect(await earlier).toEqual([]);
    expect(await liveIn()).toEqual([]);
  });

  it("ends a session in the order of the calls, also when both are made before either is answered", async () => {
    await Promise.all([tell([CREW]), tell([still(CREW)])]);
    expect(await liveIn()).toEqual([]);
    await Promise.all([tell([still(CREW)]), tell([CREW])]);
    expect(await liveIn()).toEqual([CREW.id]);
  });

  it("writes in no file that a session runs, so none does after a restart until its provider says so again", async () => {
    await tell(PROVIDER.reports.started);
    expect(live.entries().map((e) => e.sessionId).sort()).toEqual([MATE.id, CREW.id, LOOKOUT.id].sort());
    for (const { id } of [MATE, CREW, LOOKOUT]) expect(await readFile(file("reports", `${id}.yaml`), "utf8")).not.toMatch(/^live:|pids:/m);
    await start();
    expect(live.entries()).toEqual([]);
    expect(await liveIn()).toEqual([]);
    await tell(PROVIDER.reports.started);
    expect(await liveIn()).toEqual([CREW.id]);
  });

  it("takes no live state from a report it refuses, and keeps the live state of one whose file cannot be written", async () => {
    await tell([still(CREW)], "other-app");
    expect(await tell([CREW, { ...CREW, id: "a:b" }])).toHaveLength(2);
    expect(live.entries()).toEqual([]);

    // Both at once: which of them is first shows only at the file.
    const both = await Promise.all([tell([still(MATE)], "other-app"), tell([MATE])]);
    expect(both.map((refused) => refused.length)).toEqual([0, 1]);
    expect(live.entries()).toEqual([]);

    beforeWrite = () => Promise.reject(new Error("no space left"));
    expect(await tell([{ ...LOOKOUT, live: CREW.live }])).toMatchObject([{ message: "no space left" }]);
    expect(await liveIn()).toEqual([LOOKOUT.id]);
  });

  it("keeps the last of two reports made at once, also when it says what the file said before", async () => {
    const [first, second] = [{ ...still(CREW), member: "crewmate:1" }, { ...still(CREW), member: "crewmate:2" }];
    await tell([first]);
    await Promise.all([tell([second]), tell([first])]);
    expect(kept(CREW.id)?.member).toBe("crewmate:1");
  });

  it("replaces a report whole, its usage by quarter, and drops the usage with `own`", async () => {
    await tell(PROVIDER.reports.started);
    await tell(PROVIDER.reports.taskClosed);
    const costs = kept(LOOKOUT.id)?.own?.usage.map((q) => q.spent.map((s) => s.costUsd));
    expect(costs).toEqual([[0.12, 0.01], [], [0.07], [0.02]]);
    expect(kept(LOOKOUT.id)?.own?.state).toBe("closed");
    const { own: _own, startedBy: _by, live: _live, ...bare } = LOOKOUT;
    await tell([bare]);
    expect(kept(LOOKOUT.id)).toEqual(bare);
    await tell([LOOKOUT]);
    expect(kept(LOOKOUT.id)?.own?.usage).toHaveLength(3);
  });

  it("knows a task closed before its first report from one it saw open, over a restart and the same report again", async () => {
    const closed = (session: ProviderSession, is: boolean, id = "t-1"): ProviderSession => ({ ...session, task: { id, label: id, closed: is } });
    const before = (session: ProviderSession) => reports.ofSession(session.id)?.closedBefore;
    await tell([closed(MATE, true), closed(CREW, false)]);
    expect([before(MATE), before(CREW)]).toEqual([true, undefined]);
    await start();
    await tell([closed({ ...MATE, member: "other" }, true), closed(CREW, true)]);
    expect([before(MATE), before(CREW)]).toEqual([true, undefined]);
    // Opened again it is known as open; another task, closed at first sight, is not.
    await tell([closed(MATE, false), closed(CREW, true, "t-2")]);
    await tell([closed(MATE, true)]);
    expect([before(MATE), before(CREW)]).toEqual([undefined, true]);
  });

  it("knows a task as open from another session of it, and not from another provider's", async () => {
    const on = (id: string, task: string, closed: boolean): ProviderSession => ({ ...CREW, id, task: { id: task, label: task, closed } });
    const before = (id: string) => reports.ofSession(id)?.closedBefore;
    await tell([on("a1", "t-1", false)]);
    // The member goes on under another id, reported once the task is closed; the first one's report comes with it.
    await tell([on("a2", "t-1", true), on("a1", "t-1", true)]);
    expect([before("a1"), before("a2")]).toEqual([undefined, undefined]);
    // Two sessions of a task no one saw open; and the first task under another provider.
    await tell([on("b1", "t-2", true), on("b2", "t-2", true)]);
    await tell([on("c1", "t-1", true)], "other-app");
    expect([before("b1"), before("b2"), before("c1")]).toEqual([true, true, true]);
  });

  it("refuses a bad session by its place beside good ones, an id no file can have, and another provider's session", async () => {
    await tell([MATE], "other-app");
    const refused = await tell([{ ...CREW, member: "" }, CREW, { ...LOOKOUT, id: "a:b" }, MATE, LOOKOUT]);
    expect(refused.map((r) => [r.index, r.id])).toEqual([
      [0, CREW.id],
      [2, "a:b"],
      [3, MATE.id],
    ]);
    expect(refused[2]?.message).toContain("another app");
    expect(reports.ofSession(MATE.id)?.app).toBe("other-app");
    expect(kept(CREW.id)).toEqual(still(CREW));
    expect(kept(LOOKOUT.id)).toEqual(still(LOOKOUT));
    // `..` is no id of a file either.
    expect((await tell([{ ...CREW, id: "..", startedBy: "x" }])).map((r) => r.index)).toEqual([0]);
    await expect(reports.reportSessions("harbor", {})).rejects.toMatchObject({ code: "invalid-params" });
    await expect(reports.reportSessions("../harbor", { sessions: [] })).rejects.toMatchObject({ code: "invalid-params" });
  });

  it("gives a session two providers report at once to one of them", async () => {
    const [a, b] = await Promise.all([tell([MATE], "app-a"), tell([MATE], "app-b")]);
    expect([a.length, b.length].sort()).toEqual([0, 1]);
    expect(reports.ofSession(MATE.id)?.app).toBe(a.length === 0 ? "app-a" : "app-b");
  });

  it("follows a file changed by hand, keeps its comments, and never writes over one it cannot read", async () => {
    await tell([MATE]);
    const path = file("reports", `${MATE.id}.yaml`);
    const text = await readFile(path, "utf8");
    await writeFile(path, `# mine\n${text.replace("member: first-mate:1", "member: by-hand")}extra: 1\n`);
    await expect.poll(() => kept(MATE.id)?.member, SOON).toBe("by-hand");
    await tell([MATE]);
    expect(await readFile(path, "utf8")).toBe(`# mine\n${text}extra: 1\n`);

    await writeFile(path, "id: [\n");
    await expect.poll(() => reports.ofSession(MATE.id), SOON).toBeNull();
    expect((await tell([MATE]))[0]).toMatchObject({ index: 0, message: expect.stringContaining("Fix or delete the file") });
    expect(await readFile(path, "utf8")).toBe("id: [\n");
    await writeFile(path, text.replace("app: harbor", "app: ../x"));
    await expect.poll(() => lines.join("\n"), SOON).toContain("its app is not an app id");
    expect(reports.ofSession(MATE.id)).toBeNull();
  });

  it("refuses an agent id of the roster or of another provider, and says when the roster takes one later", async () => {
    const agent: ProviderAgent = PROVIDER.agent;
    await expect(reports.reportAgent("harbor", { ...agent, id: "claude" })).rejects.toMatchObject({ code: "invalid-params" });
    await expect(reports.reportAgent("harbor", { ...agent, icon: "x" })).rejects.toMatchObject({ code: "invalid-params" });
    expect(reports.agents().agents).toEqual([]);
    await reports.reportAgent("harbor", agent);
    await expect(reports.reportAgent("other-app", agent)).rejects.toMatchObject({ code: "invalid-params" });
    expect(reports.agents().agents).toEqual([{ app: "harbor", agent, present: true, idTaken: false }]);
    expect(reports.agentIds()).toEqual([agent.id]);

    rosterIds.push(agent.id);
    for (const listener of rosterListeners) listener({ epoch: "r", revision: 1 });
    expect(reports.agents().agents[0]?.idTaken).toBe(true);
    expect(lines.filter((l) => l.includes("is an agent of the roster too"))).toHaveLength(1);
    await expect(reports.reportAgent("harbor", agent)).rejects.toMatchObject({ code: "invalid-params" });
  });

  it("says a provider is there in the launch it reported in: over a restart, not in the next launch, a refused report no sign", async () => {
    const present = (): boolean | undefined => reports.agents().agents[0]?.present;
    await reports.reportAgent("harbor", PROVIDER.agent);
    expect(present()).toBe(true);
    await start();
    expect(present()).toBe(true);

    await start("launch-2");
    expect(present()).toBe(false);
    await expect(reports.reportAgent("harbor", {})).rejects.toMatchObject({ code: "invalid-params" });
    expect(present()).toBe(false);
    const heard: number[] = [];
    reports.onAgents(({ revision }) => heard.push(revision));
    await reports.reportAgent("harbor", PROVIDER.agent);
    expect([present(), heard.length]).toEqual([true, 1]);
    // Pomade quit and came back while the backend ran on.
    starts.launched("launch-3");
    expect([present(), heard.length]).toEqual([false, 2]);
  });

  it("takes a folder of its own with the agent, from nobody else, and none the user set up; its sessions are then the app's", async () => {
    const owning = (folder: string, id = "harbor-crew"): ProviderAgent => ({ ...PROVIDER.agent, id, folder });
    await expect(reports.reportAgent("harbor", owning("claude-pm"))).rejects.toMatchObject({ code: "invalid-params", message: '"folder" cannot be taken: Agents/claude-pm is an agent the user set up' });
    expect(reports.agentIds()).toEqual([]);

    await reports.reportAgent("harbor", PROVIDER.agent);
    expect(reports.appOfAgent("harbor-crew")).toBeNull();
    await reports.reportAgent("harbor", owning("Harbor-agent"));
    expect([reports.appOfAgent("harbor-crew"), reports.appOfAgent("claude")]).toEqual(["harbor", null]);
    await expect(reports.reportAgent("quay", owning("harbor-AGENT", "quay"))).rejects.toMatchObject({ message: '"folder" cannot be taken: Agents/harbor-AGENT is another app\'s' });

    // The folder may stand in the roster until it is claimed, under the very id its agent has.
    rosterIds.push("Dock-agent");
    await reports.reportAgent("dock", owning("Dock-agent", "Dock-agent"));
    await start();
    expect(reports.agents().agents.map((a) => [a.app, a.agent.folder])).toEqual([["dock", "Dock-agent"], ["harbor", "Harbor-agent"]]);
  });

  it("keeps nothing without a workspace, and says so", async () => {
    const running = startProviderLive({ live, agentOf: () => null, log: () => undefined });
    const off = startReports({ store: null, noRecords: "No workspace", roster, starts, running, log: () => undefined });
    await expect(off.reportAgent("harbor", PROVIDER.agent)).rejects.toMatchObject({ code: "not-ready", message: "No workspace" });
    await expect(off.reportSessions("harbor", { sessions: [CREW] })).rejects.toMatchObject({ code: "not-ready" });
    expect(live.entries()).toEqual([]);
    expect([off.agents().agents, off.ofSession(MATE.id)]).toEqual([[], null]);
    off.stop();
  });
});
