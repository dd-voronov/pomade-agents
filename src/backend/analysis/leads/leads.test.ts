// The agents that lead runs, on a stand-in keeper and with the clock in hand: what is on record, how one is followed and ended, and what is said of it.

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { TurnHandlers } from "pomade-kit/agent-run";
import type { SessionExit, SessionInfo, SpawnSpec } from "pomade-kit/protocol";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { LeadEnd } from "../../../shared/analysis-leads.ts";
import { createLiveState, type LiveState } from "../../sessions/live-state.ts";
import type { KeeperListeners } from "./keeper.ts";
import { AFTER_RUN_MS, BEGIN_LIMIT_MS, LEAD_LIMIT_MS, WAIT_LIMIT_MS, createLeads, type LedRun, type Leads } from "./leads.ts";
import { LEADS_FILE, openLeadStore } from "./store.ts";

const START = Date.parse("2026-11-21T03:00:00.000Z");
const SOURCE = { kind: "session", id: "0c110000-0000-4000-8000-000000000001" } as const;
const MINUTE = 60_000;

let folder: string;
let clock: number;
let live: LiveState;
/** What the keeper holds. */
let held: Map<string, SessionInfo>;
let spawned: SpawnSpec[];
let calls: string[];
let handlers: Map<string, TurnHandlers & { worked: boolean }>;
let listeners: KeeperListeners;
let run: LedRun | null;
let answered: "answered" | "none";
let closed: [session: string, end: LeadEnd, blameless: boolean][];
let refuses: Error | null;
const lines: string[] = [];
/** Called when the keeper has let go of a session. */
let forgot: () => void = () => {};

const exitOf = (reason: SessionExit["reason"], code: number | null = 0): SessionExit => ({ reason, code, signal: null, at: clock });
function exits(id: string, exit: SessionExit): void {
  const session = held.get(id);
  if (session === undefined) return;
  held.set(id, { ...session, state: "exited", exit });
  listeners.exited(id, exit);
}

async function backend(workspace = "/ws"): Promise<Leads> {
  return createLeads({
    store: await openLeadStore(folder, (line) => lines.push(line)),
    workspace,
    env: { POMADE_HOME: "/pomade", POMADE_SOCKET: "/run/pomade.sock", POMADE_WORKSPACE: workspace, POMADE_APP_ID: "pomade-agents" },
    app: "Agents",
    appId: "pomade-agents",
    keeper(its) {
      listeners = its;
      return {
        async spawn(spec) {
          // It is on record before it is started.
          expect(await readFile(join(folder, LEADS_FILE), "utf8")).toContain(spec.id);
          if (refuses !== null) throw refuses;
          spawned.push(spec);
          held.set(spec.id, { id: spec.id, state: "running", exit: null } as SessionInfo);
        },
        stop(id, reason) {
          calls.push(`stop ${reason}`);
          exits(id, exitOf(reason));
          return Promise.resolve();
        },
        setStatus: (_id, status) => (calls.push(`status ${status}`), Promise.resolve()),
        forget: (id) => (held.delete(id), forgot(), Promise.resolve()),
        setTheme: () => undefined,
        follow: () => its.heard([...held.values()]),
        end: () => (calls.push("keeper ended"), Promise.resolve()),
        close: () => undefined,
      };
    },
    turns: {
      watch: (id, _kind, its, options) => void handlers.set(id, { ...its, worked: options?.worked ?? false }),
      type: (_id, text) => calls.push(`type ${text}`),
      press: (_id, key) => calls.push(`press ${JSON.stringify(key)}`),
      unwatch: (id) => handlers.delete(id),
      watched: () => [...handlers.keys()],
      close: () => handlers.clear(),
    },
    shell: "/bin/zsh",
    live,
    runOf: () => run,
    findSession: () => "found",
    answerOf: () => Promise.resolve(answered),
    bind: (id) => calls.push(`bind ${id === "found" ? id : "own"}`),
    closed: (...told) => closed.push(told),
    changed: () => undefined,
    now: () => new Date(clock),
    log: (line) => lines.push(line),
  });
}
const start = (leads: Leads, provider: "claude" | "codex" = "claude"): Promise<string> =>
  leads.start({ what: "sessions", agent: provider, provider, spec: (id) => ({ command: provider, args: [], line: `${provider} go`, exit: "/exit", sessionId: provider === "claude" ? id : null }), sources: [SOURCE], after: 3 });
