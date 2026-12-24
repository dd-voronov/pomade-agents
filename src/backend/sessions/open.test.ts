import { HostError } from "pomade-kit/sdk";
import { describe, expect, it } from "vitest";

import type { Session } from "../../shared/sessions.ts";
import { testSession, testSummary } from "../../shared/test-sessions.ts";
import type { LiveEntry } from "./live-state.ts";
import { openSession, type OpenHost, type OpenSources } from "./open.ts";

const WS = "/ws";

function setup(session: Session, options: { entries?: LiveEntry[]; agents?: Record<string, { orphan: boolean }>; host?: Partial<OpenHost>; workspace?: string | null; bringBack?: OpenSources["bringBack"] } = {}) {
  const calls: unknown[][] = [];
  let current = session;
  const host: OpenHost = {
    focus: (tabId) => {
      calls.push(["focus", tabId]);
      return Promise.resolve();
    },
    resume: (params) => {
      calls.push(["resume", params]);
      return Promise.resolve({ tabId: "new-tab" });
    },
    openAttached: (params) => {
      calls.push(["openAttached", params]);
      return Promise.resolve();
    },
    ...options.host,
  };
  const agents = options.agents ?? { claude: { orphan: false } };
  const workspace = options.workspace === undefined ? WS : options.workspace;
  const sources: OpenSources = {
    sessions: {
      get: (id) => (id === current.id ? current : undefined),
      changeStatus: (ids, status) => {
        calls.push(["changeStatus", ids, status]);
        if (current.record !== null) current = { ...current, record: { ...current.record, status } };
        return Promise.resolve([current]);
      },
    },
    live: { entries: () => options.entries ?? [] },
    roster: { agent: (id) => (agents[id] === undefined ? undefined : ({ orphan: agents[id].orphan } as never)) },
    workspace,
    workspaceReal: workspace,
    realPath: (p) => Promise.resolve(p),
    bringBack: options.bringBack ?? (() => Promise.resolve()),
    log: (line) => calls.push(["log", line]),
  };
  return { calls, open: (id = session.id) => openSession(id, host, sources) };
}

const done = (patch: Partial<Session> = {}): Session =>
  testSession({
    id: "s1",
    summary: testSummary({ id: "s1", cwd: `${WS}/Projects/alpha/sub` }),
    record: { id: "s1", provider: "claude-code", agent: "claude", status: "done" },
    attribution: { projects: ["alpha"], by: "folder", sharedFolder: false },
    ...patch,
  });

const run = (patch: Partial<LiveEntry> = {}): LiveEntry => ({
  source: "run",
  key: "job\0r1",
  sessionId: "s1",
  agent: "claude",
  cwd: `${WS}/Projects/alpha`,
  projectId: "alpha",
  state: "working",
  job: "Nightly",
  terminal: "run:job:r1",
  since: "2026-11-21T10:00:00.000Z",
  ...patch,
});

