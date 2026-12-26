// What agent providers report of their agent and their sessions (docs/contracts/agent-providers.md "Agent
// providers"), kept in the app's data folder beside the session records: `providers/<app id>.yaml`
// and `reports/<session id>.yaml`. The kit checks the reports; here is what only this app can say.
//
// - **Whose it is.** The provider is the broker's caller. A session belongs to the provider that
//   reported it first: its one file, named by the session, says which, so another provider's report
//   of it is refused, also when both come at once.
// - **A report replaces the one before,** its usage merged by quarter. The same one again writes
//   nothing and reads nothing: what is held in memory says it already.
// - **An agent's id is its own.** One the roster or another provider has is refused. An agent folder
//   that appears later under a reported id is a fact of the disk, so the roster holds it; the
//   provider's agent then says `idTaken`, and the log does.
// - **An agent folder can be a provider's own** (`ProviderAgent.folder`): then it is no agent of the roster, and
//   its sessions are the provider's, reported or not. One the user set up as an agent is refused.
// - **A report needs no transcript**: it is kept, and joins the session when its transcript appears.
// - **Whether a session runs is in effect at once and in no file**: `provider-live.ts` hears of a call's
//   sessions before anything of the call is written.
//
// Reported texts are data. The ids that name files are held to the rule of record ids.

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { APP_ID_RE, checkReportAgentParams, checkReportSessionsParams, mergeUsageQuarters, type ProviderSession, type RefusedSession } from "pomade-kit/protocol";
import { HostError } from "pomade-kit/sdk";

import type { ProviderAgentsAnswer, ProviderAgentsChanged, ReportedAgent, SessionReport } from "../../shared/providers.ts";
import type { KeptProvider, KeptReport } from "../records/record-file.ts";
import type { FileSet } from "../records/record-store.ts";
import type { Roster } from "../roster/roster.ts";
import type { ProviderLive } from "./provider-live.ts";
import type { ProviderStarts } from "./provider-starts.ts";
import { isRecordId } from "./rules.ts";

/** Sessions of one report kept at once. */
const KEEP_BATCH = 32;

export interface ReportsOptions {
  /** The files; `null` when they cannot be kept, `noRecords` says why. */
  store: { reports: FileSet<KeptReport>; providers: FileSet<KeptProvider> } | null;
  noRecords: string;
  roster: Pick<Roster, "answer" | "refresh" | "onChange" | "claimProblem">;
  starts: ProviderStarts;
  /** The sessions the providers run now. */
  running: Pick<ProviderLive, "reported" | "refused" | "agentChanged">;
  log: (line: string) => void;
}

