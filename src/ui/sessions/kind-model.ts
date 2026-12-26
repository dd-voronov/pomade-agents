// The kind of a session and the moves of its status the app makes by itself, in words (ARCHITECTURE §2.4),
// as pure functions: what a kind is called and what it is, why the app moved a status, which sessions a
// change of the kind changes, what its toast says and how an Undo sets the earlier kinds back.

import type { MoveReason, SessionKind } from "../../shared/session-kinds.ts";
import type { Session } from "../../shared/sessions.ts";
import { toastName } from "./check-model.ts";
import { STATUS_LABELS, inlineStamp } from "./table-model.ts";

export const KIND_LABELS: Record<SessionKind, string> = {
  yours: "Yours",
  crew: "Crew",
  job: "Job",
  background: "Background",
  test: "Test",
};

/** What each kind is: the second line of its item in the Kind menu. */
export const KIND_DETAILS: Record<SessionKind, string> = {
  yours: "You work in it",
  crew: "An app such as Crew runs it",
  job: "A run of a Runner job",
  background: "Started by a script",
  test: "A try-out: the app keeps no copy",
};

/** How the app knows the kind it found. */
const FOUND: Record<SessionKind, string> = {
  yours: "you work in it",
  crew: "an app such as Crew runs it",
  job: "a run of a Runner job",
  background: "started by a script",
  test: "started in a temporary or test folder",
};

/** "Job: a run of a Runner job", or "Job, set by you". */
export function kindTooltip({ kind, kindByHand }: Pick<Session, "kind" | "kindByHand">): string {
  return kindByHand ? `${KIND_LABELS[kind]}, set by you` : `${KIND_LABELS[kind]}: ${FOUND[kind]}`;
}

// ── Why the app moved a status ──────────────────────────────────────────────

const WHY: Record<MoveReason, string> = {
  "tab-closed": "its tab was closed",
  exit: "its agent was quit",
  clear: "/clear started a new session",
  quiet: "nothing happened in it for 3 days",
  ended: "its script ended",
  "run-ended": "its Runner run ended",
  "run-failed": "its Runner run failed",
  "run-stopped": "its Runner run was stopped",
  "new-turn": "its agent started a new turn",
  "task-closed": "its task was closed",
  "task-opened": "its task was opened again",
  "first-run": "it was there before the app first ran",
  "no-tab": "it was in no open tab",
};

/** The line under the status buttons, "Finished: its tab was closed · today, 14:05"; `null` for a status
 *  the user set. */
export function moveText({ move }: Pick<Session, "move">, now: Date): string | null {
  return move === null ? null : `${STATUS_LABELS[move.to]}: ${WHY[move.why]} · ${inlineStamp(move.at, now)}`;
}

// ── Changing the kind ───────────────────────────────────────────────────────

/** The sessions of `ids` that setting `kind` changes: those of another kind; for `null` — the app decides —
 *  those whose kind the user set. */
export function changingKind(ids: readonly string[], kind: SessionKind | null, byId: ReadonlyMap<string, Session>): Session[] {
  return ids.flatMap((id) => byId.get(id) ?? []).filter((session) => (kind === null ? session.kindByHand : session.kind !== kind));
}

/** What the toast says once `changed` have the kind `kind`; `null`: the one the app finds. */
export function kindSetText(changed: readonly Session[], kind: SessionKind | null): string {
  const first = changed[0];
  const one = changed.length === 1 && first !== undefined;
  const who = one ? `“${toastName(first)}”` : `${changed.length} sessions`;
  if (kind !== null) return `Kind of ${who}: ${KIND_LABELS[kind]}`;
  return one ? `Kind of ${who}: ${KIND_LABELS[first.kindFound]}, as the app found` : `Kind of ${who}: as the app found`;
}

/** The calls an Undo makes: the sessions as they were, grouped by the kind the user had set, `null` for the
 *  ones the app decided on. */
export function kindUndoCalls(before: readonly Session[]): { kind: SessionKind | null; ids: string[] }[] {
  const groups = new Map<SessionKind | null, string[]>();
  for (const { id, kind, kindByHand } of before) {
    const was = kindByHand ? kind : null;
    groups.set(was, [...(groups.get(was) ?? []), id]);
  }
  return [...groups].map(([kind, ids]) => ({ kind, ids }));
}
