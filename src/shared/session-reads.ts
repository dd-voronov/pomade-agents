// Which streams of the analysis read a session, by its kind (docs/modules/analysis/runs.md "What is due"): the backend goes by it, and the UI
// offers to analyze a session only where it holds.

import type { Stream } from "./analysis.ts";
import type { SessionKind } from "./session-kinds.ts";
import type { Session } from "./sessions.ts";

/** The role an agent provider reports for an agent the user talks to; any other works for an agent. */
const LEADS = "first-mate";

export interface Reads {
  streams: readonly Stream[];
  /** The user speaks in it. */
  user: boolean;
}

const NONE: Reads = { streams: [], user: false };
/** What is read of each kind of session; the facts are counted of all but Test. */
const BY_KIND: Record<Exclude<SessionKind, "crew">, Reads> = {
  yours: { streams: ["knowledge", "work", "language"], user: true },
  job: NONE,
  background: NONE,
  test: NONE,
};

export function readsOf({ kind, reported }: Pick<Session, "kind" | "reported">): Reads {
  if (kind !== "crew") return BY_KIND[kind];
  return reported?.role.id === LEADS ? { streams: ["knowledge", "language"], user: true } : { streams: ["knowledge"], user: false };
}

/** When the session became Done; `null`: it is not, or that is not known. */
export function doneAt({ record }: Pick<Session, "record">): string | null {
  if (record?.status !== "done" || record.moved?.to !== "done") return null;
  return record.moved.at;
}
