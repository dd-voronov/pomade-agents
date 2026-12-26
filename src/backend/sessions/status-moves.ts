// Which sessions are over, told to the session data, which moves their status (`status-rules.ts`;
// ARCHITECTURE §2.4). What Pomade and Runner say, and what each of it means:
//
// - `agentTab.exited` with `tab-closed` or `exit`: the session is over. With `crash` or `quit` it is not: a
//   crash waits for the user, and a Pomade that quits brings its tabs back.
// - A tab that leaves the list with no agent running in it (a tab of an earlier run not brought back, one
//   whose agent died): the user closed it, and no agent's end is told. A crash that left it is over with it.
// - A tab that leaves the list with an agent in it says nothing by itself: a crash whose shell lives on does that
//   too, and `agentTab.exited`, told before or after, says which. When none is told within `EXIT_WAIT_MS`, there was
//   no agent to end: the user closed the tab while its shell was still starting one.
// - `agentTab.changed` with the session cause `clear`: the session the tab left is over. Any other cause
//   leaves the session before it alone.
// - Runner's run finished: by its result.
//
// A session another tab, a run or its provider still holds is not over. One not known with a record yet is
// waited for up to `END_WAIT_MS`.
//
// Once a minute, while every open tab is known: an Active session outside Pomade, quiet for `QUIET_MS`, and one
// only a script ran, silent for `ENDED_MS`, which no event tells the end of.

import type { AgentTabChange, AgentTabExitedPayload, AgentTabInfo, AgentTabSessionChange } from "pomade-kit/protocol";

import type { Session } from "../../shared/sessions.ts";
import type { Crashes } from "./crashes.ts";
import type { LiveState } from "./live-state.ts";
import type { SessionData } from "./session-data.ts";
import type { SessionEvents } from "./session-events.ts";
import { lastChange, type StatusCause } from "./status-rules.ts";

export const END_WAIT_MS = 5000;
/** How long after a tab left the list the end of its agent may still be told. */
export const EXIT_WAIT_MS = 5000;
/** How long an Active session outside Pomade stays quiet before it is Finished. */
export const QUIET_MS = 3 * 24 * 60 * 60 * 1000;
/** How long a script's session is silent once it is over: longer than the longest command its agent waits for. */
export const ENDED_MS = 15 * 60 * 1000;
export const SWEEP_MS = 60 * 1000;

const EXITS: Partial<Record<AgentTabExitedPayload["reason"], StatusCause>> = { "tab-closed": "tab-closed", exit: "exit" };
const RESULTS: ReadonlyMap<string, StatusCause> = new Map([
  ["done", "run-ended"],
  ["failed", "run-failed"],
  ["stopped-by-you", "run-stopped"],
]);

export interface StatusMovesOptions {
  sessions: Pick<SessionData, "get" | "list" | "onChange" | "happened" | "reread" | "tabsKnown" | "sorted">;
  live: Pick<LiveState, "entries">;
  /** Whether a tab's end is the end of the run that runs its session. */
  events: Pick<SessionEvents, "endedByRun">;
  /** What a closed dead tab ends: its session no longer needs the user. */
  crashes: Pick<Crashes, "dismiss">;
  now: () => Date;
  log: (line: string) => void;
}

export interface StatusMoves {
  /** Every agent tab, as Pomade lists them now; `whole`: with every tab of its last run restored. */
  listTabs(tabs: readonly AgentTabInfo[], whole: boolean): void;
  tabChanged(tab: AgentTabInfo, changes: readonly AgentTabChange[], session: AgentTabSessionChange | undefined): void;
  tabExited(exited: AgentTabExitedPayload): void;
  /** The Runner run of session `sessionId` finished with Runner's `result`. */
  runEnded(sessionId: string, result: string): void;
  /** The connection to Pomade ended: no tab is known. */
  drop(): void;
  stop(): void;
}