describe("Open / Resume", () => {
  it("resumes a session without a tab in its project and start folder, and sets a Done one Active", async () => {
    const { calls, open } = setup(done());
    const result = await open();
    expect(calls).toEqual([
      ["resume", { agentId: "claude", sessionId: "s1", projectId: "alpha", cwd: "Projects/alpha/sub" }],
      ["changeStatus", ["s1"], "active"],
    ]);
    expect(result).toMatchObject({ opened: "resumed", tabId: "new-tab", session: { record: { status: "active" } } });
  });

  it("leaves an Active session's status alone, and resumes in the Workspace project at the workspace's root", async () => {
    const { calls, open } = setup(
      done({
        summary: testSummary({ id: "s1", cwd: WS }),
        record: { id: "s1", provider: "claude-code", agent: "claude", status: "active" },
        attribution: { projects: [], by: "workspace", sharedFolder: false },
      }),
    );
    await open();
    expect(calls).toEqual([["resume", { agentId: "claude", sessionId: "s1", projectId: "__workspace__", cwd: "" }]]);
  });

  it("resumes without a folder when none is recorded, and without a status change when there is no record", async () => {
    const { calls, open } = setup(done({ summary: testSummary({ id: "s1", cwd: null }), record: null }));
    await open();
    expect(calls).toEqual([["resume", { agentId: "claude", sessionId: "s1", projectId: "alpha" }]]);
  });

  it("focuses the tab bound to the session: no second tab, no status change", async () => {
    const { calls, open } = setup(done({ tab: { tabId: "t7", projectId: "beta" }, live: "idle" }));
    expect(await open()).toMatchObject({ opened: "tab", tabId: "t7" });
    expect(calls).toEqual([["focus", "t7"]]);
  });

  it("focuses the tab bound to a session with no messages yet (a fresh /clear)", async () => {
    const { calls, open } = setup(done({ tab: { tabId: "t7", projectId: "alpha" }, hidden: "empty" }));
    expect(await open()).toMatchObject({ opened: "tab" });
    expect(calls).toEqual([["focus", "t7"]]);
  });

  it("resumes when the bound tab closed meanwhile", async () => {
    const { calls, open } = setup(done({ tab: { tabId: "t7", projectId: "beta" } }), {
      host: { focus: () => Promise.reject(new HostError("not-found", "No agent tab")) },
    });
    expect(await open()).toMatchObject({ opened: "resumed" });
    expect(calls.map((c) => c[0])).toEqual(["resume", "changeStatus"]);
  });

  it("opens a Runner run's terminal instead of a second agent on the transcript", async () => {
    const { calls, open } = setup(done({ live: "working" }), { entries: [run()] });
    expect(await open()).toMatchObject({ opened: "run", tabId: null });
    expect(calls).toEqual([["openAttached", { session: { app: "pomade-runner", session: "run:job:r1" }, title: "Nightly", projectId: "alpha" }]]);
  });

  it("does not resume a session its provider runs now, and resumes it once that is over", async () => {
    const running = run({ source: "provider", key: "s1", agent: "harbor-crew", job: null, terminal: null });
    const { calls, open } = setup(done({ live: "working" }), { entries: [running] });
    await expect(open()).rejects.toMatchObject({ code: "not-ready", message: "The app that started it runs it now, so it cannot be resumed." });
    expect(calls).toEqual([]);
    expect(await setup(done({ live: "idle", tab: { tabId: "t7", projectId: "alpha" } }), { entries: [running] }).open()).toMatchObject({ opened: "tab" });
    expect(await setup(done()).open()).toMatchObject({ opened: "resumed" });
    const own = setup(done({ startedByApp: "harbor", summary: testSummary({ id: "s1", agent: "harbor-crew" }) }));
    await expect(own.open()).rejects.toMatchObject({ code: "not-found", message: "Its app runs it with an agent of its own, so it cannot be resumed in an agent tab." });
    expect(own.calls).toEqual([]);
  });

  it("does not resume a session its provider shows on a page of its own; its tab, had it one, is focused", async () => {
    const reported: Session["reported"] = {
      app: "harbor",
      agent: "harbor-crew",
      member: "mate",
      role: { id: "mate", label: "First mate", labelMany: "First mates" },
      task: null,
      group: "tools",
      startedBy: null,
      page: { screen: { screen: "bridge", key: "tools" } },
    };
    const refused = setup(done({ reported }));
    await expect(refused.open()).rejects.toMatchObject({ code: "not-found", message: "No agent tab shows it: the app that runs it, harbor, has a page of its own for it." });
    expect(refused.calls).toEqual([]);
    expect(await setup(done({ reported, tab: { tabId: "t7", projectId: "alpha" } })).open()).toMatchObject({ opened: "tab" });
    expect(await setup(done({ reported: { ...reported, page: null } })).open()).toMatchObject({ opened: "resumed" });
    // A group's own session: its tab is in no tab strip, and Pomade refuses to focus it.
    const inNoStrip = { focus: () => Promise.reject(new HostError("invalid-params", "it is in no tab strip")) };
    const tab = { tabId: "t7", projectId: "__workspace__" };
    await expect(setup(done({ reported, tab }), { host: inNoStrip }).open()).rejects.toMatchObject({ code: "not-found" });
    await expect(setup(done({ tab }), { host: inNoStrip }).open()).rejects.toMatchObject({ code: "invalid-params" });
  });

  it.each<[string, Parameters<typeof setup>, string, string]>([
    ["a session no transcript is known of", [done()], "not-found", "Its transcript is gone."],
    ["an agent not in the roster", [done(), { agents: {} }], "not-found", "Its agent “claude” is not in the roster."],
    ["an orphan agent", [done(), { agents: { claude: { orphan: true } } }], "not-found", "Its agent “claude” is not in the roster."],
    ["a start folder outside the workspace", [done({ summary: testSummary({ id: "s1", cwd: "/elsewhere/x" }) })], "outside-workspace", "It started outside the workspace, in /elsewhere/x; Pomade resumes sessions only inside it."],
    ["a start folder beside the workspace", [done({ summary: testSummary({ id: "s1", cwd: "/ws-other" }) })], "outside-workspace", "It started outside the workspace, in /ws-other; Pomade resumes sessions only inside it."],
    ["a session with no messages", [done({ hidden: "empty" })], "not-found", "It holds no messages, so there is nothing to resume."],
    ["no workspace", [done(), { workspace: null }], "not-ready", "No workspace is open in Pomade."],
    ["a run whose terminal is not known", [done(), { entries: [run({ terminal: null })] }], "not-ready", "It runs unattended in Runner job “Nightly”, and Runner did not say which terminal it runs in."],
    [
      "Pomade's refusal",
      [done(), { host: { resume: () => Promise.reject(new HostError("not-found", "No session in Projects/alpha/sub")) } }],
      "not-found",
      "Pomade did not find it in its agent's store — No session in Projects/alpha/sub",
    ],
  ])("refuses %s and changes nothing", async (what, args, code, text) => {
    const { calls, open } = setup(...args);
    const failed = await open(what === "a session no transcript is known of" ? "gone" : "s1").catch((err: unknown) => err);
    expect(failed).toBeInstanceOf(HostError);
    expect(failed).toMatchObject({ code, message: text });
    expect(calls.filter((c) => c[0] === "changeStatus")).toEqual([]);
  });

  it("puts the session's files back before it resumes, and does not resume without them", async () => {
    const order: string[] = [];
    const host = { resume: () => (order.push("resume"), Promise.resolve({ tabId: "t" })) };
    await setup(done(), { host, bringBack: (id) => (order.push(`back ${id}`), Promise.resolve()) }).open();
    expect(order).toEqual(["back s1", "resume"]);
    const failing = setup(done(), { bringBack: () => Promise.reject(new HostError("io-error", "Its files could not be put back: the disk is full — ENOSPC")) });
    await expect(failing.open()).rejects.toMatchObject({ code: "io-error" });
    expect(failing.calls).toEqual([]);
  });

  it("puts nothing back for a session it only focuses or refuses", async () => {
    const back: string[] = [];
    const bringBack = (id: string) => (back.push(id), Promise.resolve());
    await setup(done({ tab: { tabId: "t1", projectId: "alpha" } }), { bringBack }).open();
    await setup(done(), { bringBack, agents: {} }).open().catch(() => undefined);
    await setup(done({ summary: testSummary({ id: "s1", cwd: "/elsewhere" }) }), { bringBack }).open().catch(() => undefined);
    expect(back).toEqual([]);
  });

  it("still answers the resume when the status cannot be set, and logs it", async () => {
    const calls: string[] = [];
    const result = await openSession("s1", { focus: () => Promise.resolve(), resume: () => Promise.resolve({ tabId: "t" }), openAttached: () => Promise.resolve() }, {
      sessions: { get: () => done(), changeStatus: () => Promise.reject(new Error("EACCES")) },
      live: { entries: () => [] },
      roster: { agent: () => ({ orphan: false }) as never },
      workspace: WS,
      workspaceReal: WS,
      realPath: (p) => Promise.resolve(p),
      bringBack: () => Promise.resolve(),
      log: (line) => calls.push(line),
    });
    expect(result.opened).toBe("resumed");
    expect(calls).toEqual(["sessions: resumed s1 but could not set it Active: EACCES"]);
  });
});
