// The agents that lead the runs of the analysis, run by the app itself with no tab (docs/modules/analysis/leads.md): started in a session of its keeper,
// followed turn by turn, ended by their exit command once their turn is done, and brought to an end when they do not come to one.
//
// - **The record decides** (`store.ts`): what happened is saved before what follows from it is done, so a backend that starts later goes on from there.
// - **One tick** looks at the times on record; no timer has to outlive anything.
// - **An end is told once** to the rest of the app: to the session's events and status, and to the run it led.

import { randomUUID } from "node:crypto";

import { AGENT_EXIT_WAIT_MS, NOT_STARTED_MS, agentArgv, agentEnd, answeredEnd, type AgentTurns, type TurnAnswer } from "pomade-kit/agent-run";
import { POMADE_ENV, WORKSPACE_PROJECT_ID, type AgentProvider, type SessionExit, type SessionInfo, type TerminalTheme } from "pomade-kit/protocol";

import type { LeadEnd, LeadTold } from "../../../shared/analysis-leads.ts";
import type { SourceRef } from "../../../shared/analysis-runs.ts";
import { START_KINDS, START_NAMES, type StartKind } from "../../../shared/analysis-starting.ts";
import type { LaunchSpec } from "../../../shared/roster.ts";
import type { LiveState } from "../../sessions/live-state.ts";
import { runKey } from "../../sessions/runner-runs.ts";
import { RunError } from "../runs/runs.ts";
import type { Keeper, KeeperListeners } from "./keeper.ts";
import type { Lead, LeadStore } from "./store.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** How long a lead may work, its waits for the user not counted. A run over all that waits takes some hours. */
export const LEAD_LIMIT_MS = 12 * HOUR;
/** How long it may wait for the user in one go. */
export const WAIT_LIMIT_MS = HOUR;
/** How long it may work without having begun its run. */
export const BEGIN_LIMIT_MS = 10 * MINUTE;
/** How long it may go on after its run ended. */
export const AFTER_RUN_MS = 10 * MINUTE;
/** How the keeper's sessions of leads begin. */
const ID = "lead:";
const TICK_MS = 1000;
/** Ticks further apart than this: the Mac slept, which counts for no limit. */
const SLEPT_MS = MINUTE;
/** What an agent has to end by itself when it is stopped. */
const STOP_GRACE_MS = 3000;
/** How long a stop waits for the end it brings. */
const ENDED_WITHIN_MS = 6000;
/** A shell's status for a command it does not find. */
const NO_COMMAND = 127;
/** What an attached tab says of one that waits. */
export const WAITS_WORDS = "Waiting for you";

/** The run of a session, as the analysis database has it. */
export interface LedRun {
  run: number;
  /** `null`: it goes on. `ended`: its lead ended it. */
  how: "ended" | "closed" | "silent" | null;
  sources: SourceRef[];
}

export interface LeadsOptions {
  store: LeadStore;
  /** The workspace that is open, as Pomade names it. */
  workspace: string;
  /** The backend's environment. */
  env: Readonly<Record<string, string | undefined>>;
  /** The app's name, for the reasons that say who ended an agent. */
  app: string;
  appId: string;
  keeper: (listeners: KeeperListeners) => Keeper;
  turns: AgentTurns;
  shell: string;
  live: Pick<LiveState, "put">;
  /** The latest run of session `id` after run `after`; `null`: none, or it cannot be read now. */
  runOf: (id: string, after: number) => LedRun | null;
  /** The session of an agent that did not take an id; `null`: not known yet. */
  findSession: (lead: Lead, taken: ReadonlySet<string>) => string | null;
  /** Whether the last turn of a session had an answer. */
  answerOf: (session: string) => Promise<TurnAnswer>;
  /** A session belongs to the Workspace project. */
  bind: (session: string) => void;
  /** A lead ended. `blameless`: what it left undone counts as no failed try of it, for the user, Pomade or an unanswered question ended it. */
  closed: (session: string, end: LeadEnd, blameless: boolean) => void;
  /** Something of what `told` says changed. */
  changed: () => void;
  now: () => Date;
  log: (line: string) => void;
}

