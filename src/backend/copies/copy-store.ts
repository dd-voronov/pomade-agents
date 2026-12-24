// The app's own copies of the sessions' transcripts, `<workspace>/Apps/pomade-agents/transcripts/`: one
// compressed file per session (`copy-file.ts`), kept when the original is gone.
//
// - **A copy never loses what it holds.** A file of the session that is gone from its place, and a transcript (`.jsonl`) that
//   is shorter than its copy, stay in the next copy as the last one held them.
// - **One copy per session.** When a session's transcript is found in another folder than its copy's, the copy follows it,
//   unless that transcript is shorter than the copied one.
// - **One write at a time per session** in this process; two processes each write a whole copy, and the last one stays.

import { createWriteStream } from "node:fs";
import { link, mkdir, stat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";

import {
  DamagedCopyError,
  copiedIds,
  isMissing,
  message,
  prepareStore,
  setAside,
  sweepTemporary,
  temporaryName,
  withCopy,
  writeCopy,
  type CopiedFile,
  type CopyFacts,
  type CopyOf,
  type FileSource,
} from "./copy-file.ts";
import type { Originals } from "./originals.ts";

/** What the store knows of a session's copy, without unpacking it. */
export interface TranscriptCopy extends CopyFacts {
  /** The session's transcript in its original place, absolute. */
  source: string;
  /** Whether it is there now. */
  sourceThere: boolean;
}

/** `kept`: there was nothing to add, because what is there now is shorter than the copy. */
export type WriteOutcome = "copied" | "unchanged" | "kept";

/** Which of the files offered go into the copy: `latest`, those that changed since they were copied; `missing`, only what the copy
 *  does not hold, or holds less of. */
export type Take = "latest" | "missing";

export interface PutBack {
  /** The files written, absolute. */
  written: string[];
  /** The files that were there already and stay as they are, absolute. */
  there: string[];
}

export interface CopyStore {
  readonly folder: string;
  /** Bring a session's copy up to date with `originals`. */
  write(originals: Originals, take: Take, signal: AbortSignal): Promise<WriteOutcome>;
  /** The copy of a session; `null`: none. */
  get(id: string): Promise<TranscriptCopy | null>;
  /** Every copy that can be read. */
  list(): Promise<TranscriptCopy[]>;
  /** Go through a copy's files, the session's transcript first, a file at a time; one `onFile` does not read is skipped. False: there is no copy. */
  read(id: string, onFile: (file: CopiedFile, content: AsyncIterable<Buffer>) => Promise<void>): Promise<boolean>;
  /** Write a session's files where they were, with the time of now; never over a file that is there. All of them or, when it fails, none. */
  putBack(id: string): Promise<PutBack>;
}

export interface CopyStoreOptions {
  folder: string;
  now: () => Date;
  log: (line: string) => void;
}

const isTranscript = (path: string): boolean => path.endsWith(".jsonl");

const exists = async (path: string): Promise<boolean> => {
  try {
    await stat(path);
    return true;
  } catch (err) {
    if (isMissing(err)) return false;
    throw err;
  }
};

/** Files of the session at the place `from`, by the paths they have at the place `to`: Claude Code's all move with the
 *  session's project folder. */
function moved<T extends { path: string }>(files: readonly T[], from: CopyOf, to: CopyOf): T[] {
  const [project, next] = [dirname(from.transcript), dirname(to.transcript)];
  return files.map((file) => {
    if (file.path === from.transcript) return { ...file, path: to.transcript };
    return to.provider === "claude-code" && file.path.startsWith(`${project}/`) ? { ...file, path: next + file.path.slice(project.length) } : file;
  });
}

interface Plan {
  /** Whose copy it is; where its files belong. */
  of: CopyOf;
  /** The files read anew. */
  fresh: FileSource[];
  /** By its number in the copy there is: a file taken over from it. */
  carried: Map<number, CopiedFile>;
}

/** What the next copy holds; a `WriteOutcome` when there is no need for one. */
function planCopy(held: CopyFacts | null, originals: Originals, take: Take): Plan | Exclude<WriteOutcome, "copied"> {
  if (held === null) return { of: originals.of, fresh: originals.files, carried: new Map() };
  const of = take === "missing" ? held : originals.of;
  const offered = moved(originals.files, originals.of, of);
  const copied = moved(held.files, held, of);
  const byPath = new Map(copied.map((file) => [file.path, file]));
  const shorter = ({ path, size }: FileSource): boolean => size < (byPath.get(path)?.size ?? 0);
  const elsewhere = held.folder !== of.folder || held.transcript !== of.transcript;
  if (elsewhere && offered.some((file) => file.path === of.transcript && shorter(file))) return "kept";

  const stays = (file: FileSource): boolean => {
    const known = byPath.get(file.path);
    if (known === undefined) return false;
    return take === "missing" ? file.size <= known.size : isTranscript(file.path) && shorter(file);
  };
  const fresh = offered.filter((file) => !stays(file));
  const news = fresh.some((file) => {
    const known = byPath.get(file.path);
    return known?.size !== file.size || known.mtimeMs !== file.mtimeMs;
  });
  if (!news && !elsewhere) return fresh.length < offered.length ? "kept" : "unchanged";
  const read = new Set(fresh.map((file) => file.path));
  return { of: { id: of.id, provider: of.provider, folder: of.folder, transcript: of.transcript }, fresh, carried: new Map([...copied.entries()].filter(([, file]) => !read.has(file.path))) };
}

export function openCopyStore({ folder, now, log }: CopyStoreOptions): CopyStore {
  /** What runs last for each session. */
  const busy = new Map<string, Promise<unknown>>();
  const alone = <T>(id: string, work: () => Promise<T>): Promise<T> => {
    const mine = (busy.get(id) ?? Promise.resolve()).catch(() => undefined).then(work);
    const settled = mine.catch(() => undefined).finally(() => {
      if (busy.get(id) === settled) busy.delete(id);
    });
    busy.set(id, settled);
    return mine;
  };

  let swept: Promise<void> | null = null;
  const prepare = async (): Promise<void> => {
    await prepareStore(folder);
    await (swept ??= sweepTemporary(folder));
  };

  const write = async (originals: Originals, take: Take, signal: AbortSignal): Promise<WriteOutcome> => {
    const { id } = originals.of;
    try {
      return await withCopy(folder, id, async (copy) => {
        const plan = planCopy(copy?.facts ?? null, originals, take);
        if (typeof plan === "string") return plan;
        const { of, fresh, carried } = plan;
        const first = fresh.filter((file) => file.path === of.transcript);
        const rest = fresh.filter((file) => file.path !== of.transcript);
        await writeCopy(
          folder,
          of,
          [...first, ...carried.values(), ...rest],
          (async function* () {
            for (const file of first) yield file.content();
            if (copy !== null && carried.size > 0) {
              let index = 0;
              for await (const { content } of copy.files()) if (carried.has(index++)) yield content;
            }
            for (const file of rest) yield file.content();
          })(),
          now(),
          signal,
        );
        return "copied";
      });
    } catch (err) {
      if (!(err instanceof DamagedCopyError)) throw err;
      log(`transcripts: ${err.message}; it is kept as ${await setAside(folder, id, now())} and a new one is made`);
      return write(originals, take, signal);
    }
  };

  const described = async (facts: CopyFacts): Promise<TranscriptCopy> => {
    const source = join(facts.folder, facts.transcript);
    return { ...facts, source, sourceThere: await exists(source) };
  };

  const get = (id: string): Promise<TranscriptCopy | null> => withCopy(folder, id, async (copy) => (copy === null ? null : described(copy.facts)));

  return {
    folder,
    get,

    write: (originals, take, signal) =>
      alone(originals.of.id, async () => {
        await prepare();
        return write(originals, take, signal);
      }),

    async list() {
      const copies: TranscriptCopy[] = [];
      for (const id of await copiedIds(folder)) {
        try {
          const copy = await get(id);
          if (copy !== null) copies.push(copy);
        } catch (err) {
          log(`transcripts: ${message(err)}`);
        }
      }
      return copies;
    },

    read: (id, onFile) =>
      withCopy(folder, id, async (copy) => {
        if (copy === null) return false;
        for await (const { file, content } of copy.files()) await onFile(file, content);
        return true;
      }),

    putBack: (id) =>
      alone(id, () =>
        withCopy(folder, id, async (copy) => {
          if (copy === null) throw new Error(`there is no copy of ${id}`);
          const { facts } = copy;
          // The agent's own folder is not made anew: without it nothing would read the session.
          if (!(await exists(dirname(facts.folder)))) throw new Error(`${dirname(facts.folder)}, where the session was, is gone`);
          const result: PutBack = { written: [], there: [] };
          const staged: { from: string; to: string }[] = [];
          const swept = new Set<string>();
          try {
            for await (const { file, content } of copy.files()) {
              const to = join(facts.folder, file.path);
              if (await exists(to)) {
                result.there.push(to);
                continue;
              }
              const into = dirname(to);
              await mkdir(into, { recursive: true, mode: 0o700 });
              if (!swept.has(into)) await sweepTemporary(into);
              swept.add(into);
              const from = join(into, temporaryName());
              staged.push({ from, to });
              await pipeline(content, createWriteStream(from, { flags: "wx", mode: 0o600, flush: true }));
            }
            // The transcript comes last: a session that shows is whole.
            for (const { from, to } of staged.toReversed()) {
              try {
                await link(from, to);
                result.written.push(to);
              } catch (err) {
                if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
                result.there.push(to);
              }
            }
            return result;
          } catch (err) {
            await Promise.all(result.written.map((path) => unlink(path).catch(() => undefined)));
            throw err;
          } finally {
            await Promise.all(staged.map(({ from }) => unlink(from).catch(() => undefined)));
          }
        }),
      ),
  };
}
