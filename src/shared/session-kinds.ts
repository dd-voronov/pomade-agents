// What sort of session a session is, and the moves of its status the app makes by itself (ARCHITECTURE
// §2.4; docs/contracts/sessions.md "Sessions"). The kind sets what an end of the session does to its status, and
// whether the app keeps a copy of its transcript.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import { SESSION_STATUSES, type SessionStatus } from "pomade-kit/protocol";

/** `yours`: the user works in it; `crew`: an agent provider's; `job`: a Runner job's unattended run, no
 *  message of the user's in it but the job's prompt; `background`: started by a script (`claude -p`) with
 *  nobody watching; `test`: started in a temporary folder or a test workspace. */
export type SessionKind = "yours" | "crew" | "job" | "background" | "test";

export const SESSION_KINDS: readonly SessionKind[] = ["yours", "crew", "job", "background", "test"];

export function isSessionKind(v: unknown): v is SessionKind {
  return (SESSION_KINDS as readonly unknown[]).includes(v);
}

/** Why the app moved a session's status by itself, and to which status each reason leads. */
export const MOVE_REASONS = {
  /** Its agent tab was closed. */
  "tab-closed": ["finished"],
  /** Its agent quit: `/exit`, Ctrl+C. */
  exit: ["finished"],
  /** `/clear` in its tab started another session. */
  clear: ["finished"],
  /** Outside Pomade, and nothing happened in it for three days. */
  quiet: ["finished"],
  /** Started by a script, which is over. */
  ended: ["finished"],
  /** Its Runner run ended well: a job is Done, any other kind Finished. */
  "run-ended": ["done", "finished"],
  /** Its Runner run failed. */
  "run-failed": ["done-skip"],
  /** The user stopped its Runner run. */
  "run-stopped": ["done-skip"],
  /** Its agent started a new turn. */
  "new-turn": ["active"],
  /** Its agent provider closed its task. */
  "task-closed": ["done"],
  /** Its agent provider opened its task again. */
  "task-opened": ["active"],
  /** It was there before the app first ran. */
  "first-run": ["finished"],
  /** It was Active in no open tab when the app learned the status Finished. */
  "no-tab": ["finished"],
} as const satisfies Record<string, readonly SessionStatus[]>;

export type MoveReason = keyof typeof MOVE_REASONS;

export function isMoveReason(v: unknown): v is MoveReason {
  return typeof v === "string" && Object.hasOwn(MOVE_REASONS, v);
}

/** The last move of a status, when the app made it. */
export type StatusMove = {
  /** The status it led to: the session's status now. */
  to: SessionStatus;
  why: MoveReason;
  /** ISO 8601. */
  at: string;
};

/** What the record keeps of the last change of its status (`SessionRecord.moved`): without `why` the user
 *  made it. */
export type RecordedMove = { to: SessionStatus; why?: MoveReason; at: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function isRecordedMove(v: unknown): v is RecordedMove {
  return (
    isObject(v) &&
    Object.keys(v).every((key) => key === "to" || key === "why" || key === "at") &&
    (SESSION_STATUSES as readonly unknown[]).includes(v.to) &&
    (v.why === undefined || isMoveReason(v.why)) &&
    typeof v.at === "string" &&
    !Number.isNaN(Date.parse(v.at))
  );
}

/** The app keeps a copy of the transcript of a session of every kind but Test. */
export function keepsCopy(kind: SessionKind): boolean {
  return kind !== "test";
}
