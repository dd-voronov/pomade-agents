// The sessions as a source of the analysis: which of them a stream reads, and when one is ready.
//
// A session is ready once it is Done, by whatever made it so, watched, and since the app analyses by itself; what was Done before is read
// only when the user asks. It is read from the app's copy, and the copy's transcript says whether anything is new.

import type { Stream } from "../../../shared/analysis.ts";
import { startsAnalysis } from "../../../shared/analysis-starting.ts";
import type { SessionKind } from "../../../shared/session-kinds.ts";
import type { Session } from "../../../shared/sessions.ts";
import type { Analysis } from "../analysis.ts";
import type { CopyStore } from "../../copies/copy-store.ts";
import type { Candidate, SourceDef } from "./streams.ts";

/** Below this there is nothing to learn from what the user said. */
export const WORDS_MIN = 20;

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

const KIND_SAID: Record<SessionKind, string> = { yours: "one of yours", crew: "a crewmate's", job: "a Runner job's", background: "a script's", test: "a test" };

export interface SessionsSourceOptions {
  /** Those the user has watched. */
  sessions: () => Session[];
  /** One, watched or not. */
  session: (id: string) => Session | undefined;
  copies: Pick<CopyStore, "glance">;
  /** Bring the copy of a session up to date; fails when that fails. */
  copyNow: (id: string) => Promise<unknown>;
  analysis: Pick<Analysis, "unread">;
  /** Since when sessions that become Done are ready. */
  since: () => string;
  /** Why the language stream does not read the sessions of the project a session shows in; `null`: it does. */
  languageOff: (session: Session) => string | null;
  /** The sessions that led a run. */
  leaders: () => ReadonlySet<string>;
}

export function sessionsSource({ sessions, session, copies, copyNow, analysis, since, languageOff, leaders }: SessionsSourceOptions): SourceDef {
  /** The app started it to analyse others: it holds nothing of the user's, even after they answered a question in it. */
  const isOwn = (one: Session, led: ReadonlySet<string>): boolean => startsAnalysis(one.summary.firstMessage?.text) || (led.has(one.id) && (one.record?.startedByRunner !== undefined || one.summary.unattended));
  /** Why a stream never reads it; `null`: it does. */
  const never = (one: Session, stream: Stream, led: ReadonlySet<string>): string | null => {
    if (isOwn(one, led)) return "it is a session of the analysis itself";
    if (!readsOf(one).streams.includes(stream)) return `this is not read of a session that is ${KIND_SAID[one.kind]}`;
    return stream === "language" ? languageOff(one) : null;
  };
  return {
    kind: "session",

    async candidates(stream) {
      const from = since();
      const led = leaders();
      const versions = new Map((await copies.glance()).known.map((copy) => [copy.id, copy.files[0]?.sha256 ?? ""]));
      return sessions()
        .flatMap((one): Candidate[] => {
          const version = versions.get(one.id);
          if (version === undefined || never(one, stream, led) !== null) return [];
          const at = doneAt(one);
          return [{ id: one.id, version, readyAt: at !== null && at >= from ? at : null }];
        })
        .sort((a, b) => ((a.readyAt ?? "") < (b.readyAt ?? "") ? -1 : 1));
    },

    async ask(id, stream) {
      const one = session(id);
      if (one === undefined) return "the app knows no such session";
      const why = never(one, stream, leaders());
      if (why !== null) return why;
      if (!sessions().some((other) => other.id === id)) return "it is not among the sessions the app watches (Settings)";
      try {
        await copyNow(id);
      } catch (err) {
        return `it could not be copied: ${err instanceof Error ? err.message : String(err)}`;
      }
      return (await copies.glance()).known.some((copy) => copy.id === id) ? null : "there is no copy of it, and its transcript is gone";
    },

    async text(id, stream, from, { through }) {
      const { userWords, ...text } = await analysis.unread({ id, stream, from, ...(through === undefined ? {} : { through }) });
      const one = session(id);
      const few = one !== undefined && readsOf(one).user && userWords < WORDS_MIN;
      return { ...text, ...(few ? { skip: `the user said ${userWords === 0 ? "nothing" : userWords === 1 ? "1 word" : `only ${userWords} words`} in it${from === 0 ? "" : " since it was read last"}` } : {}) };
    },
  };
}