const at = (id: string): TurnHandlers & { worked: boolean } => handlers.get(id) as TurnHandlers & { worked: boolean };
/** Time passes, as the ticks see it. */
function pass(leads: Leads, ms: number): void {
  for (const until = clock + ms; clock < until; ) {
    clock = Math.min(until, clock + 30_000);
    leads.tick();
  }
}
/** Every agent has ended and it is told: the keeper lets go of its session last, some writes after the lead goes on no more. */
async function settled(leads: Leads): Promise<void> {
  while (held.size > 0) await new Promise<void>((resolve) => (forgot = resolve));
  expect(leads.going()).toBe(0);
}
const endOf = (leads: Leads): LeadEnd | null | undefined => leads.told().at(-1)?.ended;

let leads: Leads;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "pa-leads-"));
  clock = START;
  live = createLiveState(() => new Date(clock));
  held = new Map();
  spawned = [];
  calls = [];
  handlers = new Map();
  run = null;
  answered = "answered";
  closed = [];
  refuses = null;
  lines.length = 0;
  leads = await backend();
});
afterEach(async () => {
  await leads.leave();
  await rm(folder, { recursive: true, force: true });
});

it("starts an agent in the workspace with what its commands need, and shows it as a job that runs", async () => {
  const id = await start(leads);
  const [spec] = spawned;
  expect(spec).toMatchObject({ id, title: "Session analysis", cwd: "/ws", env: { POMADE_HOME: "/pomade", POMADE_SOCKET: "/run/pomade.sock", POMADE_WORKSPACE: "/ws", POMADE_PROJECT_ID: "__workspace__" } });
  expect(spec?.env).not.toHaveProperty("POMADE_APP_ID");
  expect(spec?.argv).toEqual(["/bin/zsh", "-l", "-i", "-c", 'export PATH="$POMADE_HOME/bin:$PATH"; claude go']);
  expect(live.entries()).toMatchObject([{ source: "run", app: "pomade-agents", job: "Session analysis", state: "working", projectId: "__workspace__", terminal: id }]);
  expect(leads.told()).toMatchObject([{ lead: id, app: "pomade-agents", what: "sessions", run: null, sources: [SOURCE], waitsSince: null, ended: null }]);
  expect([leads.beginning("sessions"), leads.beginning("work")]).toEqual([{ waits: false }, null]);
  run = { run: 4, how: null, sources: [] };
  expect(leads.beginning("sessions")).toBeNull();
});

it("leaves nothing on record when the keeper refuses", async () => {
  refuses = new Error("no keeper");
  await expect(start(leads)).rejects.toThrow("no keeper");
  expect([leads.going(), leads.told(), live.entries()]).toEqual([0, [], []]);
});

it("types the exit command when the turn is done, and is done when the agent ends", async () => {
  const id = await start(leads);
  at(id).onWorking();
  run = { run: 4, how: "ended", sources: [SOURCE] };
  at(id).onTurnDone();
  await vi.waitFor(() => expect(calls).toContain("type /exit"));
  exits(id, exitOf("exited"));
  await settled(leads);
  expect(endOf(leads)).toEqual({ at: new Date(clock).toISOString(), state: "done", reason: null });
  expect(closed).toMatchObject([[expect.any(String), { state: "done" }, false]]);
  expect([live.entries(), [...held.keys()]]).toEqual([[], []]);
});

