import { createTestProvider } from "pomade-kit/fake-host";
import type { ProviderSession } from "pomade-kit/protocol";
import { beforeEach, describe, expect, it } from "vitest";

import { createLiveState, type LiveState } from "./live-state.ts";
import { UNHEARD_MS, startProviderLive, type ProviderLive } from "./provider-live.ts";

const [MATE, CREW, LOOKOUT] = createTestProvider({ projectId: "alpha", cwd: "/w/alpha/.worktrees/t-1" }).reports.started as [ProviderSession, ProviderSession, ProviderSession];
const ended = ({ live: _live, ...session }: ProviderSession): ProviderSession => session;

describe("the sessions agent providers run", () => {
  let live: LiveState;
  let running: ProviderLive;
  let agents: Record<string, string>;
  let clock: number;
  let timers: Map<number, { at: number; run: () => void }>;

  beforeEach(() => {
    clock = 0;
    timers = new Map();
    agents = { harbor: "harbor-crew" };
    let next = 0;
    live = createLiveState(() => new Date(clock));
    running = startProviderLive({
      live,
      agentOf: (app) => agents[app] ?? null,
      log: () => undefined,
      timers: { set: (run, ms) => (timers.set(++next, { at: clock + ms, run }), next), clear: (handle) => void timers.delete(handle as number) },
    });
  });

  const pass = (ms: number): void => {
    clock += ms;
    for (const [id, { at, run }] of [...timers]) if (at <= clock && timers.delete(id)) run();
  };
  const ids = (): (string | null)[] => live.entries().map((e) => e.sessionId);

  it("are live from the report that says so to the one that doesn't, as their provider's agent in their place", () => {
    running.reported("harbor", [MATE, CREW]);
    expect(live.entries()).toMatchObject([
      { source: "provider", key: MATE.id, sessionId: MATE.id, agent: "harbor-crew", cwd: null, projectId: "__workspace__", state: "idle", job: null, terminal: null },
      { source: "provider", key: CREW.id, agent: "harbor-crew", cwd: "/w/alpha/.worktrees/t-1", projectId: "alpha", state: "working", pids: [424242] },
    ]);
    running.reported("harbor", [ended(CREW)]);
    expect(ids()).toEqual([MATE.id]);
    expect(live.ofSession(CREW.id).live).toBe("closed");
  });

  it("follow their provider's agent, which may be reported after them", () => {
    agents = {};
    running.reported("harbor", [CREW]);
    expect(live.entries()[0]?.agent).toBe("harbor");
    agents = { harbor: "harbor-crew" };
    running.agentChanged("harbor");
    expect(live.entries()[0]?.agent).toBe("harbor-crew");
  });

  it("are no other provider's to change or end", () => {
    running.reported("harbor", [CREW]);
    running.reported("other-app", [ended(CREW), { ...MATE, id: CREW.id }]);
    running.refused("other-app", CREW.id);
    expect(live.entries()).toMatchObject([{ agent: "harbor-crew", state: "working" }]);
    running.refused("harbor", CREW.id);
    expect(ids()).toEqual([]);
  });

  it("end at once when Pomade says that the app's backend stopped, and only that app's", () => {
    running.reported("harbor", [MATE, CREW]);
    running.reported("other-app", [LOOKOUT]);
    for (const payload of [null, { app: "harbor" }, { app: "harbor", state: "started" }, { app: "elsewhere", state: "stopped" }]) running.backend(payload);
    expect(ids()).toHaveLength(3);
    running.backend({ app: "harbor", state: "stopped" });
    expect(ids()).toEqual([LOOKOUT.id]);
    running.reported("harbor", [CREW]);
    expect(ids()).toEqual([LOOKOUT.id, CREW.id]);
  });

  it("stay live through any silence while somebody listens to provider.ready", () => {
    running.heard(true);
    running.reported("harbor", [CREW]);
    pass(24 * 60 * UNHEARD_MS);
    expect(ids()).toEqual([CREW.id]);
  });

  it("end when nobody listens and their provider has not reported for 60 s", () => {
    running.reported("harbor", [CREW]);
    running.reported("other-app", [LOOKOUT]);
    pass(10 * UNHEARD_MS);
    running.heard(false);
    pass(UNHEARD_MS - 1);
    expect(ids()).toEqual([CREW.id, LOOKOUT.id]);
    running.reported("other-app", []);
    pass(1);
    expect(ids()).toEqual([LOOKOUT.id]);
    pass(UNHEARD_MS);
    expect(ids()).toEqual([]);
  });

  it("stay live though nobody listens, with a Pomade that says when a backend stopped", () => {
    running.reported("harbor", [CREW]);
    running.heard(false);
    pass(UNHEARD_MS - 1);
    // Known only once Pomade answered: the time counted so far is void.
    running.toldOfStops(true);
    running.reported("harbor", [MATE]);
    pass(24 * 60 * UNHEARD_MS);
    expect(ids()).toEqual([CREW.id, MATE.id]);
    running.backend({ app: "harbor", state: "stopped" });
    expect(ids()).toEqual([]);
    // The next Pomade may be an older one.
    running.drop();
    running.reported("harbor", [CREW]);
    pass(UNHEARD_MS);
    expect(ids()).toEqual([]);
  });

  it("stay live when a provider listens again in time", () => {
    running.reported("harbor", [CREW]);
    running.heard(false);
    pass(UNHEARD_MS - 1);
    running.heard(true);
    pass(UNHEARD_MS);
    expect(ids()).toEqual([CREW.id]);
  });

  it("are let go with the connection to Pomade, their timers too", () => {
    running.reported("harbor", [MATE, CREW]);
    running.heard(false);
    running.drop();
    expect(ids()).toEqual([]);
    expect(timers.size).toBe(0);
  });
});
