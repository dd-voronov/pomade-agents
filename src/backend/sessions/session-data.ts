// The sessions the app answers for (ARCHITECTURE §2.4, §2.6, §4): each session the stores know joined
// with its record, the project(s) it shows in, its live state and its agent tab, kept current as the transcripts,
// the records on disk, Pomade's projects and tabs and what runs now change.
//
// - **First sight.** A session without a record gets one (`rules.ts`). The first run waits for the
//   first walk of the stores, records every session found then as Finished, and only then writes
//   `settings.yaml` with `adoptedAt` — a first run cut short starts over and keeps the records it
//   wrote.
// - **The sorting into Finished**, once per data folder, when Pomade told every open tab: a session an
//   agent tab holds that the first run found becomes Active, and an Active one of a record that never kept a
//   change of its status becomes Finished when no tab holds it and nothing runs it. One that a tab
//   with no session known may hold stays as it is. Then `settings.yaml` gets `finishedSince`: a
//   sorting cut short goes on with the ones left.
// - **Kinds** (`kinds.ts`): found from the session as it is now; the record's `kind`, set by the user, wins.
// - **Moves the app makes** (`status-rules.ts`): `happened` applies what `status-moves.ts` tells of; a new
//   turn is seen here — the transcript's latest turn started after the last change of the status, or, in
//   a record that kept none, after the one the transcript had when this backend first saw the session
//   with this status. So a turn only found again after a restart is none.
// - **Done**: whatever made a session Done, `onDone` tells it.
// - **Records follow.** The fields the app keeps current in a record (transcript, start folder,
//   first binding, the Runner job that started it, project and its root) are written when they
//   change; a record that cannot be read is left alone and its session shows without one. A
//   Runner mark for a session not known yet, or without its record yet, is held until the record
//   is there and holds it.
// - **Changes in.** Status, note, name and Move to project go to the record file and nowhere else;
//   every status change goes through `changeWithStatus`, which tells its listeners each session
//   whose status it changed, and every name change through `rename` — a fork's first name through
//   `recordFork`, the name an unnamed session takes from its tab through `nameUnnamed` — which
//   tells its listeners the name.
// - **Provider reports** (`reports.ts`) place their sessions and are told in `Session.reported`; a
//   task reported closed or open again moves its session's status once (`followTask`), as every
//   status change goes, except that a task closed before the app first heard of it tells no listener.
//   One about a session with no transcript yet waits for it.
// - **Watching** (`WatchRule`): with only the workspace's sessions watched, one started elsewhere is no session to the rest of
//   the app, unless an agent tab holds it or something runs it now. Its record is neither made nor changed meanwhile, but
//   for the end of what held it, and it is back as it was when it is watched again.
// - **Changes out.** Each session carries a revision; the API answers the changes since a
//   caller's revision, and a change notice goes out at most every `NOTIFY_MS`.
//
// A session whose transcripts are gone leaves the answer; its record stays on disk, and joins
// again if a transcript of it comes back.

import { randomUUID } from "node:crypto";
import { sep } from "node:path";

import { WORKSPACE_PROJECT_ID, type AgentTabInfo, type SessionStatus } from "pomade-kit/protocol";
import { HostError } from "pomade-kit/sdk";

import type { SessionKind } from "../../shared/session-kinds.ts";
import type { WatchChoice } from "../../shared/session-settings.ts";
import type {
  Session,
  SessionRecord,
  SessionSummary,
  SessionsAnswer,
  SessionsChanged,
  SessionsSince,
} from "../../shared/sessions.ts";
import { isWorkSession } from "../../shared/work-sessions.ts";
import { RecordError, type RecordStore } from "../records/record-store.ts";
import type { SummariesAnswer } from "../stores/session-store.ts";
import type { RealPath } from "../core/real-paths.ts";
import { attribute, folderInProject, type ProjectPlace } from "./attribution.ts";
import type { BoundTabs } from "./bound-tabs.ts";
import type { Crashes } from "./crashes.ts";
import { hiddenReason } from "./hidden.ts";
import { findKind, isTestPlace } from "./kinds.ts";
import type { LiveState } from "./live-state.ts";
import type { Reports } from "./reports.ts";
import { followTask, isRecordId, latestSummary, newRecord, refreshRecord, sameRecord, type RecordContext } from "./rules.ts";
import { afterCause, isTold, lastChange, moveOf, withStatus, type StatusCause } from "./status-rules.ts";

const NOTIFY_MS = 150;
/** Records written at once while the first run adopts the sessions. */
const ADOPT_BATCH = 16;

/** Where the summaries come from: the session store. */
export interface SummarySource {
  answer(since?: SessionsSince): SummariesAnswer;
  onChange(listener: (changed: SessionsChanged) => void): () => void;
  /** Read a transcript once more now; resolves once what it holds is in the answer. */
  reread(transcript: string): Promise<void>;
}

