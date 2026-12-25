// The counting in the background, over a real database: what is counted when, what is taken from the last run, and what is given up.

import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { SessionFacts } from "../../shared/analysis.ts";
import type { CopyFacts } from "../copies/copy-file.ts";
import type { TranscriptCopy } from "../copies/copy-store.ts";
import { sourceOf } from "./analysis.ts";
import { DATABASE_FILE, analysisDatabase } from "./database.ts";
import { endingWith, startCounting, type Counting } from "./counting.ts";
import { factsStore } from "./facts-store.ts";
import { FACTS_RULES } from "./facts.ts";
import { TRIES } from "./runs/runs.ts";
import { NOBODY } from "./test-transcripts.ts";

let folder: string;
/** Session id → the hash of its transcript. */
let copied: Map<string, string>;
/** The sessions counted, in their order. */
let counted: string[];
let logged: string[];
let jobs: Map<string, string>;
let write: (id: string) => void;
let sessionsChanged: () => void;
let count: (id: string) => Promise<void>;
let ending: AbortController;
let running: Counting[];

beforeEach(async () => {
  folder = await mkdtemp(join(await realpath(tmpdir()), "pa-counting-"));
  copied = new Map([["a", "a1"], ["b", "b1"], ["c", "c1"]]);
  counted = [];
  logged = [];
  jobs = new Map();
  running = [];
  count = () => Promise.resolve();
});
afterEach(async () => {
  ending.abort();
  await Promise.all(running.map(({ ended }) => ended));
  await rm(folder, { recursive: true, force: true });
});

const startedBy = (id: string) => ({ ...NOBODY, runnerJob: jobs.get(id) ?? null });
const copyOf = (id: string): CopyFacts & TranscriptCopy => ({ id, files: [{ path: `${id}.jsonl`, sha256: copied.get(id) ?? "" }] }) as CopyFacts & TranscriptCopy;

/** One run of the backend. */
function start(): Counting {
  ending = new AbortController();
  const database = analysisDatabase(folder);
  const counting = startCounting({
    analysis: {
      facts: async (id) => {
        counted.push(id);
        await count(id);
        const facts = { id, provider: "claude-code", rules: FACTS_RULES, transcript: { lines: 1 }, startedAt: null, endedAt: `2026-11-20T09:00:0${counted.length}.000Z`, time: { workedMs: 5, waitedForUserMs: 0 }, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 0, turns: [], activity: [{ at: null, words: 3 }], compactions: [{}, {}], subAgents: [{}], user: { words: 3 } } as unknown as SessionFacts;
        factsStore(database).set(facts, sourceOf(copyOf(id), startedBy(id)), new Date());
        return facts;
      },
    },
    copies: {
      get: (id) => Promise.resolve(copied.has(id) ? copyOf(id) : null),
      glance: () => Promise.resolve({ known: [...copied.keys()].map(copyOf), unsure: [] }),
      onWrite: (listener) => {
        write = listener;
        return () => undefined;
      },
    },
    database,
    startedBy,
    onSessions: (listener) => {
      sessionsChanged = listener;
      return () => undefined;
    },
    lastActive: (id) => `2026-11-1${"abc".indexOf(id)}T09:00:00.000Z`,
    ready: Promise.resolve(),
    signal: ending.signal,
    now: () => new Date(),
    log: (line) => logged.push(line),
  });
  running.push(counting);
  return counting;
}
async function restart(): Promise<Counting> {
  ending.abort();
  await Promise.all(running.map(({ ended }) => ended));
  counted = [];
  const counting = start();
  await counting.idle();
  return counting;
}

