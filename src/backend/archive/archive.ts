// The archive (ARCHITECTURE §4 "The archive"): the originals of sessions done for some days leave the agents' folders, and the
// app's copies stay (`rules.ts` says which sessions, `removal.ts` how).
//
// - **Only while it is on**, and the setting can be read. Turned off in the middle of a session, that one is left whole.
// - **Only with Pomade there to say what it holds**: connected for `settleMs`, in which Runner and the agent providers tell what
//   they run, and every open tab known.
// - A round goes through the sessions that are old enough, one at a time, when the archive is turned on and then every hour.
// - **A resume comes first** (`spare`): it stops a removal under way, waits until that session is whole again or wholly in its
//   copy, and keeps the archive off it for a while.

import { setTimeout as wait } from "node:timers/promises";

import { ARCHIVE_AFTER_DAYS, type ArchiveState, type LeftSession } from "../../shared/session-settings.ts";
import type { Session } from "../../shared/sessions.ts";
import { DamagedCopyError, message } from "../copies/copy-file.ts";
import type { CopyStore } from "../copies/copy-store.ts";
import type { Copying } from "../copies/copying.ts";
import type { SessionData } from "../sessions/session-data.ts";
import type { SessionStore } from "../stores/session-store.ts";
import type { Ledger, Witnessed } from "./ledger.ts";
import { removeOriginals, type Disk, type Left, type Removal } from "./removal.ts";
import { datedAt, isOldEnough, mayBeArchived } from "./rules.ts";

const EVERY_MS = 60 * 60_000;
const LOOK_MS = 5000;
const SETTLE_MS = 60_000;
/** How long nothing may have written to any of a session's files. */
const QUIET_MS = 24 * 60 * 60_000;
/** How long a session just asked for by a resume is left alone: until its tab or run is there, and long after. */
const SPARE_MS = 60 * 60_000;
const MAX_PAUSE_MS = 10_000;

export interface ArchiveOptions {
  settings: { archive(): boolean; onChange(listener: () => void): () => void };
  sessions: Pick<SessionData, "list" | "get" | "mayBeHeld" | "transcriptCount" | "onChange">;
  store: Pick<SessionStore, "rootOf" | "subAgentsOf" | "filled">;
  copying: Pick<Copying, "copyNow">;
  copies: Pick<CopyStore, "holding">;
  ledger: Ledger;
  now: () => Date;
  log: (line: string) => void;
  disk?: Disk;
  lookMs?: number;
  settleMs?: number;
}

export interface Archive {
  state(): ArchiveState;
  /** Pomade is there, or went away. */
  connected(is: boolean): void;
  /** The session is about to be resumed. Resolves once nothing is being removed of it. */
  spare(id: string): Promise<void>;
  /** Called after what `state` says of the archived sessions or of those left changed; returns an unsubscribe function. */
  onChange(listener: () => void): () => void;
  /** End the removal under way, which leaves its session whole, and start no more. */
  stop(): Promise<void>;
}