it("stops an agent that stays after its exit command, but not one that works on", async () => {
  const id = await start(leads);
  at(id).onWorking();
  run = { run: 4, how: "ended", sources: [] };
  at(id).onTurnDone();
  at(id).onWorksAgain("working");
  pass(leads, MINUTE);
  expect(leads.going()).toBe(1);
  at(id).onTurnDone();
  pass(leads, 30_000);
  await settled(leads);
  expect(calls).toContain("stop stopped");
  expect(endOf(leads)?.state).toBe("done");
});

it("declines the question about background work, and waits for that work", async () => {
  const id = await start(leads);
  at(id).onWorking();
  at(id).onTurnDone();
  at(id).onBackgroundQuestion();
  await vi.waitFor(() => expect(calls).toContain('press "\\u001b"'));
  at(id).onBackground(true);
  run = { run: 4, how: null, sources: [] };
  pass(leads, 60 * MINUTE);
  expect(leads.going()).toBe(1);
});

it("says why it ended badly", async () => {
  const ends: [LedRun | null, () => void, string][] = [
    [null, () => undefined, "the agent exited before its turn was done"],
    [{ run: 4, how: null, sources: [] }, () => undefined, "the agent exited before its turn was done"],
    [null, () => at(last).onTurnDone(), "the agent ended its turn without beginning a run"],
    [{ run: 4, how: null, sources: [] }, () => at(last).onTurnDone(), "the agent ended its turn before the run was over"],
  ];
  let last = "";
  for (const [led, first, reason] of ends) {
    last = await start(leads);
    run = led;
    first();
    exits(last, exitOf("exited"));
    await settled(leads);
    expect(endOf(leads)).toMatchObject({ state: "failed", reason });
  }
  last = await start(leads);
  exits(last, exitOf("exited", 127));
  await settled(leads);
  expect(endOf(leads)?.reason).toBe("the command of the agent claude was not found");
  // An error of the provider's ends a turn without an answer.
  answered = "none";
  last = await start(leads);
  at(last).onTurnDone();
  exits(last, exitOf("exited"));
  await settled(leads);
  expect(endOf(leads)?.reason).toBe("the agent's turn ended without an answer");
  expect(closed.every(([, { state }, blameless]) => state === "failed" && !blameless)).toBe(true);
});

it("waits for the user at a prompt or when it never began to work, and not for ever", async () => {
  const id = await start(leads);
  pass(leads, 30_000);
  expect(leads.told()[0]?.waitsSince).not.toBeNull();
  expect(leads.beginning("sessions")).toEqual({ waits: true });
  expect(live.entries()).toMatchObject([{ state: "needs-you" }]);
  at(id).onWorking();
  expect([leads.told()[0]?.waitsSince, live.entries()[0]?.state]).toEqual([null, "working"]);
  run = { run: 4, how: null, sources: [] };
  at(id).onWaiting("permission", null);
  pass(leads, WAIT_LIMIT_MS - MINUTE);
  expect(leads.going()).toBe(1);
  pass(leads, 2 * MINUTE);
  await settled(leads);
  expect(endOf(leads)).toMatchObject({ state: "failed", reason: "the agent waited an hour for you" });
  expect(closed[0]?.[2]).toBe(true);
  expect(calls.filter((call) => call.startsWith("status"))).toEqual(["status Waiting for you", "status null", "status Waiting for you"]);
});

it("has limits: to begin, after the run, and in all, without the waits and the sleep of the Mac", async () => {
  let id = await start(leads);
  at(id).onWorking();
  pass(leads, BEGIN_LIMIT_MS);
  await settled(leads);
  expect(endOf(leads)?.reason).toBe("the agent began no run within 10 minutes");

  id = await start(leads);
  at(id).onWorking();
  run = { run: 4, how: "silent", sources: [] };
  leads.look();
  pass(leads, AFTER_RUN_MS + 30_000);
  await settled(leads);
  expect(endOf(leads)?.reason).toBe("its run was over, and the agent went on");

  id = await start(leads);
  at(id).onWorking();
  run = { run: 5, how: null, sources: [] };
  leads.look();
  pass(leads, LEAD_LIMIT_MS - 10 * MINUTE);
  at(id).onWaiting("question", null);
  pass(leads, 50 * MINUTE);
  at(id).onWaiting(null, null);
  clock += 9 * 60 * MINUTE;
  leads.tick();
  pass(leads, 5 * MINUTE);
  expect(leads.going()).toBe(1);
  pass(leads, 10 * MINUTE);
  await settled(leads);
  expect(endOf(leads)?.reason).toBe("it was not done after 12 hours");
  expect(calls.at(-1)).toBe("stop time-limit");
});