describe("the counting of facts in the background", () => {
  it("counts every session with a copy, the last active first, and after a restart only those that changed meanwhile", async () => {
    const first = start();
    await first.idle();
    expect(counted).toEqual(["c", "b", "a"]);
    expect(first.of("a")).toMatchObject({ compactions: 2, subAgents: 1, activity: [{ words: 3 }] });
    const before = first.of("b");
    copied.set("a", "a2");
    copied.set("d", "d1");
    const second = await restart();
    expect(counted).toEqual(["a", "d"]);
    // Out of the database, the same.
    expect(second.of("b")).toEqual(before);
  });

  it("counts again when a copy was written and when it is learned how a session was started", async () => {
    const counting = start();
    await counting.idle();
    counted = [];
    copied.set("a", "a2");
    write("a");
    await counting.idle();
    sessionsChanged();
    expect(counted).toEqual(["a"]);
    jobs.set("b", "Morning");
    sessionsChanged();
    await counting.idle();
    sessionsChanged();
    await counting.idle();
    expect(counted).toEqual(["a", "b"]);
  });

  it("tries a copy that cannot be counted once in a run and so many times in all, until it changes", async () => {
    count = (id) => (id === "b" ? Promise.reject(new Error("its bytes are at fault")) : Promise.resolve());
    let counting = start();
    await counting.idle();
    expect([counting.failed("b"), counting.of("b"), counting.failed("a")]).toEqual([true, undefined, false]);
    expect(logged).toEqual(["analysis: the facts of session b could not be counted: its bytes are at fault"]);
    for (let run = 1; run < TRIES; run += 1) {
      await restart();
      expect(counted).toEqual(["b"]);
    }
    counting = await restart();
    expect(counted).toEqual([]);
    expect(counting.failed("b")).toBe(true);
    copied.set("b", "b2");
    count = () => Promise.resolve();
    write("b");
    await counting.idle();
    expect([counted, counting.failed("b"), counting.of("b")?.subAgents]).toEqual([["b"], false, 1]);
  });

  it("counts first what became Done, without a pause, and not again what is counted", async () => {
    let go = (): void => undefined;
    count = (id) => (id === "c" ? new Promise((resolve) => (go = resolve)) : Promise.resolve());
    const counting = start();
    await expect.poll(() => counted).toEqual(["c"]);
    counting.soon("a");
    go();
    await counting.idle();
    expect(counted).toEqual(["c", "a", "b"]);
    counting.soon("a");
    await counting.idle();
    expect(counted).toHaveLength(3);
  });

  it("tries again when the user says so, and tells of each session it is through with", async () => {
    count = (id) => (id === "b" ? Promise.reject(new Error("at fault")) : Promise.resolve());
    const counting = start();
    let told = 0;
    counting.onChange(() => (told += 1));
    await counting.idle();
    expect(told).toBe(3);
    expect(counting.retry("a")).toBe(false);
    count = () => Promise.resolve();
    expect(counting.retry("b")).toBe(true);
    await counting.idle();
    expect([counted, counting.failed("b"), counting.retry("b"), told]).toEqual([["c", "b", "a", "b"], false, false, 4]);
  });

  it("gives up a session that ended the backend itself so many times", async () => {
    factsStore(analysisDatabase(folder)).setTries("b", sourceOf(copyOf("b"), startedBy("b")), TRIES, new Date());
    const counting = start();
    await counting.idle();
    expect([counted, counting.failed("b")]).toEqual([["c", "a"], true]);
    expect(factsStore(analysisDatabase(folder)).tries("b", sourceOf(copyOf("b"), startedBy("b")))).toEqual({ count: TRIES, failure: "the app ended while it counted them", failed: true });
  });

  it("stops in the middle of a session, which is no try", async () => {
    count = () => new Promise((_, stop) => ending.signal.addEventListener("abort", () => stop(new Error("stopped"))));
    for (let run = 0; run <= TRIES; run += 1) {
      counted = [];
      const counting = start();
      await expect.poll(() => counted).toEqual(["c"]);
      ending.abort();
      await counting.ended;
    }
    expect(logged).toEqual([]);
  });

  it("goes on without the database", async () => {
    await writeFile(join(folder, DATABASE_FILE), "Not a database, whatever its name says");
    const facts = { endedAt: null, time: {}, activity: [], compactions: [], subAgents: [] } as unknown as SessionFacts;
    ending = new AbortController();
    const counting = startCounting({
      analysis: { facts: () => Promise.resolve(facts) },
      copies: { get: (id) => Promise.resolve(copyOf(id)), glance: () => Promise.resolve({ known: [copyOf("a")], unsure: ["b"] }), onWrite: () => () => undefined },
      database: analysisDatabase(folder),
      startedBy,
      onSessions: () => () => undefined,
      lastActive: () => null,
      ready: Promise.resolve(),
      signal: ending.signal,
      now: () => new Date(),
      log: (line) => logged.push(line),
    });
    running.push(counting);
    await counting.idle();
    expect([counting.of("a"), counting.of("b"), logged]).toMatchObject([{ compactions: 0 }, { compactions: 0 }, []]);
  });

  it("ends the reading of a copy at its next bytes", async () => {
    const stop = new AbortController();
    const got: string[] = [];
    const copies = endingWith(
      {
        read: async (_id: string, onFile: (file: never, content: AsyncIterable<Buffer>) => Promise<void>) => {
          await onFile(undefined as never, (async function* () {
            yield Buffer.from("one");
            await Promise.resolve();
            yield Buffer.from("two");
          })());
          return true;
        },
      },
      stop.signal,
    );
    const reading = copies.read("a", async (_file, content) => {
      for await (const chunk of content) {
        got.push(chunk.toString());
        stop.abort();
      }
    });
    await expect(reading).rejects.toThrow(/abort/);
    expect(got).toEqual(["one"]);
  });
});
