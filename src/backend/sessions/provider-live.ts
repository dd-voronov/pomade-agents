// The sessions agent providers run now, in processes of their own and not in a terminal
// (`ProviderSession.live`; docs/contracts/agent-providers.md "Agent providers"): the live state's source `provider`.
//
// - **In effect at once.** A call's sessions are taken in the moment it comes, before anything of it is
//   written to a file, in the order the calls came. So whoever got the answer to a report without `live`
//   finds the session gone from `sessions.liveIn`, whatever file is still being written.
// - **Only in memory.** No file says that a session runs, and nothing is held over a connection to
//   Pomade: a provider reports again at every `provider.ready`.
// - **A provider that is gone runs nothing.** Pomade says that an app's backend stopped (`app.backend`),
//   and its sessions end at once. Only where Pomade does not say it is nobody listening to `provider.ready`
//   the sign: a provider listens to it for as long as it runs. Then the sessions of a provider that has
//   not reported for `UNHEARD_MS` end. Silence alone ends nothing: a provider reports only changes.

import { WORKSPACE_PROJECT_ID, isAppBackendPayload, type ProviderSession } from "pomade-kit/protocol";

import type { LiveFacts, LiveState } from "./live-state.ts";
import { REAL_TIMERS, type Timers } from "./status-window.ts";

/** With a Pomade that does not send `app.backend`: how long the sessions of a provider stay live while nobody
 *  listens to `provider.ready` and it reports nothing. */
export const UNHEARD_MS = 60_000;

export interface ProviderLiveOptions {
  live: Pick<LiveState, "put">;
  /** The id of the agent the app `app` reported; `null` while it has reported none. */
  agentOf: (app: string) => string | null;
  log: (line: string) => void;
  timers?: Timers;
}

export interface ProviderLive {
  /** The app `app` reported `sessions`: the ones with `live` run now, the others don't. */
  reported(app: string, sessions: readonly ProviderSession[]): void;
  /** Session `id`, as `app` reported it, is another provider's. */
  refused(app: string, id: string): void;
  /** The agent `app` reported may be another one now. */
  agentChanged(app: string): void;
  /** Pomade's `app.backend`, as it crossed the bus. */
  backend(payload: unknown): void;
  /** Whether the connected Pomade sends `app.backend`; until it is known, it is taken not to. */
  toldOfStops(told: boolean): void;
  /** Whether anybody listens to `provider.ready` now. */
  heard(listening: boolean): void;
  /** Let go of every session: the connection to Pomade ended. */
  drop(): void;
  stop(): void;
}

interface Running {
  app: string;
  session: ProviderSession & { live: NonNullable<ProviderSession["live"]> };
}

const runs = (session: ProviderSession): session is Running["session"] => session.live !== undefined;

export function startProviderLive({ live, agentOf, log, timers = REAL_TIMERS }: ProviderLiveOptions): ProviderLive {
  /** By session id. */
  const running = new Map<string, Running>();
  /** While nobody listens: when each app's sessions end. */
  const ends = new Map<string, unknown>();
  let listening = true;
  let told = false;

  const factsOf = ({ app, session }: Running): LiveFacts => ({
    sessionId: session.id,
    agent: agentOf(app) ?? app,
    cwd: session.live.cwd ?? null,
    projectId: "project" in session.place ? session.place.project : WORKSPACE_PROJECT_ID,
    state: session.live.state,
    job: null,
    terminal: null,
    ...(session.live.pids === undefined ? {} : { pids: session.live.pids }),
  });
  const show = (one: Running): void => live.put("provider", one.session.id, factsOf(one));
  const end = (id: string): void => {
    if (running.delete(id)) live.put("provider", id, null);
  };
  const idsOf = (app: string): string[] => [...running].flatMap(([id, one]) => (one.app === app ? [id] : []));
  const endAll = (app: string, why: string): void => {
    const ids = idsOf(app);
    if (ids.length > 0) log(`providers: ${why}, so its ${ids.length} live session${ids.length === 1 ? " is" : "s are"} over`);
    for (const id of ids) end(id);
  };

  const stay = (app: string): void => {
    timers.clear(ends.get(app));
    ends.delete(app);
  };
  /** Count the time `app` may stay unheard from now on, while nobody listens and Pomade would not tell. */
  const wait = (app: string): void => {
    stay(app);
    if (told || listening || idsOf(app).length === 0) return;
    ends.set(
      app,
      timers.set(() => {
        ends.delete(app);
        endAll(app, `${app} has not reported for ${UNHEARD_MS / 1000} s and nobody listens to provider.ready`);
      }, UNHEARD_MS),
    );
  };
  /** Count anew for every app. */
  const recount = (): void => {
    for (const app of new Set([...ends.keys(), ...[...running.values()].map((one) => one.app)])) wait(app);
  };
  const drop = (): void => {
    told = false;
    for (const app of [...ends.keys()]) stay(app);
    for (const id of [...running.keys()]) end(id);
  };

  return {
    reported(app, sessions) {
      for (const session of sessions) {
        const held = running.get(session.id);
        if (held !== undefined && held.app !== app) continue;
        if (!runs(session)) {
          end(session.id);
          continue;
        }
        const one = { app, session };
        running.set(session.id, one);
        show(one);
      }
      wait(app);
    },

    refused(app, id) {
      if (running.get(id)?.app === app) end(id);
    },

    agentChanged(app) {
      for (const one of running.values()) if (one.app === app) show(one);
    },

    backend(payload) {
      if (!isAppBackendPayload(payload) || payload.state !== "stopped") return;
      stay(payload.app);
      endAll(payload.app, `the backend of ${payload.app} stopped`);
    },

    toldOfStops(is) {
      told = is;
      recount();
    },

    heard(is) {
      listening = is;
      recount();
    },

    drop,
    stop: drop,
  };
}
