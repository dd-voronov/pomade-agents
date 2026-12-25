// Counts the facts of every session with a copy, in the background, and holds what the numbers over many sessions need of them (`numbers.ts`).
//
// - **After the start** what the database has is taken first, so only sessions that changed meanwhile are counted; then the others, the last
//   active first. A copy that is written, and a change of what is known of a session's start, put it into the line again; one that became Done,
//   or that the user wants tried again, goes to its front.
// - **One session at a time,** with a pause after each as long as it took, so that the backend stays free for its answers.
// - **No session is tried for ever.** A try is noted in `progress` before it begins, and the note goes when it ends well: a copy that cannot be counted, or that ends the
//   backend itself, is tried once in each run of the backend and `TRIES` times in all. A copy that changed is a new one.
// - **A stop** ends the count under way at the next bytes of the copy (`endingWith`), and it is no try.

import { setTimeout as wait } from "node:timers/promises";

import type { CopyStore } from "../copies/copy-store.ts";
import { message } from "../copies/copy-file.ts";
import { sourceOf, type Analysis } from "./analysis.ts";
import type { StartedBy } from "./authorship.ts";
import type { AnalysisDatabase } from "./database.ts";
import { countedOf, factsStore, type Counted } from "./facts-store.ts";
import { TRIES } from "./runs/runs.ts";

const MAX_PAUSE_MS = 10_000;
/** Sessions read from the database at one go. */
const TAKEN_AT_ONCE = 50;
/** The source of a copy that does not say what it is made of. */
const UNREADABLE = "unreadable";

export interface CountingOptions {
  analysis: Pick<Analysis, "facts">;
  copies: Pick<CopyStore, "get" | "glance" | "onWrite">;
  database: AnalysisDatabase;
  startedBy: (id: string) => StartedBy;
  /** Told after sessions changed: what is known of their start may be another now. Returns an unsubscribe function. */
  onSessions: (listener: () => void) => () => void;
  /** When a session was last active (ISO 8601). */
  lastActive: (id: string) => string | null;
  /** The sessions are known, with what started them. */
  ready: Promise<void>;
  /** Ends the counting: that of the `copies` `analysis` reads, too. */
  signal: AbortSignal;
  now: () => Date;
  log: (line: string) => void;
}

export interface Counting {
  /** What was last counted of a session; `undefined`: nothing yet. */
  of(id: string): Counted | undefined;
  /** Its copy as it is now cannot be counted. */
  failed(id: string): boolean;
  /** Count it next, unless its facts are those of its copy. */
  soon(id: string): void;
  /** Try one again whose counting failed; false: it did not. */
  retry(id: string): boolean;
  /** Told after a session was counted, or could not be. Returns an unsubscribe function. */
  onChange(listener: () => void): () => void;
  /** Resolves once the line is empty. */
  idle(): Promise<void>;
  /** Resolves once nothing is being counted any more; `signal` ends it. */
  readonly ended: Promise<void>;
}

/** `copies` whose files end with an error once `signal` is aborted. */
export function endingWith<T extends Pick<CopyStore, "read">>(copies: T, signal: AbortSignal): T {
  async function* until(content: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
    for await (const chunk of content) {
      signal.throwIfAborted();
      yield chunk;
    }
  }
  return { ...copies, read: (id, onFile, only) => copies.read(id, (file, content) => onFile(file, until(content)), only) };
}