it("is stopped by the user", async () => {
  const id = await start(leads);
  at(id).onWorking();
  run = { run: 4, how: null, sources: [] };
  await leads.stop(id);
  expect(endOf(leads)).toMatchObject({ state: "stopped-by-you", reason: null });
  expect(closed).toMatchObject([[expect.any(String), {}, true]]);
  await expect(leads.stop(id)).rejects.toThrow("ended already");
});

it("is taken up by the next backend: one that runs, one that ended meanwhile, one that is gone", async () => {
  const [runs, over, gone] = [await start(leads), await start(leads), await start(leads)];
  at(runs).onWorking();
  at(over).onWorking();
  at(over).onTurnDone();
  await leads.leave();
  expect(calls).not.toContain("keeper ended");
  handlers.clear();
  held.set(over, { ...(held.get(over) as SessionInfo), state: "exited", exit: exitOf("exited") });
  held.delete(gone);
  held.set("lead:lost", { id: "lead:lost", state: "running", exit: null } as SessionInfo);
  live = createLiveState(() => new Date(clock));
  run = { run: 4, how: "ended", sources: [] };
  leads = await backend();
  leads.takeUp();
  await vi.waitFor(() => expect(closed).toHaveLength(2));
  expect(leads.going()).toBe(1);
  expect([...handlers].map(([id, { worked }]) => [id, worked])).toEqual([[runs, true]]);
  expect(live.entries().map(({ terminal }) => terminal)).toEqual([runs]);
  expect(closed.map(([, { state }]) => state)).toEqual(["done", "done"]);
  // One that is on no record is ended too: nobody would follow it.
  expect(held.get("lead:lost")?.state).toBe("exited");
});

it("goes on with the wait for the exit after a restart, without a second command", async () => {
  const id = await start(leads);
  at(id).onWorking();
  at(id).onTurnDone();
  await vi.waitFor(() => expect(calls).toContain("type /exit"));
  await leads.leave();
  handlers.clear();
  leads = await backend();
  leads.takeUp();
  expect(handlers.size).toBe(0);
  pass(leads, 30_000);
  await settled(leads);
  expect(calls.filter((call) => call.startsWith("type"))).toHaveLength(1);
});

it("ends one of another workspace, whose run is told of when that workspace is open again", async () => {
  await start(leads);
  await leads.leave();
  leads = await backend("/other");
  leads.takeUp();
  await settled(leads);
  expect([closed, leads.told()]).toEqual([[], []]);
  await leads.leave();
  leads = await backend();
  leads.takeUp();
  expect(closed).toMatchObject([[expect.any(String), { state: "failed", reason: "another workspace was opened" }, true]]);
});

it("ends with Pomade, and its keeper with it", async () => {
  await start(leads);
  await leads.quit();
  expect(endOf(leads)).toMatchObject({ state: "failed", reason: "Pomade was quit" });
  expect(closed[0]?.[2]).toBe(true);
  expect(calls.at(-1)).toBe("keeper ended");
});

it("finds the session of an agent that takes no id", async () => {
  const id = await start(leads, "codex");
  expect(leads.told()[0]?.session).toBeNull();
  at(id).onWorking();
  leads.tick();
  expect(leads.told()[0]?.session).toBe("found");
  expect(calls).toContain("bind found");
});
