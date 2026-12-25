// Counts the facts of every session with a copy, in the background, and holds what the numbers over many sessions need of them (`numbers.ts`).
//
// - **After the start** what the database has is taken first, so only sessions that changed meanwhile are counted; then the others, the last
//   active first. A copy that is written, and a change of what is known of a session's start, put it into the line again.
// - **One session at a time,** with a pause after each as long as it took, so that the backend stays free for its answers.
// - **No session is tried for ever.** A try is noted before it begins, and the note goes when it ends well: a copy that cannot be counted, or that ends the
//   backend itself, is tried once in each run of the backend and `TRIES` times in all. A copy that changed is a new one.
// - **A stop** ends the count under way at the next bytes of the copy (`endingWith`), and it is no try.

import { setTimeout as wait } from "node:timers/promises";

import type { CopyStore } from "../copies/copy-store.ts";
import { message } from "../copies/copy-file.ts";
import { sourceOf, type Analysis } from "./analysis.ts";
import type { StartedBy } from "./authorship.ts";
import type { AnalysisDatabase } from "./database.ts";
import { countedOf, factsStore, type Counted } from "./facts-store.ts";

/** How often a session's counting may fail to come to an end, over all runs of the backend. */
export const TRIES = 3;
const MAX_PAUSE_MS = 10_000;
/** Sessions read from the database at one go. */
const TAKEN_AT_ONCE = 50;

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
  log: (line: string) => void;
}

export interface Counting {
  /** What was last counted of a session; `undefined`: nothing yet. */
  of(id: string): Counted | undefined;
  /** Its copy as it is now cannot be counted. */
  failed(id: string): boolean;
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

export function startCounting({ analysis, copies, database, startedBy, onSessions, lastActive, ready, signal, log }: CountingOptions): Counting {
  const store = factsStore(database);
  const held = new Map<string, Counted>();
  const failures = new Set<string>();
  /** How each session was started, as its facts were counted. */
  const startedAs = new Map<string, string>();
  const line = new Set<string>();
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
  const start = (id: string): string => JSON.stringify(startedBy(id));
  const add = (id: string): void => {
    line.add(id);
    wake();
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

  /** The session in the line that was last active. */
  const next = (): string | undefined => {
    let latest: string | undefined;
    let at = "";
    for (const id of line) {
      const time = lastActive(id) ?? "";
      if (latest === undefined || time > at) [latest, at] = [id, time];
    }
    if (latest !== undefined) line.delete(latest);
    return latest;
  };

  const count = async (id: string): Promise<void> => {
    const as = start(id);
    let source: string | null = null;
    try {
      const copy = await copies.get(id);
      if (copy === null) return;
      source = sourceOf(copy, startedBy(id));
      const mark = source;
      const tries = kept(() => store.tries(id, mark)) ?? 0;
      startedAs.set(id, as);
      if (tries >= TRIES) {
        failures.add(id);
        return;
      }
      kept(() => store.setTries(id, mark, tries + 1));
      try {
        held.set(id, countedOf(await analysis.facts(id)));
        failures.delete(id);
        kept(() => store.setTries(id, mark, 0));
      } catch (err) {
        if (signal.aborted) kept(() => store.setTries(id, mark, tries));
        throw err;
      }
    } catch (err) {
      if (signal.aborted) return;
      startedAs.set(id, as);
      failures.add(id);
      log(`analysis: the facts of session ${id} could not be counted: ${message(err)}`);
    }
  };

  signal.addEventListener("abort", () => wake(), { once: true });
  const unsubscribes = [
    copies.onWrite(add),
    onSessions(() => {
      for (const [id, as] of startedAs) if (as !== start(id)) add(id);
    }),
  ];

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
      await wait(Math.min(Date.now() - begun, MAX_PAUSE_MS), undefined, { signal });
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
    idle: () => (busy || line.size > 0 ? new Promise((resolve) => whenIdle.push(resolve)) : Promise.resolve()),
    ended,
  };
}
