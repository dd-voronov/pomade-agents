// Which sessions may be archived, and since when they count as done (ARCHITECTURE §4 "The archive"). A session may be
// when all of this holds:
//
// - its record can be used, and its status is Done or Done–skip/Failed;
// - the kind the app finds and the kind it has are both Job or Background: so never Yours, never Crew, whoever says so,
//   and never Test, which gets no copy;
// - no agent provider has to do with it;
// - its transcript is in its agent's own folder: not in one the user added, and not gone already.
//
// It counts as done from the last change of its status, or from its last activity when that is later. For a record that
// does not say when its status changed, from the moment this app first saw it with that status: `witnessed`.

import type { SessionKind } from "../../shared/session-kinds.ts";
import { ARCHIVE_AFTER_DAYS } from "../../shared/session-settings.ts";
import type { Session } from "../../shared/sessions.ts";
import { lastChange } from "../sessions/status-rules.ts";

export const ARCHIVE_AFTER_MS = ARCHIVE_AFTER_DAYS * 24 * 60 * 60_000;

const KINDS: ReadonlySet<SessionKind> = new Set<SessionKind>(["job", "background"]);

/** Whether the rules allow it at some time; `gone`: ask it of a session whose transcript is gone already. */
export function mayBeArchived(session: Session, gone = false): boolean {
  const { record, recordProblem, kind, kindFound, startedByApp, reported, summary } = session;
  return (
    record !== null &&
    recordProblem === null &&
    (record.status === "done" || record.status === "done-skip") &&
    KINDS.has(kind) &&
    KINDS.has(kindFound) &&
    startedByApp === null &&
    reported === null &&
    summary.addedFolder === null &&
    summary.fromCopy === gone
  );
}

const timeOf = (at: string | null | undefined): number | null => {
  const time = at === null || at === undefined ? NaN : Date.parse(at);
  return Number.isNaN(time) ? null : time;
};

/** When its record says its status changed; `null`: it does not, or not in a way that can be read. */
export const datedAt = (session: Session): number | null => (session.record === null ? null : timeOf(lastChange(session.record)?.at));

/** Whether it has been done long enough at `now`. */
export function isOldEnough(session: Session, witnessed: string | null, now: number): boolean {
  const since = datedAt(session) ?? timeOf(witnessed);
  if (since === null) return false;
  return now - Math.max(since, timeOf(session.summary.lastActiveAt) ?? since) >= ARCHIVE_AFTER_MS;
}