export function startArchive(options: ArchiveOptions): Archive {
  const { settings, sessions, store, copying, copies, ledger, now, log, disk, lookMs = LOOK_MS, settleMs = SETTLE_MS } = options;
  const ending = new AbortController();
  const { signal } = ending;
  let stores = false;
  let connectedAt: number | null = null;
  const spared = new Map<string, number>();
  /** Those the last round left, by session id. */
  const left = new Map<string, Left>();
  let current: { id: string; done: Promise<unknown> } | null = null;
  let round: Promise<void> | null = null;
  let lastRound: number | null = null;
  const listeners = new Set<() => void>();
  const changed = (): void => {
    for (const listener of listeners) listener();
  };
  const time = (): number => now().getTime();

  /** Why nothing may be archived at all now; `null`: nothing is in the way. */
  const blocked = (): string | null => {
    if (!stores) return "The transcripts are still being read.";
    if (connectedAt === null) return "Pomade is not connected, so it is not known which sessions run.";
    if (time() < connectedAt + settleMs) return "Pomade was just connected; what runs is still being told.";
    return null;
  };

  const oldEnough = (session: Session, gone = false): boolean => mayBeArchived(session, gone) && isOldEnough(session, ledger.witnessed().get(session.id)?.since ?? null, time());

  /** Those old enough whose originals are there. */
  const due = (): Session[] => sessions.list().filter((session) => oldEnough(session));

  /** Date the done sessions whose records name no date, from now on. */
  let noting: Promise<void> = Promise.resolve();
  const witness = (): void => {
    if (!stores || signal.aborted) return;
    const known = ledger.witnessed();
    const next = new Map<string, Witnessed>();
    const since = now().toISOString();
    for (const session of sessions.list()) {
      const { id, record } = session;
      if (record === null || !(record.status === "done" || record.status === "done-skip") || datedAt(session) !== null) continue;
      const seen = known.get(id);
      next.set(id, seen?.status === record.status ? seen : { status: record.status, since });
    }
    if (next.size === known.size && [...next].every(([id, entry]) => known.get(id) === entry)) return;
    noting = ledger.setWitnessed(next).catch((err: unknown) => log(`archive: could not keep since when sessions are done: ${message(err)}`));
  };

  /** Why session `id` must stay as it is now. `begun`: its files are being removed, so its transcript may be gone, and for a
   *  moment the session with it, until the stores have it from the copy. */
  const heldBack = (id: string, gone: boolean, begun = false): Left | null => {
    if (signal.aborted || !settings.archive()) return { reason: "changed", detail: "The archive was turned off." };
    const why = blocked();
    if (why !== null) return { reason: "in-use", detail: why };
    if ((spared.get(id) ?? 0) > time()) return { reason: "recent", detail: "It was just resumed." };
    const session = sessions.get(id);
    if (begun && session === undefined) return null;
    const held = sessions.mayBeHeld(id);
    if (held === null) return { reason: "in-use", detail: "Pomade’s tabs are not known." };
    if (held) return { reason: "in-use", detail: "A tab, a Runner run or another app has it, or may have." };
    if (session !== undefined && session.crashedAt !== null) return { reason: "in-use", detail: "Its agent crashed, and it was neither resumed nor dismissed since." };
    if (sessions.transcriptCount(id) !== 1) return { reason: "two-places", detail: "Transcripts of it are in more than one folder." };
    return session !== undefined && (oldEnough(session, gone) || (begun && oldEnough(session, true))) ? null : { reason: "changed", detail: "Its status, its kind or its transcript changed while it was checked." };
  };

  /** `gone`: a removal that was cut short after the transcript; the rest goes by the same rules. */
  const archiveOne = async (id: string, gone: boolean): Promise<Removal> => {
    const no = (why: Left): Removal => ({ removed: false, ...why });
    const why = heldBack(id, gone);
    if (why !== null) return no(why);
    if (!gone) {
      const outcome = await copying.copyNow(id).catch((err: unknown) => err as Error);
      if (outcome instanceof Error) return no({ reason: "not-copied", detail: `Its copy could not be brought up to date: ${message(outcome)}.` });
      if (outcome !== "copied" && outcome !== "unchanged") return no({ reason: "not-copied", detail: outcome === "kept" ? "Its copy holds more than its transcript does now." : "It has no copy of what is there now." });
    }
    const transcript = sessions.get(id)?.summary.transcript;
    const root = transcript === undefined ? null : store.rootOf(transcript);
    if (transcript === undefined || root === null) return no({ reason: "changed", detail: "Its folder is no agent’s any more." });
    let begun = false;
    return copies.holding(id, async (copy) =>
      copy === null
        ? no({ reason: "not-copied", detail: "It has no copy." })
        : removeOriginals({
            copy,
            root,
            transcript,
            subAgents: store.subAgentsOf(transcript),
            quietSince: time() - QUIET_MS,
            rest: gone,
            held: () => heldBack(id, gone, begun),
            async begin(files, bytes) {
              if (!gone) await ledger.setArchived(id, { at: now().toISOString(), files, bytes, whole: false });
              begun = true;
            },
            ...(disk === undefined ? {} : { disk }),
          }),
    );
  };

  const take = async (id: string, gone: boolean): Promise<void> => {
    const work = archiveOne(id, gone);
    current = { id, done: work.catch(() => undefined) };
    try {
      const result = await work;
      if (result.removed) {
        const { files, bytes } = gone ? (ledger.archived().get(id) ?? result) : result;
        await ledger.setArchived(id, { at: now().toISOString(), files, bytes, whole: true });
        left.delete(id);
        log(`archive: ${id} archived: ${files} files, ${bytes} bytes removed from its agent's folder`);
        changed();
        return;
      }
      // It is whole again, or was all the time.
      if (!gone) await ledger.setArchived(id, null);
      if (left.get(id)?.detail !== result.detail) log(`archive: ${id} left as it is: ${result.detail}`);
      left.set(id, { reason: result.reason, detail: result.detail });
    } catch (err) {
      // What is known of the removal stays written down: it is finished later, or a resume puts the session back.
      if (left.get(id)?.detail !== message(err)) log(`archive: ${id} could not be archived: ${message(err)}`);
      left.set(id, { reason: err instanceof DamagedCopyError ? "copy-unreadable" : "not-removed", detail: message(err) });
    } finally {
      current = null;
    }
  };

  const goThrough = async (): Promise<void> => {
    const ids = new Map<string, boolean>();
    for (const [id, { whole }] of [...ledger.archived()]) {
      const session = sessions.get(id);
      if (session === undefined) continue;
      // Put back by a resume, or never taken away.
      if (!session.summary.fromCopy) await ledger.setArchived(id, null);
      else if (!whole && oldEnough(session, true)) ids.set(id, true);
    }
    for (const { id } of due()) ids.set(id, false);
    for (const id of [...left.keys()]) if (!ids.has(id)) left.delete(id);
    for (const [id, gone] of ids) {
      if (signal.aborted || !settings.archive() || blocked() !== null) return;
      const begun = Date.now();
      await take(id, gone);
      await wait(Math.min(Date.now() - begun, MAX_PAUSE_MS), undefined, { signal });
    }
  };

  const look = (): void => {
    witness();
    if (round !== null || signal.aborted || !settings.archive() || blocked() !== null) return;
    const at = time();
    // A clock set back starts the next round too.
    if (lastRound !== null && at >= lastRound && at < lastRound + EVERY_MS) return;
    lastRound = at;
    round = goThrough()
      .catch((err: unknown) => {
        if (!signal.aborted) log(`archive: the round ended early: ${message(err)}`);
      })
      .finally(() => {
        round = null;
        changed();
      });
  };

  const timer = setInterval(look, lookMs);
  const unsubscribeSettings = settings.onChange(() => {
    if (!settings.archive()) left.clear();
    lastRound = null;
    look();
  });
  const unsubscribeSessions = sessions.onChange(witness);
  void store.filled.then(() => {
    stores = true;
    look();
  });

  return {
    state() {
      const on = settings.archive();
      const waiting = due();
      const away = [...ledger.archived()].filter(([id, { whole }]) => whole && sessions.get(id)?.summary.fromCopy !== false);
      const leftNow: LeftSession[] = on ? waiting.flatMap(({ id }) => (left.has(id) ? [{ id, ...(left.get(id) as Left) }] : [])) : [];
      return {
        on,
        afterDays: ARCHIVE_AFTER_DAYS,
        oldEnough: waiting.length,
        archived: away.length,
        freedBytes: away.reduce((sum, [, { bytes }]) => sum + bytes, 0),
        left: leftNow,
        waiting: on ? blocked() : null,
      };
    },

    connected(is) {
      connectedAt = is ? time() : null;
      lastRound = null;
    },

    async spare(id) {
      spared.set(id, time() + SPARE_MS);
      if (current?.id === id) await current.done;
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async stop() {
      ending.abort();
      clearInterval(timer);
      unsubscribeSettings();
      unsubscribeSessions();
      await round;
      await noting;
      listeners.clear();
    },
  };
}
