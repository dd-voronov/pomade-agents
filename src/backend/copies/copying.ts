// Keeps the copies of the transcripts current (`copy-store.ts`): a round goes through the sessions once the stores are read, and then
// every hour, and copies each one that changed, whole; `copyNow` copies one at once. Either way the copy a session has goes to the folder of
// its agent, copied anew or not.
//
// A round is background work: one session at a time, with a pause after each copy as long as the copy took, so the
// first one, which copies everything, leaves the backend free for its answers. The hour is told by the
// clock, looked at every minute, so a Mac that slept past one copies soon after it wakes.

import { setTimeout as wait } from "node:timers/promises";

import type { SessionSummary } from "../../shared/sessions.ts";
import { latestSummary } from "../sessions/rules.ts";
import type { SessionStore } from "../stores/session-store.ts";
import { message } from "./copy-file.ts";
import type { CopyStore, WriteOutcome } from "./copy-store.ts";
import { originalsOf } from "./originals.ts";

const EVERY_MS = 60 * 60_000;
const LOOK_MS = 60_000;
const MAX_PAUSE_MS = 30_000;
/** After these a round ends: no other session fares better. */
const NO_ROOM = ["ENOSPC", "EDQUOT", "EROFS"];

/** `not-wanted`: the rule gives it no copy; `no-original`: its transcript is not in the agents' folders. */
export type CopyOutcome = WriteOutcome | "not-wanted" | "no-original";

export interface CopyingOptions {
  sessions: Pick<SessionStore, "answer" | "subAgentsOf" | "rootOf" | "filled">;
  copies: CopyStore;
  /** Which sessions get a copy, asked each time one is due. A copy that exists stays, whatever it says. */
  wanted: (session: SessionSummary) => boolean;
  now: () => Date;
  log: (line: string) => void;
  /** How often a round is due, and how often that is looked at. */
  everyMs?: number;
  lookMs?: number;
}

export interface Copying {
  /** Copy a session now if it changed since its copy; `always`: also one the rule gives no copy. Rejects when that fails; the copy before it stays. */
  copyNow(id: string, always?: boolean): Promise<CopyOutcome>;
  /** End the copy under way, which leaves the one before it, and start no more. */
  stop(): Promise<void>;
}

export function startCopying({ sessions, copies, wanted, now, log, everyMs = EVERY_MS, lookMs = LOOK_MS }: CopyingOptions): Copying {
  const ending = new AbortController();
  const { signal } = ending;
  /** Copies under way. */
  const running = new Set<Promise<unknown>>();

  const copy = (session: SessionSummary, always = false): Promise<CopyOutcome> => {
    const work = (async (): Promise<CopyOutcome> => {
      signal.throwIfAborted();
      const due = always || wanted(session);
      const originals = due ? await originalsOf(session, sessions.subAgentsOf(session.transcript), sessions.rootOf(session.transcript)) : null;
      if (originals !== null) return copies.write(originals, "latest", signal);
      await copies.place(session.id, session.agent, signal);
      return due ? "no-original" : "not-wanted";
    })();
    running.add(work);
    return work.finally(() => running.delete(work));
  };

  const round = async (): Promise<void> => {
    const byId = new Map<string, SessionSummary[]>();
    for (const session of sessions.answer().summaries) byId.set(session.id, [...(byId.get(session.id) ?? []), session]);
    const started = Date.now();
    let copied = 0;
    const failed: string[] = [];
    for (const same of byId.values()) {
      const session = latestSummary(same);
      if (session === null) continue;
      const begun = Date.now();
      try {
        if ((await copy(session)) !== "copied") continue;
        copied += 1;
      } catch (err) {
        if (signal.aborted) return;
        failed.push(`${session.id}: ${message(err)}`);
        if (NO_ROOM.includes((err as NodeJS.ErrnoException).code ?? "")) break;
      }
      await wait(Math.min(Date.now() - begun, MAX_PAUSE_MS), undefined, { signal });
    }
    if (copied > 0) log(`transcripts: ${copied} sessions copied in ${Date.now() - started} ms`);
    if (failed.length > 0) log(`transcripts: ${failed.length} sessions could not be copied, and are tried again in the next round; the first: ${failed[0]}`);
  };

  const rounds = async (): Promise<void> => {
    await sessions.filled;
    for (;;) {
      signal.throwIfAborted();
      const begun = now().getTime();
      await round();
      // A clock set back starts the next round too, rather than wait for the hour to come again.
      while (now().getTime() >= begun && now().getTime() < begun + everyMs) await wait(lookMs, undefined, { signal });
    }
  };
  void rounds().catch((err: unknown) => {
    if (!signal.aborted) log(`transcripts: copying stopped: ${message(err)}`);
  });

  return {
    async copyNow(id, always) {
      const session = latestSummary(sessions.answer().summaries.filter((s) => s.id === id));
      return session === null ? "no-original" : copy(session, always);
    },
    async stop() {
      ending.abort();
      await Promise.allSettled(running);
    },
  };
}