export interface LeadStart {
  what: StartKind;
  agent: string;
  provider: AgentProvider;
  /** Its launch spec, for the session id the app gives. */
  spec: (session: string) => LaunchSpec;
  sources: SourceRef[];
  after: number;
}

export interface Leads {
  start(params: LeadStart): Promise<string>;
  /** A lead that goes on and has begun no run; `waits`: for the user. */
  beginning(what: StartKind): { waits: boolean } | null;
  /** The user stops one. Resolves once it ended. */
  stop(id: string): Promise<void>;
  told(): LeadTold[];
  /** How many go on. */
  going(): number;
  /** The runs or the sessions changed. */
  look(): void;
  /** Go on with those on record. */
  takeUp(): void;
  /** One look at the times. */
  tick(): void;
  /** Pomade's theme, for the terminals of the agents. */
  setTheme(theme: TerminalTheme): void;
  /** Pomade quits: all are ended, and the keeper with them. */
  quit(): Promise<void>;
  /** The backend stops and another takes them up; a keeper that holds none is ended. */
  leave(): Promise<void>;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function createLeads(options: LeadsOptions): Leads {
  const { store, workspace, env, app, appId, turns, shell, live, runOf, findSession, answerOf, bind, closed, changed, now, log } = options;
  /** Those whose session is being started: the keeper does not know them yet. */
  const starting = new Set<string>();
  const stopping = new Set<string>();
  /** Since when one is followed that was not seen working. */
  const followedAt = new Map<string, number>();
  /** Since when the run of one is over. */
  const overAt = new Map<string, number>();
  const ends = new Map<string, Set<() => void>>();
  const endingIds = new Set<string>();
  const ending = new Set<Promise<void>>();
  let ticking: NodeJS.Timeout | null = null;
  let lastTick = 0;
  let left = false;

  const going = (): Lead[] => store.all().filter(({ ended }) => ended === null);
  const byId = (id: string): Lead | undefined => going().find((lead) => lead.id === id);

  /** Save and tell. */
  const keep = (lead: Lead): Promise<void> => {
    show(lead);
    changed();
    return store.save();
  };
  const show = (lead: Lead): void => {
    live.put(
      "run",
      runKey(appId, lead.id),
      lead.ended !== null
        ? null
        : { sessionId: lead.session, agent: lead.agent, cwd: lead.workspace, projectId: WORKSPACE_PROJECT_ID, state: lead.waitsSince === null ? "working" : "needs-you", job: START_NAMES[lead.what], terminal: lead.id, app: appId, ...(lead.waitsSince === null ? {} : { since: lead.waitsSince }) },
    );
  };

  const setWaiting = (lead: Lead, waits: boolean): void => {
    if (waits === (lead.waitsSince !== null)) return;
    const at = now();
    if (waits) {
      lead.waitsSince = at.toISOString();
      lead.waitCountsFrom = at.getTime();
    } else {
      lead.countsFrom += at.getTime() - (lead.waitCountsFrom ?? at.getTime());
      lead.waitsSince = null;
      lead.waitCountsFrom = null;
    }
    log(`analysis: ${lead.id} ${waits ? "waits for the user" : "goes on"}`);
    keeper.setStatus(lead.id, waits ? WAITS_WORDS : null).catch((err: unknown) => log(`keeper: the status of ${lead.id} was not set: ${message(err)}`));
    void keep(lead);
  };

  const stopNow = (lead: Lead): void => {
    if (stopping.has(lead.id)) return;
    stopping.add(lead.id);
    keeper.stop(lead.id, lead.stoppedAs, STOP_GRACE_MS).catch((err: unknown) => {
      // The next tick tries again.
      stopping.delete(lead.id);
      log(`analysis: ${lead.id} was not stopped: ${message(err)}`);
    });
  };
  /** End one that does not end by itself. */
  const bringDown = (lead: Lead, why: string, stoppedAs: Lead["stoppedAs"]): void => {
    if (lead.why !== null) return;
    lead.why = why;
    lead.stoppedAs = stoppedAs;
    log(`analysis: ${lead.id} is ended: ${why}`);
    void keep(lead).then(() => stopNow(lead));
  };

  /** What became of the run it leads. */
  const learn = (lead: Lead): LedRun | null => {
    if (lead.session === null) {
      lead.session = findSession(lead, new Set(store.all().flatMap(({ session }) => session ?? [])));
      if (lead.session === null) return null;
      bind(lead.session);
      void keep(lead);
    }
    const run = lead.workspace === workspace ? runOf(lead.session, lead.after) : null;
    if (run !== null && run.run !== lead.run) {
      lead.run = run.run;
      void keep(lead);
    }
    if (run === null || run.how === null) overAt.delete(lead.id);
    else if (!overAt.has(lead.id)) overAt.set(lead.id, now().getTime());
    return run;
  };

  const follow = (lead: Lead): void => {
    if (!lead.worked) followedAt.set(lead.id, now().getTime());
    const exitVoid = (): void => {
      lead.exitAt = null;
      lead.backgroundAsked = lead.worksOn = false;
      void keep(lead);
    };
    turns.watch(
      lead.id,
      lead.provider,
      {
        onWorking() {
          lead.worked = true;
          setWaiting(lead, false);
          void keep(lead);
        },
        onTurnDone() {
          lead.exitAt = now().toISOString();
          lead.backgroundAsked = lead.worksOn = false;
          void keep(lead).then(() => turns.type(lead.id, lead.exit));
        },
        onWaiting: (prompt) => setWaiting(lead, prompt !== null),
        onPromptLines: () => undefined,
        onBackground(on) {
          if (on) exitVoid();
        },
        onBackgroundQuestion() {
          lead.backgroundAsked = true;
          void keep(lead).then(() => turns.press(lead.id, "\x1b"));
        },
        onWorksAgain(by) {
          if (by === "prompt") return exitVoid();
          lead.worksOn = true;
          void keep(lead);
        },
      },
      { worked: lead.worked },
    );
  };

  /** Tell the rest of the app of an end, in the workspace the lead belongs to: its run and its session are known there only. */
  const tell = async (lead: Lead): Promise<void> => {
    if (lead.ended === null || lead.told || lead.workspace !== workspace) return;
    lead.told = true;
    if (lead.session !== null) closed(lead.session, lead.ended, lead.why !== null && lead.stoppedAs !== "time-limit");
    await keep(lead);
  };

  /** How it ended. What the app did itself is said in the app's words; a run that was ended as it should be is done, whatever came after. */
  const endOf = async (lead: Lead, exit: SessionExit | null): Promise<LeadEnd> => {
    const at = new Date(exit?.at ?? now()).toISOString();
    const run = learn(lead);
    const facts = { exitSent: lead.exitAt !== null, backgroundAsked: lead.backgroundAsked };
    let end = agentEnd(exit, facts, app);
    if (run?.how === "ended") return { at, state: "done", reason: null };
    if (end.state === "stopped-by-you" || (lead.why !== null && lead.stoppedAs === "stopped-by-you")) return { at, state: "stopped-by-you", reason: null };
    if (lead.why !== null) return { at, state: "failed", reason: lead.why };
    if (exit?.reason === "exited" && exit.code === NO_COMMAND) return { at, state: "failed", reason: `the command of the agent ${lead.agent} was not found` };
    if (end.state === "done" && lead.session !== null) end = answeredEnd(end, await answerOf(lead.session).catch((): TurnAnswer => "unknown"));
    if (end.state === "done") end = { state: "failed", reason: run === null ? "the agent ended its turn without beginning a run" : "the agent ended its turn before the run was over" };
    return { at, ...end };
  };

  const end = async (lead: Lead, exit: SessionExit | null): Promise<void> => {
    if (lead.ended !== null || endingIds.has(lead.id)) return;
    endingIds.add(lead.id);
    turns.unwatch(lead.id);
    const ended = await endOf(lead, exit);
    lead.waitsSince = null;
    lead.waitCountsFrom = null;
    lead.ended = ended;
    log(`analysis: ${lead.id} ended: ${ended.state}${ended.reason === null ? "" : ` (${ended.reason})`}`);
    await keep(lead);
    await tell(lead);
    endingIds.delete(lead.id);
    stopping.delete(lead.id);
    followedAt.delete(lead.id);
    overAt.delete(lead.id);
    if (exit !== null) await keeper.forget(lead.id).catch((err: unknown) => log(`keeper: ${lead.id} is still held: ${message(err)}`));
    for (const listener of ends.get(lead.id) ?? []) listener();
    ends.delete(lead.id);
  };
  const toEnd = (lead: Lead, exit: SessionExit | null): void => {
    const work = end(lead, exit).catch((err: unknown) => log(`analysis: the end of ${lead.id} was not taken in: ${message(err)}`));
    ending.add(work);
    void work.finally(() => ending.delete(work));
  };

  const heard = (sessions: readonly SessionInfo[]): void => {
    // One nobody follows: its start or its end was cut off half way.
    for (const { id, state } of sessions) {
      if (!id.startsWith(ID) || starting.has(id) || byId(id) !== undefined) continue;
      const over = state === "running" ? keeper.stop(id, "stopped", STOP_GRACE_MS) : keeper.forget(id);
      over.catch((err: unknown) => log(`keeper: ${id} is on no record and still held: ${message(err)}`));
    }
    for (const lead of going()) {
      if (starting.has(lead.id)) continue;
      const session = sessions.find(({ id }) => id === lead.id);
      if (session === undefined || session.state === "exited") toEnd(lead, session?.exit ?? null);
      else {
        // What was asked of a keeper that went away is asked again.
        stopping.delete(lead.id);
        if (lead.workspace !== workspace) bringDown(lead, "another workspace was opened", "stopped");
        else if (lead.why === null && (lead.exitAt === null || lead.worksOn)) follow(lead);
      }
    }
  };

  const keeper = options.keeper({
    heard,
    exited(id, exit) {
      const lead = byId(id);
      if (lead !== undefined) toEnd(lead, exit);
    },
    wanted: () => going().length > 0,
  });

  const tick = (): void => {
    const at = now().getTime();
    const slept = lastTick !== 0 && at - lastTick > SLEPT_MS ? at - lastTick : 0;
    lastTick = at;
    for (const lead of going()) {
      if (slept > 0) {
        lead.countsFrom += slept;
        if (lead.waitCountsFrom !== null) lead.waitCountsFrom += slept;
        void store.save();
      }
      if (starting.has(lead.id) || endingIds.has(lead.id)) continue;
      if (lead.why !== null) {
        stopNow(lead);
        continue;
      }
      if (lead.exitAt !== null && !lead.worksOn) {
        if (at - Date.parse(lead.exitAt) >= AGENT_EXIT_WAIT_MS) stopNow(lead);
        continue;
      }
      if (lead.session === null) learn(lead);
      const followed = followedAt.get(lead.id);
      if (!lead.worked && lead.waitsSince === null && followed !== undefined && at - followed >= NOT_STARTED_MS) setWaiting(lead, true);
      if (lead.waitCountsFrom !== null) {
        if (at - lead.waitCountsFrom >= WAIT_LIMIT_MS) bringDown(lead, "the agent waited an hour for you", "stopped");
        continue;
      }
      const worked = at - lead.countsFrom;
      const over = overAt.get(lead.id);
      if (worked >= LEAD_LIMIT_MS) bringDown(lead, "it was not done after 12 hours", "time-limit");
      else if (over !== undefined && at - over >= AFTER_RUN_MS) bringDown(lead, "its run was over, and the agent went on", "time-limit");
      else if (lead.run === null && worked >= BEGIN_LIMIT_MS && learn(lead) === null) bringDown(lead, "the agent began no run within 10 minutes", "time-limit");
    }
    if (going().length === 0 && ticking !== null) {
      clearInterval(ticking);
      ticking = null;
    }
  };
  const keepTicking = (): void => {
    if (left || ticking !== null) return;
    lastTick = 0;
    ticking = setInterval(tick, TICK_MS);
  };

  /** Resolves once it ended, or after a while. */
  const ended = (lead: Lead): Promise<void> =>
    new Promise((resolve) => {
      if (lead.ended !== null) return resolve();
      const timer = setTimeout(resolve, ENDED_WITHIN_MS);
      const done = (): void => {
        clearTimeout(timer);
        resolve();
      };
      ends.set(lead.id, (ends.get(lead.id) ?? new Set()).add(done));
    });
  const settle = async (): Promise<void> => {
    left = true;
    if (ticking !== null) clearInterval(ticking);
    ticking = null;
    turns.close();
    await Promise.all(ending);
    if (going().length === 0) await keeper.end().catch((err: unknown) => log(`keeper: it was not ended: ${message(err)}`));
    keeper.close();
    await store.written();
  };

  return {
    async start({ what, agent, provider, spec, sources, after }) {
      const given = randomUUID();
      const { line, exit, sessionId } = spec(given);
      const at = now();
      const lead: Lead = {
        id: `${ID}${randomUUID()}`,
        what,
        workspace,
        agent,
        provider,
        exit,
        session: sessionId,
        sources,
        after,
        run: null,
        startedAt: at.toISOString(),
        worked: false,
        exitAt: null,
        backgroundAsked: false,
        worksOn: false,
        waitsSince: null,
        countsFrom: at.getTime(),
        waitCountsFrom: null,
        why: null,
        stoppedAs: "stopped",
        ended: null,
        told: false,
      };
      starting.add(lead.id);
      try {
        await store.add(lead);
        const home = env.POMADE_HOME;
        const passed = Object.fromEntries([POMADE_ENV.workspace, POMADE_ENV.socket, "POMADE_HOME"].flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]]])));
        // As in a tab: Pomade's commands first, after what the user's shell profile makes of the path.
        const path = home === undefined ? "" : 'export PATH="$POMADE_HOME/bin:$PATH"; ';
        await keeper.spawn({ id: lead.id, title: START_NAMES[what], argv: agentArgv(shell, `${path}${line}`), cwd: workspace, env: { ...passed, POMADE_PROJECT_ID: WORKSPACE_PROJECT_ID } });
      } catch (err) {
        await store.remove(lead.id);
        throw err;
      } finally {
        starting.delete(lead.id);
      }
      log(`analysis: ${lead.id} started: ${START_NAMES[what]}, agent ${agent}`);
      if (lead.session !== null) bind(lead.session);
      show(lead);
      changed();
      if (lead.ended === null && !endingIds.has(lead.id)) follow(lead);
      keepTicking();
      return lead.id;
    },
    beginning(what) {
      const lead = going().find((one) => one.what === what && learn(one) === null);
      return lead === undefined ? null : { waits: lead.waitsSince !== null };
    },
    async stop(id) {
      const lead = byId(id);
      if (lead === undefined) throw new RunError("unknown", "This agent has ended already");
      bringDown(lead, "stopped by you", "stopped-by-you");
      await ended(lead);
      if (lead.ended === null) throw new RunError("not-now", "The agent was asked to end and has not ended yet");
    },
    told: () => {
      const ours = store.all().filter((lead) => lead.workspace === workspace);
      const last = START_KINDS.flatMap((what) => ours.findLast((lead) => lead.what === what && lead.ended !== null) ?? []);
      return [...ours.filter((lead) => lead.ended === null), ...last].map((lead) => {
          const run = lead.session === null ? null : runOf(lead.session, lead.after);
          return { lead: lead.id, app: appId, what: lead.what, run: run?.run ?? lead.run, session: lead.session, sources: run?.sources ?? lead.sources, startedAt: lead.startedAt, waitsSince: lead.waitsSince, ended: lead.ended };
      });
    },
    going: () => going().length,
    look() {
      for (const lead of going()) learn(lead);
    },
    takeUp() {
      for (const lead of store.all()) void tell(lead);
      const on = going();
      if (on.length === 0) return;
      log(`analysis: ${on.length} on record that did not end; the keeper is asked`);
      for (const lead of on) {
        if (lead.session !== null && lead.workspace === workspace) bind(lead.session);
        show(lead);
      }
      keeper.follow();
      keepTicking();
    },
    tick,
    setTheme: (theme) => keeper.setTheme(theme),
    async quit() {
      const on = going();
      for (const lead of on) bringDown(lead, "Pomade was quit", "stopped");
      await Promise.all(on.map(ended));
      await settle();
    },
    leave: settle,
  };
}
