// A live state as every surface shows it (ARCHITECTURE §2.4, glossary "Live state"): which one, and in words.

import type { SessionLiveState } from "pomade-kit/protocol";

import type { Session } from "../../shared/sessions.ts";

/** What the marks and words tell apart: the live states, and Waiting — Idle whose last turn the user has
 *  not looked at yet. */
export type ShownLiveState = SessionLiveState | "waiting";

export const LIVE_LABELS: Record<ShownLiveState, string> = {
  waiting: "Waiting",
  working: "Working",
  "needs-you": "Needs you",
  idle: "Idle",
  closed: "Closed",
};

/** The state a session shows: one whose agent crashed needs the user, though nothing runs. */
export const shownLive = ({ live, waiting, crashedAt }: Pick<Session, "live" | "waiting" | "crashedAt">): ShownLiveState => (crashedAt !== null ? "needs-you" : waiting ? "waiting" : live);