export interface Reports {
  /** `provider.reportAgent` by the app `app`. Rejects with `HostError`: `invalid-params` (malformed, or
   *  the id is taken, or the folder is another's), `not-ready` (nothing is kept, or whose the folder is
   *  cannot be told), `io-error`. */
  reportAgent(app: string, params: unknown): Promise<void>;
  /** `provider.reportSessions` by the app `app`; the sessions not taken, by their place in the call.
   *  Rejects with `HostError` for a call refused whole: `invalid-params`, `not-ready`. */
  reportSessions(app: string, params: unknown): Promise<RefusedSession[]>;
  /** The agent each provider reported (`provider.agents`). */
  agents(): ProviderAgentsAnswer;
  /** The ids of the agents reported. */
  agentIds(): string[];
  /** The app whose agent `id` runs sessions in a folder of its own; `null`: none, so `id` is a roster agent's. */
  appOfAgent(id: string): string | null;
  /** The report of session `id`; `null` when none is kept. */
  ofSession(id: string): KeptReport | null;
  /** The id of every session with a report kept. */
  sessionIds(): string[];
  /** What a session says of its report. */
  describe(report: KeptReport): SessionReport;
  /** Called with a session whose report, or whose provider's agent, changed; returns an unsubscribe function. */
  onSession(listener: (id: string) => void): () => void;
  /** Called with the new revision whenever `agents` answers otherwise; returns an unsubscribe function. */
  onAgents(listener: (changed: ProviderAgentsChanged) => void): () => void;
  stop(): void;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Whether the task `next` reports closed was closed already when the app first heard of it. `known`: the
 *  session's report before; a task new to the session may be known from `others`, the reports of its
 *  provider's other sessions, as when a member goes on under a new session id. */
function wasClosedBefore(known: KeptReport | undefined, next: ProviderSession, others: () => Iterable<KeptReport>): boolean {
  if (!next.task?.closed) return false;
  if (known?.task?.id === next.task.id) return known.task.closed && known.closedBefore === true;
  for (const { task, closedBefore } of others()) if (task?.id === next.task.id && closedBefore !== true) return false;
  return true;
}

/** A session some other provider reported. */
class OthersSession extends Error {}

export function startReports({ store, noRecords, roster, starts, running, log }: ReportsOptions): Reports {
  const epoch = randomUUID();
  let revision = 0;
  let agents: ReportedAgent[] = [];
  let held = "[]";
  const sessionListeners = new Set<(id: string) => void>();
  const agentListeners = new Set<(changed: ProviderAgentsChanged) => void>();

  const kept = (): NonNullable<ReportsOptions["store"]> => {
    if (store === null) throw new HostError("not-ready", noRecords);
    return store;
  };
  const checkCaller = (app: string): void => {
    if (!APP_ID_RE.test(app)) throw new HostError("invalid-params", `${JSON.stringify(app)} is not an app id`);
  };
  const agentOf = (app: string): string | null => store?.providers.get(app)?.value?.agent.id ?? null;
  const inRoster = (): Set<string> => new Set(roster.answer().agents.map((agent) => agent.id));

  const build = (): void => {
    const taken = inRoster();
    const next = (store?.providers.ids() ?? []).sort().flatMap((app): ReportedAgent[] => {
      const agent = store?.providers.get(app)?.value?.agent;
      return agent === undefined ? [] : [{ app, agent: { ...agent }, present: starts.present(app), idTaken: taken.has(agent.id) }];
    });
    const json = JSON.stringify(next);
    if (json === held) return;
    for (const { app, agent, idTaken } of next) {
      if (idTaken && !agents.some((before) => before.app === app && before.agent.id === agent.id && before.idTaken)) {
        log(`providers: the agent id ${JSON.stringify(agent.id)}, reported by ${app}, is an agent of the roster too`);
      }
    }
    held = json;
    agents = next;
    revision += 1;
    for (const listener of agentListeners) listener({ epoch, revision });
  };

  const sessionChanged = (id: string): void => {
    for (const listener of sessionListeners) listener(id);
  };

  /** How many reports of each session are being kept now, by its id. */
  const keeping = new Map<string, number>();

  /** Keep one session's report; the message it is refused with, or `null` once it is kept. */
  const keep = async (app: string, { live: _live, ...session }: ProviderSession): Promise<string | null> => {
    const { reports } = kept();
    if (!isRecordId(session.id)) return '"id" must be letters, digits, ".", "_" or "-", starting with a letter or digit: it names a file';
    const others = (): KeptReport[] =>
      reports.ids().flatMap((id) => {
        const other = id === session.id ? null : reports.get(id)?.value;
        return other?.app === app ? [other] : [];
      });
    const whole = (known?: KeptReport): KeptReport => ({
      app,
      ...session,
      ...(wasClosedBefore(known, session, others) ? { closedBefore: true } : {}),
      ...(session.own === undefined ? {} : { own: { ...session.own, usage: mergeUsageQuarters(known?.own?.usage ?? [], session.own.usage) } }),
    });
    const before = keeping.get(session.id) ?? 0;
    keeping.set(session.id, before + 1);
    try {
      const held = reports.get(session.id);
      // While another report of it is on its way to the file, what is held is not what will be there.
      if (before === 0 && held?.value?.app === app && isDeepStrictEqual(held.value, whole(held.value))) return null;
      if (held === undefined) await reports.create(whole());
      // The file that is there now may be another provider's, written a moment ago.
      await reports.update(session.id, (known) => {
        if (known.app !== app) throw new OthersSession('"id" is a session another app reported');
        return whole(known);
      });
      return null;
    } catch (err) {
      if (err instanceof OthersSession) running.refused(app, session.id);
      else log(`providers: could not keep ${app}'s report of session ${session.id}: ${message(err)}`);
      return message(err);
    } finally {
      const left = (keeping.get(session.id) ?? 1) - 1;
      if (left === 0) keeping.delete(session.id);
      else keeping.set(session.id, left);
    }
  };

  /** Agent reports run one after another: two providers cannot both find an id free. */
  let agentReport: Promise<unknown> = Promise.resolve();

  const unsubscribe = [
    store?.reports.onChange(sessionChanged),
    store?.providers.onChange((app) => {
      build();
      running.agentChanged(app);
      for (const id of store.reports.ids()) if (store.reports.get(id)?.value?.app === app) sessionChanged(id);
    }),
    roster.onChange(build),
    starts.onChange(build),
  ];
  build();

  return {
    reportAgent(app, params) {
      const run = agentReport.then(async () => {
        const { providers } = kept();
        checkCaller(app);
        const checked = checkReportAgentParams(params);
        if (!checked.ok) throw new HostError("invalid-params", checked.message);
        const agent = checked.value;
        await roster.refresh();
        const { folder } = agent;
        const claims = folder !== undefined && folder !== providers.get(app)?.value?.agent.folder;
        if (claims) {
          const same = providers.ids().some((other) => other !== app && providers.get(other)?.value?.agent.folder?.toLowerCase() === folder.toLowerCase());
          const problem = same ? `Agents/${folder} is another app's` : await roster.claimProblem(folder);
          if (problem !== null) throw new HostError("invalid-params", `"folder" cannot be taken: ${problem}`);
        }
        // The folder the agent claims now may stand in the roster under its own name until it is.
        if (inRoster().has(agent.id) && !(claims && agent.id === folder)) throw new HostError("invalid-params", `"id" ${JSON.stringify(agent.id)} is an agent of the roster`);
        if (providers.ids().some((other) => other !== app && agentOf(other) === agent.id)) throw new HostError("invalid-params", `"id" ${JSON.stringify(agent.id)} is another app's agent`);
        try {
          const held = providers.get(app);
          if (held === undefined) await providers.create({ id: app, agent });
          if (!isDeepStrictEqual(held?.value?.agent, agent)) await providers.update(app, () => ({ id: app, agent }));
        } catch (err) {
          throw new HostError("io-error", message(err));
        }
        // By the answer the roster is without the folder.
        await roster.refresh();
        await starts.reported(app);
      });
      agentReport = run.catch(() => undefined);
      return run;
    },

    async reportSessions(app, params) {
      kept();
      checkCaller(app);
      const checked = checkReportSessionsParams(params);
      if (!checked.ok) throw new HostError("invalid-params", checked.message);
      const { sessions, refused } = checked.value;
      // Before the first wait: the answer to this call must not come before its sessions' live state.
      running.reported(
        app,
        sessions.filter(({ id }) => isRecordId(id) && (store?.reports.get(id)?.value?.app ?? app) === app),
      );
      // The good ones keep the call's order: their places are those no refused one has.
      const bad = new Set(refused.map((r) => r.index));
      const places = Array.from({ length: sessions.length + refused.length }, (_, i) => i).filter((i) => !bad.has(i));
      const out = [...refused];
      for (let from = 0; from < sessions.length; from += KEEP_BATCH) {
        await Promise.all(
          sessions.slice(from, from + KEEP_BATCH).map(async (session, i) => {
            const problem = await keep(app, session);
            if (problem !== null) out.push({ index: places[from + i] ?? 0, id: session.id, message: problem });
          }),
        );
      }
      return out.sort((a, b) => a.index - b.index);
    },

    agents: () => ({ epoch, revision, agents }),

    agentIds: () => agents.map(({ agent }) => agent.id),

    appOfAgent: (id) => agents.find((one) => one.agent.id === id && one.agent.folder !== undefined && !one.idTaken)?.app ?? null,

    ofSession: (id) => store?.reports.get(id)?.value ?? null,

    sessionIds: () => store?.reports.ids() ?? [],

    describe: ({ app, member, role, task, place, startedBy, page }) => ({
      app,
      agent: agentOf(app),
      member,
      role: { ...role },
      task: task === undefined ? null : { ...task },
      group: "group" in place ? place.group : null,
      startedBy: startedBy ?? null,
      page: page ?? null,
    }),

    onSession(listener) {
      sessionListeners.add(listener);
      return () => sessionListeners.delete(listener);
    },

    onAgents(listener) {
      agentListeners.add(listener);
      return () => agentListeners.delete(listener);
    },

    stop() {
      for (const off of unsubscribe) off?.();
      sessionListeners.clear();
      agentListeners.clear();
    },
  };
}