/** Which sessions the user wants watched. */
export interface WatchRule {
  watch(): WatchChoice;
  onChange(listener: () => void): () => void;
}

export interface SessionDataOptions {
  summaries: SummarySource;
  /** The record files; `null` when they cannot be kept, `noRecords` says why. */
  records: RecordStore | null;
  noRecords: string;
  /** What runs now: each session's live state. */
  live: Pick<LiveState, "ofSession" | "onChange" | "entries">;
  /** The sessions whose agent crashed. */
  crashes: Pick<Crashes, "ofSession" | "dismiss" | "onChange">;
  /** The agent tab each session is bound to. */
  tabs: Pick<BoundTabs, "ofSession" | "onChange" | "all">;
  /** What agent providers reported of their sessions. */
  reports: Pick<Reports, "ofSession" | "appOfAgent" | "describe" | "onSession" | "onAgents">;
  /** Which agents there are to resume a session with. Absent: every one. */
  agents?: { isThere(id: string): boolean; onChange(listener: () => void): () => void };
  /** Absent: every session is watched. */
  watching?: WatchRule;
  /** Folders with symlinks resolved: start folders are compared with project folders that way. */
  realPath: RealPath;
  /** The open workspace's root, as Pomade names it and with symlinks resolved; empty without one. */
  workspaces: readonly string[];
  now: () => Date;
  log: (line: string) => void;
}

/** A session's status changed. */
export interface StatusChange {
  id: string;
  from: SessionStatus;
  to: SessionStatus;
  /** When it was written, ISO 8601. */
  at: string;
}

