// What a session record holds, decided from what the app knows (ARCHITECTURE §2.4, §2.6, §4): the record
// a session gets when the app first sees it, and the fields the app keeps current in it afterwards.
//
// First sight: on the first run (the adoption) every session is Finished; later, a session started
// before the adoption is Finished too (its record went missing, or it ran on another Mac), and any other
// is Active and "outside Pomade" until a Pomade tab is seen bound to it or an agent provider reports it. A session a Runner agent
// run started carries the job's name (`startedByRunner`) from the moment the app hears of the run.
//
// The task an agent provider reported a session for moves its status once per closing (`followTask`):
// a closed task makes an Active, On hold or Finished session Done, and the task opening again takes that
// back unless the status was changed since. The record's `closedTask` holds which closing was followed.
// A session the user made Yours is never led to Done: its task's closing is followed without a move.
// Every other move the app makes by itself is in `status-rules.ts`.

import type { SessionPlace, SessionTask } from "pomade-kit/protocol";

import type { SessionRecord, SessionSummary } from "../../shared/sessions.ts";
import { attribute, type ProjectPlace } from "./attribution.ts";
import { lastChange, withStatus } from "./status-rules.ts";

/** What the app knows about a session besides its record. */
export interface RecordContext {
  /** The session's latest transcript. */
  summary: SessionSummary;
  /** The summary's start folder with symlinks resolved; `null` when it records none. */
  realCwd: string | null;
  /** The project of the first Pomade tab seen bound to the session (`"__workspace__"` for the Workspace scope); `null`: never seen bound. */
  boundIn: string | null;
  /** It is an agent provider's session, reported or not. */
  startedByApp: boolean;
  /** The place its agent provider reported it for; `null`: none did. */
  reported: SessionPlace | null;
  /** Pomade's projects in sidebar order; `null` while not known. */
  projects: readonly ProjectPlace[] | null;
  /** The name of the Runner job whose agent run started the session; `null`: none known this backend run. */
  runnerJob: string | null;
}

/** A session id that can name its record file: no path separators, no leading dot. */
export function isRecordId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id);
}

/** The one of a session's transcripts (one id may have several) that stands for it: one in its agent's own folder before one in a
 *  folder the user added, then the last active, then the last path. */
export function latestSummary(summaries: Iterable<SessionSummary>): SessionSummary | null {
  let latest: SessionSummary | null = null;
  const time = (s: SessionSummary): number => (s.lastActiveAt === null ? -Infinity : Date.parse(s.lastActiveAt));
  for (const s of summaries) {
    if (latest !== null && (s.addedFolder === null) !== (latest.addedFolder === null)) {
      if (s.addedFolder === null) latest = s;
      continue;
    }
    if (latest === null || time(s) > time(latest) || (time(s) === time(latest) && s.transcript > latest.transcript)) latest = s;
  }
  return latest;
}

/** The record for a session the app sees for the first time, now, at `at`. `adoptedAt` is the first run's
 *  time; `null` while the first run adopts the sessions that exist. */
export function newRecord(context: RecordContext, adoptedAt: string | null, at: string): SessionRecord {
  const { summary } = context;
  const existed =
    adoptedAt === null || (summary.startedAt !== null && Date.parse(summary.startedAt) < Date.parse(adoptedAt));
  const record: SessionRecord = { id: summary.id, provider: summary.provider, agent: summary.agent, status: "active" };
  if (!existed) record.outsidePomade = true;
  return refreshRecord(existed ? withStatus(record, "finished", at, "first-run") : record, context);
}

/** The record after what its report says of its task, at `at`: the same one when that was followed already. */
export function followTask(record: SessionRecord, task: SessionTask | undefined, at: string): SessionRecord {
  const followed = record.closedTask;
  if (task === undefined || task.closed === (followed?.id === task.id)) return record;
  if (task.closed) {
    const open = record.status === "active" || record.status === "on-hold" || record.status === "finished";
    if (!open || record.kind === "yours") return { ...record, closedTask: { id: task.id } };
    return { ...withStatus(record, "done", at, "task-closed"), closedTask: { id: task.id, madeDone: true } };
  }
  const next: SessionRecord = { ...record };
  delete next.closedTask;
  return followed?.madeDone && record.status === "done" ? withStatus(next, "active", at, "task-opened") : next;
}

/** The record with the fields the app keeps current: the agent its store belongs to, the transcript
 *  and start folder, the first binding to a tab, the Runner job that started it, and the effective
 *  project with its root as Pomade names it now. Everything else — name, status, note, a Move to
 *  project — stays as it is. */
export function refreshRecord(record: SessionRecord, { summary, realCwd, boundIn, startedByApp, reported, projects, runnerJob }: RecordContext): SessionRecord {
  const next: SessionRecord = { ...record, agent: summary.agent, transcript: summary.transcript };
  if (summary.cwd !== null) next.cwd = summary.cwd;
  if (runnerJob !== null) next.startedByRunner = { job: runnerJob };
  if (boundIn !== null) {
    delete next.outsidePomade;
    if (next.launchedFrom === undefined) next.launchedFrom = boundIn;
  }
  // A provider is an app of Pomade: its sessions were started in Pomade, their tabs seen or not.
  if (startedByApp) delete next.outsidePomade;
  // A status set by hand in the file is a change of it like any other: what is kept of the one before is void.
  if (lastChange(next) === null) delete next.moved;
  if (next.closedTask?.madeDone && next.status !== "done") next.closedTask = { id: next.closedTask.id };
  if (projects === null) return next;
  // A Move to a project that no longer exists is void: the session goes back to its automatic project.
  if (next.projectOverride && next.project !== undefined && !projects.some((p) => p.id === next.project)) delete next.projectOverride;
  const [first] = attribute({ cwd: realCwd ?? next.cwd ?? null, record: next, reported, projects }).projects;
  const place = projects.find((p) => p.id === first);
  if (place) {
    next.project = place.id;
    next.projectRoot = place.root;
  } else {
    delete next.project;
    delete next.projectRoot;
  }
  return next;
}

/** True when two records hold the same values (`updated` aside). */
export function sameRecord(a: SessionRecord, b: SessionRecord): boolean {
  const { updated: _a, ...restA } = a;
  const { updated: _b, ...restB } = b;
  return canonical(restA) === canonical(restB);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
