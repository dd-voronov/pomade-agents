// The moves of a session's status that the app makes by itself (ARCHITECTURE §2.4), as one table: what
// happened, the status and the kind → the status it moves to and why. Whether something happened is
// `status-moves.ts`'s and `session-data.ts`'s to tell; here is only what follows from it.
//
// | What happened | From | To |
// |---|---|---|
// | tab closed, `/exit`, `/clear`, quiet, a script's run over, no open tab | Active | Finished |
// | a Runner run ended, a Job | Active, or Finished by the app | Done; failed or stopped: Done–skip/Failed |
// | a Runner run ended, any other kind | Active | Finished |
// | a new turn | Finished, On hold, Done unless its task's closing made it so | Active |
//
// So no session of kind Yours is ever led to Done or Done–skip/Failed, and the user's On hold is left only by
// a new turn. The task of an agent provider is the one other rule (`rules.ts`, `followTask`).

import type { SessionStatus } from "pomade-kit/protocol";

import type { MoveReason, SessionKind, StatusMove } from "../../shared/session-kinds.ts";
import type { SessionRecord } from "../../shared/sessions.ts";

/** What can happen to a session that may move its status. `run-ended`, `run-failed`, `run-stopped`: how its
 *  Runner run ended. */
export type StatusCause = Exclude<MoveReason, "task-closed" | "task-opened" | "first-run">;

/** Causes other apps hear nothing of (`session.statusChanged`): what nobody watched ending — a job that runs
 *  on "a session became Done" would start on its own runs, over and over — and the sorting of old sessions. */
const UNTOLD: ReadonlySet<StatusCause> = new Set<StatusCause>(["run-ended", "run-failed", "run-stopped", "ended", "no-tab"]);

export const isTold = (cause: StatusCause): boolean => !UNTOLD.has(cause);

/** The record's last change of its status; `null` when none is kept, or the status was changed since by hand
 *  in the file or by a version of the app that does not keep it. */
export function lastChange(record: SessionRecord): NonNullable<SessionRecord["moved"]> | null {
  return record.moved?.to === record.status ? record.moved : null;
}

/** The last change when the app made it. */
export function moveOf(record: SessionRecord): StatusMove | null {
  const { to, why, at } = lastChange(record) ?? {};
  return to === undefined || why === undefined || at === undefined ? null : { to, why, at };
}

/** Where `cause` leads a session with this record and kind; `null`: it stays. */
export function statusAfter(cause: StatusCause, record: SessionRecord, kind: SessionKind): SessionStatus | null {
  const { status } = record;
  switch (cause) {
    case "new-turn":
      if (status === "done" && record.closedTask?.madeDone) return null;
      return status === "finished" || status === "on-hold" || status === "done" ? "active" : null;
    case "run-ended":
    case "run-failed":
    case "run-stopped":
      if (kind !== "job") return status === "active" ? "finished" : null;
      if (status !== "active" && !(status === "finished" && moveOf(record) !== null)) return null;
      return cause === "run-ended" ? "done" : "done-skip";
    case "tab-closed":
    case "exit":
    case "clear":
    case "quiet":
    case "ended":
    case "no-tab":
      return status === "active" ? "finished" : null;
  }
}

/** The record with its status changed at `at`, by the app (`why`) or the user. A status changed since its
 *  task's closing made the session Done is no longer the closing's: the task opening again leaves it. */
export function withStatus(record: SessionRecord, status: SessionStatus, at: string, why?: MoveReason): SessionRecord {
  const next: SessionRecord = { ...record, status, moved: { to: status, ...(why === undefined ? {} : { why }), at } };
  if (next.closedTask !== undefined && status !== record.status) next.closedTask = { id: next.closedTask.id };
  return next;
}

/** The record after `cause`: the same one when it moves nothing. A run of a session that is no Job only
 *  ended, however it did. */
export function afterCause(cause: StatusCause, record: SessionRecord, kind: SessionKind, at: string): SessionRecord {
  const to = statusAfter(cause, record, kind);
  if (to === null) return record;
  return withStatus(record, to, at, to === "finished" && (cause === "run-failed" || cause === "run-stopped") ? "run-ended" : cause);
}