export interface SessionData {
  /** Sessions since `since`, or all of them. */
  answer(since?: SessionsSince): SessionsAnswer;
  /** Every session as it is now. */
  list(): Session[];
  /** One session as it is now; `undefined` when no transcript of it is known. */
  get(id: string): Session | undefined;
  /** `get`, whether the user wants the session watched or not: what ends in Pomade is followed to its end, and the end itself
   *  may take the session out of those watched. */
  known(id: string): Session | undefined;
  /** `list`, those not watched too. */
  allKnown(): Session[];
  /** The session's kind, of one not watched, and of one the stores know but no notice told of yet, too; `null`: no transcript of it is known. */
  kindOf(id: string): SessionKind | null;
  /** How many sessions that hold a message each choice of what to watch lists. */
  counts(): Record<WatchChoice, number>;
  /** How many transcripts of the session are known: with several, files of it are in more than one place. */
  transcriptCount(id: string): number;
  /** Whether something of Pomade's holds the session, or may: a tab in any state, or whatever `live` has, one with no session
   *  known in the same place too; `null`: Pomade's tabs are not known. */
  mayBeHeld(id: string): boolean | null;
  /** Pomade's projects, in sidebar order; `null` while not known. */
  projects(): readonly ProjectPlace[] | null;
  /** Called (coalesced) after sessions changed; returns an unsubscribe function. */
  onChange(listener: (changed: SessionsChanged) => void): () => void;
  /** Pomade's projects, in sidebar order. */
  setProjects(projects: ProjectPlace[]): void;
  /** A Pomade tab in project `projectId` is bound to session `sessionId`. */
  bind(sessionId: string, projectId: string): void;
  /** A Runner agent run of job `job` (its name) started session `sessionId`: its record gets `startedByRunner: { job }`. */
  markStartedByRunner(sessionId: string, job: string): void;
  /** Set the status of sessions, as the user does. `note`: a string sets it, `null` removes it, omitted keeps it. */
  changeStatus(ids: readonly string[], status: SessionStatus, note?: string | null): Promise<Session[]>;
  /** Set the kind of sessions; `null`: the app decides again. Moves no status, for what happened before either. */
  setKind(ids: readonly string[], kind: SessionKind | null): Promise<Session[]>;
  /** Something happened to a session with a usable record: its status moves as `status-rules.ts` says, when
   *  `still` holds of the session. A new turn the app did not follow yet counts first. */
  happened(id: string, cause: StatusCause, still?: (session: Session) => boolean): Promise<void>;
  /** Read the session's transcripts once more; resolves once the session holds what they say. */
  reread(id: string): Promise<void>;
  /** Every open tab is known, with those of Pomade's last run; `null`: not known (any more). */
  tabsKnown(tabs: readonly AgentTabInfo[] | null): void;
  /** The sessions that were there before the status Finished are sorted into it. */
  sorted(): boolean;
  /** Called after a session's status changed, by `changeStatus`, with its provider's task unless that one
   *  was closed before the app first heard of it, or by a move other apps are told of (`isTold`); returns
   *  an unsubscribe function. */
  onStatusChange(listener: (change: StatusChange) => void): () => void;
  /** Called with a session once it became Done, whatever moved it there: the user, its run's end, its
   *  provider's task, a hand edit of its record; for one that is not watched too. Not for one that was
   *  Done when the backend first saw it. Returns an unsubscribe function. */
  onDone(listener: (session: Session) => void): () => void;
  /** Name a session; `null`: unnamed. */
  rename(id: string, name: string | null): Promise<Session>;
  /** Name a session that has no name; one with a name keeps it. */
  nameUnnamed(id: string, name: string): Promise<Session>;
  /** Session `id` is a fork of `parent`: its record gets `forkedFrom` and, when it has no name, `name` (`null`: none). */
  recordFork(id: string, parent: string, name: string | null): Promise<Session>;
  /** Called after `rename`, `nameUnnamed` or `recordFork` with the session's name (`null`: unnamed); returns an unsubscribe function. */
  onNameChange(listener: (id: string, name: string | null) => void): () => void;
  /** Move a session to a project, to the Workspace (`"__workspace__"`), or back to its automatic project (`null`). */
  moveToProject(id: string, project: string | null): Promise<Session>;
  stop(): void;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

interface Entry {
  session: Session;
  /** The session as JSON: an unchanged session keeps its revision. */
  json: string;
  revision: number;
  watched: boolean;
}

export function startSessionData(options: SessionDataOptions): SessionData {
  const { summaries: source, records, noRecords, live, crashes, tabs, reports, agents, watching, realPath, workspaces, now, log } = options;
  const epoch = randomUUID();
  let revision = 0;
  let stopped = false;

  const byTranscript = new Map<string, SessionSummary>();
  const transcriptsOf = new Map<string, Set<string>>();
  let sourceSince: SessionsSince | undefined;
  let indexing = true;
  let projects: ProjectPlace[] | null = null;
  /** The project of the first tab seen bound to each session. */
  const boundIn = new Map<string, string>();
  /** Runner marks not in the session's record yet: session id → job name. */
  const runnerJobs = new Map<string, string>();
  let adopting = false;
  let sorting = false;
  /** Every open tab once they are known. */
  let openTabs: readonly AgentTabInfo[] | null = null;
  /** Sessions that had no record when this backend first saw them. */
  const firstSeen = new Set<string>();
  /** Each session's status as last seen, and its latest turn when it was first seen with it, read from the same
   *  place: the app's copy may lack turns the original has, and one that comes back with them has no new turn. */
  const seen = new Map<string, { status: SessionStatus; turnAt: string | null; fromCopy: boolean }>();
  /** Start folders with symlinks resolved; one not resolved yet is absent. */
  const realCwds = new Map<string, string>();
  const resolving = new Map<string, Promise<void>>();

  const entries = new Map<string, Entry>();
  const removed = new Map<string, number>();
  const dirty = new Set<string>();
  let flushTimer: NodeJS.Timeout | null = null;
  const listeners = new Set<(changed: SessionsChanged) => void>();
  const statusListeners = new Set<(change: StatusChange) => void>();
  const doneListeners = new Set<(session: Session) => void>();
  const nameListeners = new Set<(id: string, name: string | null) => void>();
  let notifyTimer: NodeJS.Timeout | null = null;

  // ── Changes out ──────────────────────────────────────────────────────────

  const changed = (): void => {
    revision += 1;
    notifyTimer ??= setTimeout(() => {
      notifyTimer = null;
      const payload = { epoch, revision };
      for (const listener of listeners) listener(payload);
    }, NOTIFY_MS);
  };

  const recordsOff = (): string | null => {
    if (records === null) return noRecords;
    const settings = records.settings();
    return settings.ok ? null : `The app's settings.yaml cannot be used (${settings.problem}), so new sessions get no record until it is fixed or deleted.`;
  };

  /** The first run's time; `null` before it or while the settings cannot be read. */
  const adoptedAt = (): string | null => {
    const settings = records?.settings();
    return settings?.ok ? settings.value.adoptedAt : null;
  };

  // ── Joining ──────────────────────────────────────────────────────────────

  const latest = (id: string): SessionSummary | null =>
    latestSummary([...(transcriptsOf.get(id) ?? [])].flatMap((path) => byTranscript.get(path) ?? []));

  /** Resolve a start folder once; the sessions started in it are joined again when it differs from what was assumed. */
  const resolveCwd = (cwd: string): Promise<void> => {
    let pending = resolving.get(cwd);
    if (pending === undefined) {
      pending = realPath(cwd).then((real) => {
        realCwds.set(cwd, real);
        for (const summary of byTranscript.values()) if (summary.cwd === cwd) mark(summary.id);
      });
      resolving.set(cwd, pending);
    }
    return pending;
  };

  /** The summary's start folder with symlinks resolved; `undefined` while it is being resolved. */
  const realCwdOf = (summary: SessionSummary): string | null | undefined => {
    if (summary.cwd === null) return null;
    const real = realCwds.get(summary.cwd);
    if (real === undefined) void resolveCwd(summary.cwd);
    return real;
  };

  /** The app of the provider whose session it is. */
  const appOf = ({ id, agent }: SessionSummary): string | null => reports.ofSession(id)?.app ?? reports.appOfAgent(agent);
  // Until its start folder is resolved a session is placed by the folder as recorded — right unless a
  // symlink leads into it — and its record is not written.
  const contextOf = (summary: SessionSummary): RecordContext => ({ summary, startedByApp: appOf(summary) !== null, realCwd: realCwdOf(summary) ?? summary.cwd, boundIn: boundIn.get(summary.id) ?? null, reported: reports.ofSession(summary.id)?.place ?? null, projects, runnerJob: runnerJobs.get(summary.id) ?? null });

  /** Sessions with a write of the app's own in flight; `true`: asked again meanwhile. */
  const writing = new Map<string, boolean>();
  /** One write of the app's own per session at a time; one asked for meanwhile is reconsidered once it is done. */
  const writeOnce = (id: string, task: () => Promise<unknown>): void => {
    if (writing.has(id)) {
      writing.set(id, true);
      return;
    }
    writing.set(id, false);
    void task().finally(() => {
      const again = writing.get(id) === true;
      writing.delete(id);
      if (again) mark(id);
    });
  };

  /** Write the fields the app keeps current, starting from the record on disk. */
  const refresh = (id: string): void => {
    if (records === null) return;
    writeOnce(id, () =>
      records
        .update(id, (record) => {
          const summary = latest(id);
          return summary === null ? record : refreshRecord(record, contextOf(summary));
        })
        .catch((err: unknown) => {
          if (!(err instanceof RecordError)) log(`sessions: could not update the record of ${id}: ${message(err)}`);
        }),
    );
  };

  const create = (record: SessionRecord): Promise<void> =>
    records === null
      ? Promise.resolve()
      : records.create(record).catch((err: unknown) => log(`sessions: could not write the record of ${record.id}: ${message(err)}`));

  const put = (id: string, session: Session, watched: boolean): void => {
    const json = JSON.stringify(session);
    const before = entries.get(id);
    if (before?.json === json && before.watched === watched) return;
    // A new one is told of although it is not watched: it may be the one a Runner run is waiting for.
    if (watched || before?.watched !== false) changed();
    entries.set(id, { session, json, revision, watched });
    if (watched) removed.delete(id);
    else if (before?.watched === true) removed.set(id, revision);
  };

  const inside = (folder: string): boolean => workspaces.some((root) => folder === root || folder.startsWith(root + sep));

  /** It started in the workspace folder or below it, symlinks resolved. */
  const startedInside = (summary: SessionSummary): boolean => summary.cwd !== null && (inside(summary.cwd) || inside(realCwdOf(summary) ?? summary.cwd));

  /** When its agent crashed, with nobody having seen to it; a provider's session is its app's to tell of. */
  const crashOf = (summary: SessionSummary): string | null => (appOf(summary) === null ? crashes.ofSession(summary.id) : null);

  /** Whether the choice `workspace` lists it: a session Pomade holds now, or whose crash waits for the user, is listed wherever it started. */
  const inWorkspaceChoice = (summary: SessionSummary): boolean =>
    startedInside(summary) || tabs.ofSession(summary.id) !== null || live.ofSession(summary.id).live !== "closed" || crashOf(summary) !== null;

  const watchedNow = (summary: SessionSummary): boolean => (watching?.watch() ?? "all") === "all" || inWorkspaceChoice(summary);

  /** Its agent started a turn the record's status does not know of. */
  const hasNewTurn = (record: SessionRecord): boolean => {
    const turnAt = latest(record.id)?.turnAt ?? null;
    if (turnAt === null) return false;
    const change = lastChange(record);
    const known = seen.get(record.id);
    if (change === null && known?.status !== record.status) return false;
    const since = change?.at ?? known?.turnAt ?? null;
    return since === null || Date.parse(turnAt) > Date.parse(since);
  };

  const withNewTurn = (record: SessionRecord, kind: SessionKind, at: string): SessionRecord =>
    hasNewTurn(record) ? afterCause("new-turn", record, kind, at) : record;

  /** When a change of the status made now counts from: never before the turn the transcript has, whose time may
   *  come from another clock. */
  const changeTime = (id: string): string => {
    const at = now().toISOString();
    const turnAt = latest(id)?.turnAt ?? null;
    return turnAt !== null && Date.parse(turnAt) > Date.parse(at) ? turnAt : at;
  };

  /** Keep the session's status as seen; true when it just became Done. */
  const noteStatus = (id: string, record: SessionRecord, { turnAt, fromCopy }: SessionSummary): boolean => {
    const was = seen.get(id);
    // While the stores are first read, a later transcript of the session may still come.
    if (was === undefined || was.status !== record.status || was.fromCopy !== fromCopy || indexing) seen.set(id, { status: record.status, turnAt, fromCopy });
    return was !== undefined && was.status !== "done" && record.status === "done";
  };

  const reconcile = (id: string): void => {
    const summary = latest(id);
    if (summary === null) {
      const before = entries.get(id);
      entries.delete(id);
      if (before?.watched === true) {
        changed();
        removed.set(id, revision);
      }
      return;
    }
    const watched = watchedNow(summary);
    const held = records?.get(id);
    const record = held?.value ?? null;
    if (record !== null && record.startedByRunner?.job === runnerJobs.get(id)) runnerJobs.delete(id);
    let problem = held?.problem ?? null;
    const realCwd = realCwdOf(summary);
    const resolved = realCwd !== undefined;
    if (records !== null && held === undefined) {
      firstSeen.add(id);
      const firstRun = adoptedAt();
      if (!isRecordId(id)) problem = "its session id cannot name a file";
      else if (watched && firstRun !== null && !adopting && resolved) writeOnce(id, () => create(newRecord(contextOf(summary), firstRun, now().toISOString())));
    } else if (watched && record !== null && resolved && !sameRecord(refreshRecord(record, contextOf(summary)), record)) {
      refresh(id);
    }
    const report = reports.ofSession(id);
    if (watched && record !== null && followTask(record, report?.task, "") !== record) follow(id);
    const cwd = realCwd ?? summary.cwd;
    const state = live.ofSession(id);
    const startedByApp = appOf(summary);
    const kindFound = findKind({
      summary,
      testPlace: cwd !== null && isTestPlace(cwd, workspaces),
      startedByApp: startedByApp !== null,
      startedByRunner: record?.startedByRunner !== undefined || runnerJobs.has(id),
    });
    const kind = record?.kind ?? kindFound;
    const becameDone = record !== null && noteStatus(id, record, summary);
    if (watched && record !== null && withNewTurn(record, kind, "") !== record) followTurn(id);
    const attribution = attribute({ cwd, record, reported: report?.place ?? null, projects });
    put(id, {
      id,
      summary,
      record,
      recordProblem: problem,
      attribution,
      folderInProject: folderInProject(cwd, attribution.projects[0], projects),
      ...state,
      crashedAt: state.live === "closed" ? crashOf(summary) : null,
      tab: tabs.ofSession(id),
      hidden: hiddenReason(summary),
      work: isWorkSession({ summary, record }),
      startedByApp,
      // A provider's own agent is in no roster, and never was.
      agentGone: agents !== undefined && reports.appOfAgent(summary.agent) === null && !agents.isThere(summary.agent),
      reported: report === null ? null : reports.describe(report),
      kind,
      kindFound,
      kindByHand: record?.kind !== undefined,
      move: record === null ? null : moveOf(record),
    }, watched);
    const session = entries.get(id)?.session;
    if (becameDone && session !== undefined) for (const listener of doneListeners) listener(session);
  };

  const flush = (): void => {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
    const ids = [...dirty];
    dirty.clear();
    for (const id of ids) reconcile(id);
  };

  const mark = (id: string): void => {
    dirty.add(id);
    if (!stopped) flushTimer ??= setTimeout(flush, 0);
  };

  const markAll = (): void => {
    for (const id of transcriptsOf.keys()) mark(id);
    for (const id of entries.keys()) mark(id);
  };

  // ── Summaries in ─────────────────────────────────────────────────────────

  const forget = (path: string): void => {
    const summary = byTranscript.get(path);
    if (summary === undefined) return;
    byTranscript.delete(path);
    const paths = transcriptsOf.get(summary.id);
    paths?.delete(path);
    if (paths?.size === 0) transcriptsOf.delete(summary.id);
    mark(summary.id);
  };

  const pull = (): void => {
    const answer = source.answer(sourceSince);
    if (answer.full) for (const path of [...byTranscript.keys()]) forget(path);
    for (const path of answer.removed) forget(path);
    for (const summary of answer.summaries) {
      forget(summary.transcript);
      byTranscript.set(summary.transcript, summary);
      const paths = transcriptsOf.get(summary.id) ?? new Set<string>();
      paths.add(summary.transcript);
      transcriptsOf.set(summary.id, paths);
      mark(summary.id);
    }
    sourceSince = { epoch: answer.epoch, revision: answer.revision };
    if (indexing !== answer.indexing) {
      indexing = answer.indexing;
      changed();
    }
    if (!indexing) void adoptOnFirstRun().then(sortOnce);
  };

  // ── The first run ────────────────────────────────────────────────────────

  const adoptOnFirstRun = async (): Promise<void> => {
    if (records === null || adopting || indexing) return;
    const settings = records.settings();
    if (!settings.ok || settings.value.adoptedAt !== null) return;
    adopting = true;
    const at = now().toISOString();
    try {
      const found = [...transcriptsOf.keys()].flatMap((id) => {
        const summary = latest(id);
        return summary !== null && watchedNow(summary) && isRecordId(id) && records.get(id) === undefined ? [summary] : [];
      });
      await Promise.all(found.flatMap((summary) => (summary.cwd === null ? [] : [resolveCwd(summary.cwd)])));
      for (let i = 0; i < found.length; i += ADOPT_BATCH) {
        await Promise.all(found.slice(i, i + ADOPT_BATCH).map((summary) => create(newRecord(contextOf(summary), null, at))));
      }
      await records.adopt(at);
      log(`sessions: first run — ${found.length} existing sessions recorded as Finished`);
    } catch (err) {
      log(`sessions: the first run could not finish: ${message(err)}`);
    } finally {
      adopting = false;
      markAll();
    }
  };

  // ── The sorting into Finished ────────────────────────────────────────────

  /** A tab whose session is not known may hold this one: the same agent in the same folder, not silent
   *  since the tab's agent was launched. */
  const mayBeIn = (tab: AgentTabInfo, summary: SessionSummary): boolean => {
    if (tab.sessionId !== null || tab.agentId !== summary.agent) return false;
    const cwd = realCwdOf(summary) ?? summary.cwd;
    if (tab.cwd !== null && cwd !== null && tab.cwd !== cwd) return false;
    return tab.launchedAt === null || summary.lastActiveAt === null || Date.parse(summary.lastActiveAt) >= Date.parse(tab.launchedAt);
  };

  /** The record as the sorting leaves it: the same one when it stays. */
  const sortedRecord = (record: SessionRecord, at: string): SessionRecord => {
    const { id } = record;
    const summary = latest(id);
    if (summary === null) return record;
    if (tabs.ofSession(id) !== null) {
      if (record.status !== "finished" || lastChange(record)?.why !== "first-run") return record;
      const { moved: _, ...rest } = record;
      return { ...rest, status: "active" };
    }
    if (record.status !== "active" || lastChange(record) !== null || firstSeen.has(id) || live.ofSession(id).live !== "closed") return record;
    if ((openTabs ?? []).some((tab) => mayBeIn(tab, summary))) return record;
    return withStatus(record, "finished", at, "no-tab");
  };

  const isSorted = (): boolean => {
    const settings = records?.settings();
    return settings?.ok === true && settings.value.finishedSince !== null;
  };

  const sortOnce = async (): Promise<void> => {
    if (records === null || sorting || adopting || indexing || stopped || openTabs === null || adoptedAt() === null || isSorted()) return;
    const mayGoOn = (): boolean => openTabs !== null && !stopped;
    sorting = true;
    const at = now().toISOString();
    try {
      const ids = [...transcriptsOf.keys()];
      await Promise.all(ids.flatMap((id) => latest(id)?.cwd ?? []).map(resolveCwd));
      let count = 0;
      const left = ids.filter((id) => {
        const record = records.get(id)?.value ?? null;
        return record !== null && sortedRecord(record, at) !== record;
      });
      for (let i = 0; i < left.length; i += ADOPT_BATCH) {
        // Pomade went away: its tabs are not known any more, and the next listing goes on.
        if (!mayGoOn()) return;
        await Promise.all(
          left.slice(i, i + ADOPT_BATCH).map((id) =>
            records.update(id, (record) => (mayGoOn() ? sortedRecord(record, at) : record)).then(
              () => {
                count += 1;
                mark(id);
              },
              (err: unknown) => {
                if (!(err instanceof RecordError)) throw err;
              },
            ),
          ),
        );
      }
      if (!mayGoOn()) return;
      await records.markFinishedSince(at);
      log(`sessions: sorted into Finished once — ${count} sessions changed`);
      changed();
    } catch (err) {
      log(`sessions: could not sort the sessions into Finished: ${message(err)}`);
    } finally {
      sorting = false;
    }
  };

  // ── Changes in ───────────────────────────────────────────────────────────

  /** The session `id` with a usable record, else the error the caller gets. */
  const requireRecord = (id: string, unwatchedToo = false): void => {
    if (records === null) throw new HostError("not-ready", noRecords);
    const summary = latest(id);
    if (summary === null || !(watchedNow(summary) || unwatchedToo)) throw new HostError("not-found", `No session ${JSON.stringify(id)}`);
    const held = records.get(id);
    if (held === undefined) throw new HostError("not-ready", `Session ${JSON.stringify(id)} has no record yet`);
    if (held.problem !== null) throw new HostError("io-error", `The record of session ${JSON.stringify(id)} cannot be used: ${held.problem}. Fix or delete the file.`);
  };

  /** Apply a change to the record on disk, then answer the session as it is now. */
  const change = async (id: string, apply: (record: SessionRecord) => SessionRecord): Promise<Session> => {
    if (records === null) throw new HostError("not-ready", noRecords);
    try {
      await records.update(id, apply);
    } catch (err) {
      if (err instanceof RecordError) throw new HostError(err.kind === "missing" ? "not-found" : "io-error", err.message);
      throw new HostError("io-error", message(err));
    }
    reconcile(id);
    const entry = entries.get(id);
    if (entry === undefined) throw new HostError("not-found", `No session ${JSON.stringify(id)}`);
    return entry.session;
  };

  /** Apply a change that may move the status, and tell the status listeners when it did, unless `quiet`
   *  answers true once it is applied. */
  const changeWithStatus = async (id: string, apply: (record: SessionRecord) => SessionRecord, quiet = (): boolean => false): Promise<Session> => {
    let moved: { from: SessionStatus; to: SessionStatus } | null = null as { from: SessionStatus; to: SessionStatus } | null;
    const session = await change(id, (record) => {
      const next = apply(record);
      moved = record.status === next.status ? null : { from: record.status, to: next.status };
      return next;
    });
    if (moved !== null && !quiet()) {
      const at = now().toISOString();
      for (const listener of statusListeners) listener({ id, ...moved, at });
    }
    return session;
  };

  /** Follow what the session's report says of its task now. A task closed before the app first heard of
   *  it is no news: other apps would act on work that ended long ago. */
  const follow = (id: string): void =>
    writeOnce(id, () => {
      let closedBefore = false;
      return changeWithStatus(
        id,
        (record) => {
          const report = reports.ofSession(id);
          closedBefore = report?.closedBefore === true;
          return followTask(record, report?.task, changeTime(id));
        },
        () => closedBefore,
      ).catch((err: unknown) => log(`sessions: could not follow the task of ${id}: ${message(err)}`));
    });

  const kindOf = (id: string): SessionKind => entries.get(id)?.session.kind ?? "yours";

  const followTurn = (id: string): void =>
    writeOnce(id, () =>
      changeWithStatus(id, (record) => withNewTurn(record, kindOf(id), changeTime(id))).catch((err: unknown) =>
        log(`sessions: could not follow the new turn of ${id}: ${message(err)}`),
      ),
    );

  const withText = (record: SessionRecord, key: "name" | "note", text: string | null | undefined): SessionRecord => {
    if (text === undefined) return record;
    const next = { ...record };
    const trimmed = text?.trim() ?? "";
    if (trimmed === "") delete next[key];
    else next[key] = trimmed;
    return next;
  };

  /** Tell the name listeners what the session is named now. */
  const named = (session: Session): Session => {
    for (const listener of nameListeners) listener(session.id, session.record?.name ?? null);
    return session;
  };

  /** Re-attribute after a change that can move the session. */
  const refreshed = (record: SessionRecord): SessionRecord => {
    const summary = latest(record.id);
    return summary === null ? record : refreshRecord(record, contextOf(summary));
  };

  const unsubscribeSource = source.onChange(() => pull());
  const unsubscribeLive = live.onChange((ids) => {
    for (const id of ids) mark(id);
  });
  const unsubscribeTabs = tabs.onChange((ids) => {
    for (const id of ids) mark(id);
  });
  const unsubscribeWatching = watching?.onChange(markAll);
  const unsubscribeRoster = agents?.onChange(markAll);
  const unsubscribeCrashes = crashes.onChange(mark);
  const unsubscribeReports = reports.onSession(mark);
  // Whose folder a transcript is in goes by the providers' agents.
  const unsubscribeAgents = reports.onAgents(markAll);
  const unsubscribeRecords = records?.onChange((id) => {
    if (id !== null) {
      mark(id);
      return;
    }
    changed();
    markAll();
    void adoptOnFirstRun().then(sortOnce);
  });
  pull();

  return {
    answer(since) {
      flush();
      const after = since !== undefined && since.epoch === epoch && since.revision <= revision ? since.revision : null;
      const sessions: Session[] = [];
      for (const entry of entries.values()) if (entry.watched && (after === null || entry.revision > after)) sessions.push(entry.session);
      const gone = after === null ? [] : [...removed].filter(([, at]) => at > after).map(([id]) => id);
      return { epoch, revision, full: after === null, sessions, removed: gone, indexing, recordsOff: recordsOff() };
    },

    list() {
      flush();
      return [...entries.values()].flatMap((entry) => (entry.watched ? [entry.session] : []));
    },

    get(id) {
      flush();
      const entry = entries.get(id);
      return entry?.watched === true ? entry.session : undefined;
    },

    known(id) {
      flush();
      return entries.get(id)?.session;
    },

    allKnown() {
      flush();
      return [...entries.values()].map(({ session }) => session);
    },

    kindOf(id) {
      if (!transcriptsOf.has(id)) pull();
      flush();
      return entries.get(id)?.session.kind ?? null;
    },

    counts() {
      const shown = [...transcriptsOf.keys()].flatMap((id) => latest(id) ?? []).filter((summary) => hiddenReason(summary) === null);
      return { all: shown.length, workspace: shown.filter(inWorkspaceChoice).length };
    },

    transcriptCount: (id) => transcriptsOf.get(id)?.size ?? 0,

    mayBeHeld(id) {
      if (openTabs === null) return null;
      const summary = latest(id);
      if (summary === null) return true;
      const cwd = realCwdOf(summary) ?? summary.cwd;
      return (
        tabs.all().some((tab) => tab.sessionId === id || mayBeIn(tab, summary)) ||
        live.entries().some((entry) => entry.sessionId === id || (entry.sessionId === null && entry.agent === summary.agent && (entry.cwd === null || cwd === null || entry.cwd === cwd || entry.cwd === summary.cwd)))
      );
    },

    projects: () => projects,

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    setProjects(next) {
      projects = next;
      markAll();
    },

    bind(sessionId, projectId) {
      if (boundIn.has(sessionId)) return;
      boundIn.set(sessionId, projectId);
      mark(sessionId);
    },

    markStartedByRunner(sessionId, job) {
      if (records?.get(sessionId)?.value?.startedByRunner?.job === job) return;
      runnerJobs.set(sessionId, job);
      mark(sessionId);
    },

    async changeStatus(ids, status, note) {
      for (const id of ids) requireRecord(id);
      const out: Session[] = [];
      for (const id of ids) {
        const before = { status };
        const session = await changeWithStatus(id, (record) => {
          before.status = record.status;
          return withText(record.status === status ? record : withStatus(record, status, changeTime(id)), "note", note);
        });
        if (before.status !== status && crashes.ofSession(id) !== null) {
          // Whoever judges a crashed session has seen the crash.
          await crashes.dismiss(id);
          flush();
        }
        // The crash may be all it was listed for.
        const entry = entries.get(id);
        if (entry === undefined) out.push(session);
        else if (entry.watched) out.push(entry.session);
      }
      return out;
    },

    async setKind(ids, kind) {
      for (const id of ids) requireRecord(id);
      const out: Session[] = [];
      for (const id of ids) {
        out.push(
          await change(id, ({ kind: _, ...record }) => (kind === null ? record : { ...record, kind })),
        );
      }
      return out;
    },

    async happened(id, cause, still = () => true) {
      flush();
      // What held the session may be all it was watched for: its end still counts.
      requireRecord(id, true);
      await changeWithStatus(
        id,
        (record) => {
          flush();
          const session = entries.get(id)?.session;
          if (session === undefined || !still(session)) return record;
          const at = changeTime(id);
          return afterCause(cause, withNewTurn(record, session.kind, at), session.kind, at);
        },
        () => !isTold(cause),
      );
    },

    async reread(id) {
      await Promise.all([...(transcriptsOf.get(id) ?? [])].map((path) => source.reread(path)));
      pull();
      flush();
    },

    tabsKnown(listed) {
      openTabs = listed;
      void sortOnce();
    },

    sorted: isSorted,

    onDone(listener) {
      doneListeners.add(listener);
      return () => doneListeners.delete(listener);
    },

    onStatusChange(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },

    async rename(id, name) {
      requireRecord(id);
      return named(await change(id, (record) => withText(record, "name", name)));
    },

    async nameUnnamed(id, name) {
      requireRecord(id);
      return named(await change(id, (record) => withText(record, "name", record.name ?? name)));
    },

    async recordFork(id, parent, name) {
      requireRecord(id);
      return named(await change(id, (record) => withText({ ...record, forkedFrom: parent }, "name", record.name ?? name)));
    },

    onNameChange(listener) {
      nameListeners.add(listener);
      return () => nameListeners.delete(listener);
    },

    async moveToProject(id, project) {
      requireRecord(id);
      if (project !== null && project !== WORKSPACE_PROJECT_ID) {
        if (projects === null) throw new HostError("not-ready", "Pomade's projects are not known yet");
        if (!projects.some((p) => p.id === project)) throw new HostError("not-found", `No project ${JSON.stringify(project)}`);
      }
      return change(id, (record) => {
        const next: SessionRecord = { ...record };
        delete next.project;
        delete next.projectRoot;
        delete next.projectOverride;
        if (project !== null) next.projectOverride = true;
        if (project !== null && project !== WORKSPACE_PROJECT_ID) next.project = project;
        return refreshed(next);
      });
    },

    stop() {
      stopped = true;
      unsubscribeSource();
      unsubscribeLive();
      unsubscribeTabs();
      unsubscribeCrashes();
      unsubscribeRecords?.();
      unsubscribeReports();
      unsubscribeAgents();
      unsubscribeWatching?.();
      unsubscribeRoster?.();
      for (const timer of [flushTimer, notifyTimer]) if (timer) clearTimeout(timer);
    },
  };
}