export function startCounting({ analysis, copies, database, startedBy, onSessions, lastActive, ready, signal, now, log }: CountingOptions): Counting {
  const store = factsStore(database);
  const held = new Map<string, Counted>();
  const failures = new Set<string>();
  /** How each session was started, as its facts were counted. */
  const startedAs = new Map<string, string>();
  const line = new Set<string>();
  /** Those of the line that go first. */
  const urgent = new Set<string>();
  const listeners = new Set<() => void>();
  let wake = (): void => undefined;
  let whenIdle: (() => void)[] = [];
  let busy = true;

  /** Do `work` with the database; without one the counting goes on, and `analysis` says why there is none. */
  const kept = <T>(work: () => T): T | null => {
    try {
      return work();
    } catch {
      return null;
    }
  };
  const isStopped = (): boolean => signal.aborted;
  const start = (id: string): string => JSON.stringify(startedBy(id));
  const add = (id: string): void => {
    line.add(id);
    wake();
  };
  const soon = (id: string): void => {
    urgent.add(id);
    add(id);
  };
  const tell = (): void => {
    for (const listener of listeners) listener();
  };

  /** Take what the database has of copies that did not change; the others go into the line. */
  const take = async (): Promise<void> => {
    const { known, unsure } = await copies.glance();
    const sources = new Map(known.map((copy) => [copy.id, sourceOf(copy, startedBy(copy.id))]));
    const ids = [...sources.keys()];
    for (let i = 0; i < ids.length; i += TAKEN_AT_ONCE) {
      signal.throwIfAborted();
      const some = ids.slice(i, i + TAKEN_AT_ONCE);
      const rows = kept(() => store.counted(some)) ?? new Map<string, never>();
      for (const id of some) {
        const row = rows.get(id);
        // Old numbers are better than none until the new ones are there.
        if (row !== undefined && !held.has(id)) held.set(id, row.counted);
        if (row?.source === sources.get(id)) startedAs.set(id, start(id));
        else add(id);
      }
      await wait(0);
    }
    for (const id of unsure) add(id);
  };

  /** The session that is next: one that goes first, else the one last active. */
  const next = (): string | undefined => {
    let latest: string | undefined;
    let at = "";
    for (const id of urgent.size > 0 ? urgent : line) {
      const time = lastActive(id) ?? "";
      if (latest === undefined || time > at) [latest, at] = [id, time];
    }
    if (latest !== undefined) {
      line.delete(latest);
      urgent.delete(latest);
    }
    return latest;
  };

  const count = async (id: string): Promise<void> => {
    const as = start(id);
    let damage: unknown = null;
    const copy = await copies.get(id).catch((err: unknown) => {
      damage = err;
      return undefined;
    });
    if (copy === null || signal.aborted) return;
    startedAs.set(id, as);
    const source = copy === undefined ? UNREADABLE : sourceOf(copy, startedBy(id));
    const has = kept(() => store.counted([id]))?.get(id);
    if (has?.source === source) {
      held.set(id, has.counted);
      failures.delete(id);
      return;
    }
    const { count: tries, failure, failed } = kept(() => store.tries(id, source)) ?? { count: 0, failure: null, failed: false };
    try {
      if (tries >= TRIES) {
        failures.add(id);
        // The last try ended the backend itself, so nobody has said so.
        if (!failed) kept(() => store.setTries(id, source, tries, now(), failure ?? "the app ended while it counted them"));
        return;
      }
      kept(() => store.setTries(id, source, tries + 1, now()));
      if (copy === undefined) throw damage;
      held.set(id, countedOf(await analysis.facts(id)));
      failures.delete(id);
    } catch (err) {
      if (isStopped()) {
        kept(() => store.setTries(id, source, tries, now()));
        return;
      }
      kept(() => store.setTries(id, source, tries + 1, now(), message(err)));
      failures.add(id);
      log(`analysis: the facts of session ${id} could not be counted: ${message(err)}`);
    } finally {
      tell();
    }
  };

  signal.addEventListener("abort", () => wake(), { once: true });
  const unsubscribes = [
    copies.onWrite(add),
    onSessions(() => {
      for (const [id, as] of startedAs) if (as !== start(id)) add(id);
    }),
  ];

  /** Wait for `ms`, or until one is to go first. */
  const pause = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      wake = () => {
        if (urgent.size === 0 && !signal.aborted) return;
        clearTimeout(timer);
        resolve();
      };
      wake();
    });

  const run = async (): Promise<void> => {
    await Promise.race([ready, new Promise((_, stop) => signal.addEventListener("abort", stop, { once: true }))]);
    await take().catch((err: unknown) => {
      if (!signal.aborted) log(`analysis: could not look at the copies: ${message(err)}`);
    });
    while (!signal.aborted) {
      const id = next();
      if (id === undefined) {
        busy = false;
        for (const done of whenIdle) done();
        whenIdle = [];
        await new Promise<void>((resolve) => (wake = resolve));
        busy = true;
        continue;
      }
      const begun = Date.now();
      await count(id);
      await pause(Math.min(Date.now() - begun, MAX_PAUSE_MS));
    }
  };
  const ended = run()
    .catch((err: unknown) => {
      if (!signal.aborted) log(`analysis: the counting of facts ended: ${message(err)}`);
    })
    .finally(() => {
      for (const unsubscribe of unsubscribes) unsubscribe();
    });

  return {
    of: (id) => held.get(id),
    failed: (id) => failures.has(id),
    soon,
    retry(id) {
      if (!(kept(() => store.tryAgain(id, now())) ?? failures.has(id))) return false;
      failures.delete(id);
      soon(id);
      return true;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    idle: () => (busy || line.size > 0 ? new Promise((resolve) => whenIdle.push(resolve)) : Promise.resolve()),
    ended,
  };
}