/** What an Active session that nothing runs and no tab holds has come to by itself; `null`: nothing yet. */
export function overBySilence(session: Session, now: number): "quiet" | "ended" | null {
  const { record, summary } = session;
  if (record === null || record.status !== "active" || session.live !== "closed" || session.tab !== null || summary.lastActiveAt === null) return null;
  const last = Date.parse(summary.lastActiveAt);
  const change = lastChange(record);
  const changed = change === null ? -Infinity : Date.parse(change.at);
  // The user made it Active after its end: that stands until something happens in it.
  const takenBack = change !== null && change.why === undefined && changed > last;
  if (summary.unattended && session.startedByApp === null && !takenBack && now - last >= ENDED_MS) return "ended";
  return record.outsidePomade === true && now - Math.max(last, changed) >= QUIET_MS ? "quiet" : null;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function startStatusMoves({ sessions, live, events, crashes, now, log }: StatusMovesOptions): StatusMoves {
  const tabs = new Map<string, AgentTabInfo>();
  /** Ends of sessions with no record yet. */
  const waiting = new Map<string, { cause: StatusCause; until: number }>();
  /** Tabs whose agent's end was told, until an agent runs in them again. */
  const ended = new Set<string>();
  /** Tabs that left the list with an agent in them, its end not told yet. */
  const untold = new Map<string, NodeJS.Timeout>();
  let whole = false;
  /** The first sweep since the tabs are known was made. */
  let swept = false;

  const tell = (id: string, cause: StatusCause, still?: (session: Session) => boolean): void => {
    // The last turn and how many messages the user sent decide what an end means: all of them are read first.
    const ready = still === undefined ? sessions.reread(id) : Promise.resolve();
    ready.then(() => sessions.happened(id, cause, still)).catch((err: unknown) => log(`sessions: could not follow the end of ${id} (${cause}): ${message(err)}`));
  };

  const over = (id: string, cause: StatusCause): void => {
    if ((sessions.get(id)?.record ?? null) !== null) tell(id, cause);
    else waiting.set(id, { cause, until: now().getTime() + END_WAIT_MS });
  };

  /** The session is held somewhere else than in the tab `tabId`. */
  const heldElsewhere = (id: string, tabId: string): boolean =>
    [...tabs.values()].some((tab) => tab.tabId !== tabId && tab.sessionId === id) || live.entries().some((entry) => entry.sessionId === id && entry.source !== "tab");

  const leftTab = (id: string, tabId: string, cause: StatusCause): void => {
    if (!events.endedByRun(id) && !heldElsewhere(id, tabId)) over(id, cause);
  };

  const expectEnd = (tabId: string, sessionId: string): void => {
    untold.set(
      tabId,
      setTimeout(() => {
        untold.delete(tabId);
        leftTab(sessionId, tabId, "tab-closed");
      }, EXIT_WAIT_MS),
    );
  };
  const endTold = (tabId: string): void => {
    clearTimeout(untold.get(tabId));
    untold.delete(tabId);
  };
  const forgetEnds = (): void => {
    for (const tabId of [...untold.keys()]) endTold(tabId);
    ended.clear();
  };

  const sweep = (): void => {
    if (!whole || !sessions.sorted()) return;
    swept = true;
    const at = now().getTime();
    for (const session of sessions.list()) {
      const cause = overBySilence(session, at);
      if (cause !== null) tell(session.id, cause, (current) => overBySilence(current, at) === cause);
    }
  };
  const timer = setInterval(sweep, SWEEP_MS);

  const unsubscribe = sessions.onChange(() => {
    for (const [id, { cause, until }] of [...waiting]) {
      if (now().getTime() > until) waiting.delete(id);
      else if ((sessions.get(id)?.record ?? null) !== null) {
        waiting.delete(id);
        tell(id, cause);
      }
    }
    if (!swept) sweep();
  });

  return {
    listTabs(listed, all) {
      tabs.clear();
      for (const tab of listed) tabs.set(tab.tabId, tab);
      if (!all) return;
      whole = true;
      sessions.tabsKnown(listed);
      if (!swept) sweep();
    },

    tabChanged(tab, changes, session) {
      const before = tabs.get(tab.tabId);
      if (changes.includes("closed")) {
        tabs.delete(tab.tabId);
        if (before?.state === "exited" && before.sessionId !== null) {
          leftTab(before.sessionId, tab.tabId, "tab-closed");
          if (!heldElsewhere(before.sessionId, tab.tabId)) void crashes.dismiss(before.sessionId);
        } else if (before !== undefined && before.sessionId !== null && !ended.has(tab.tabId)) expectEnd(tab.tabId, before.sessionId);
        ended.delete(tab.tabId);
        return;
      }
      if (before?.state === "exited" && tab.state !== "exited") ended.delete(tab.tabId);
      tabs.set(tab.tabId, tab);
      if (session?.cause === "clear" && session.previousSessionId !== null) leftTab(session.previousSessionId, tab.tabId, "clear");
    },

    tabExited({ tabId, sessionId, reason }) {
      if (tabs.has(tabId)) ended.add(tabId);
      endTold(tabId);
      const cause = EXITS[reason];
      if (sessionId !== null && cause !== undefined) leftTab(sessionId, tabId, cause);
    },

    runEnded(sessionId, result) {
      const cause = RESULTS.get(result);
      if (cause === undefined) log(`runner: a run of session ${sessionId} finished with a result the app does not know (${result}); its status stays`);
      else over(sessionId, cause);
    },

    drop() {
      forgetEnds();
      tabs.clear();
      whole = false;
      swept = false;
      sessions.tabsKnown(null);
    },

    stop() {
      clearInterval(timer);
      forgetEnds();
      unsubscribe();
      waiting.clear();
    },
  };
}
