import type { HostClient } from "pomade-kit/sdk";
import { HostError } from "pomade-kit/sdk";
import { describe, expect, it } from "vitest";

import { PROVIDER_READY_EVENT } from "../../shared/providers.ts";
import { followPomade, knowsProviderSessions, type PlatformFacts } from "./platform.ts";

describe("whether anybody listens to provider.ready", () => {
  /** A Pomade that answers the question when told to, and what the app heard. */
  function setup() {
    const heard: boolean[] = [];
    let changed: (name: string, subscribed: boolean) => void = () => undefined;
    let answer: (listening: boolean) => void = () => undefined;
    const nothing = (): void => undefined;
    const host = {
      project: { list: () => Promise.resolve({ projects: [] }) },
      agentTabs: { list: () => Promise.resolve([]) },
      events: {
        subscribe: () => Promise.resolve({ unsubscribe: nothing }),
        onSubscribersChange: (callback: typeof changed) => ((changed = callback), nothing),
        hasSubscribers: () => new Promise<boolean>((resolve) => (answer = resolve)),
      },
    } as unknown as HostClient;
    const facts: PlatformFacts = { setProjects: nothing, bind: nothing, listTabs: nothing, tabChanged: nothing, tabExited: nothing, runStarted: nothing, runWaiting: nothing, runFinished: nothing, appBackend: nothing, ready: nothing, providersListen: (listening) => heard.push(listening) };
    followPomade(host, facts, { workspace: null, log: nothing });
    return {
      heard,
      change: (name: string, subscribed: boolean) => changed(name, subscribed),
      async answer(listening: boolean) {
        answer(listening);
        await new Promise((resolve) => setImmediate(resolve));
      },
    };
  }

  it("is asked on connecting and followed from then on, for that event only", async () => {
    const { heard, change, answer } = setup();
    await answer(false);
    change("sessions.changed", true);
    change(PROVIDER_READY_EVENT, true);
    expect(heard).toEqual([false, true]);
  });

  it("is what a change says, when one comes before the older answer", async () => {
    const { heard, change, answer } = setup();
    change(PROVIDER_READY_EVENT, true);
    await answer(false);
    expect(heard).toEqual([true]);
  });
});

describe("whether Pomade knows the sessions providers run", () => {
  it("shows in whether it serves the power calls", async () => {
    expect(await knowsProviderSessions({ power: { release: () => Promise.resolve() } })).toBe(true);
    expect(await knowsProviderSessions({ power: { release: () => Promise.reject(new HostError("unknown-method", "No method")) } })).toBe(false);
  });
});
