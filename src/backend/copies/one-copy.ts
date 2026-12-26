// Sees to it that a session has one copy, in its agent's folder, and that nothing a copy holds is lost on the way there.
//
// - **A copy moves** by a second name in the new folder; only then does it leave the old one. So it is in one of the two at every
//   moment, and a stop in between leaves both names, of one file: the next pass takes the old one away.
// - **Two copies become one.** Two processes on one workspace that do not agree on a session's agent, or a sync, can leave two that differ. The
//   one of an agent's own folder before one of a folder the user added, then the one with the longer transcript, then the later, takes
//   in the files only the other has, and the other's transcripts that go on where its own end. The other is removed when the
//   one then holds all of it. When it does not, because the two hold different things under one name, it stays beside its place as
//   `<id>.tar.gz.other-<time>-<random>`.
// - **No lock.** Another process may do the same, or the opposite, at any moment: every step is made for the very files that were looked
//   at, and when they are others by then, all is looked at again. A copy is only removed while the one that stands for it is seen in
//   its place (`takeAway`).

import { createHash } from "node:crypto";
import { dirname } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

import type { AgentFolders, Place } from "./agent-folders.ts";
import {
  CopyChangedError,
  DamagedCopyError,
  linkCopy,
  message,
  ofOnly,
  recall,
  setAside,
  takeAway,
  withCopy,
  writeCopy,
  type CopiedFile,
  type CopyFacts,
  type CopyOf,
  type OpenCopy,
} from "./copy-file.ts";

/** How often all is looked at again before it is given up. */
const PASSES = 20;
const PASS_MS = 5;

export const isTranscript = (path: string): boolean => path.endsWith(".jsonl");

/** Files of the session at the place `from`, by the paths they have at the place `to`: Claude Code's all move with the
 *  session's project folder. */
export function moved<T extends { path: string }>(files: readonly T[], from: CopyOf, to: CopyOf): T[] {
  const [project, next] = [dirname(from.transcript), dirname(to.transcript)];
  return files.map((file) => {
    if (file.path === from.transcript) return { ...file, path: to.transcript };
    return to.provider === "claude-code" && file.path.startsWith(`${project}/`) ? { ...file, path: next + file.path.slice(project.length) } : file;
  });
}

/** Orders copies of one session, the one to go by first. */
export const byWorth = (a: CopyFacts, b: CopyFacts): number =>
  Number(a.added ?? false) - Number(b.added ?? false) || (b.files[0]?.size ?? 0) - (a.files[0]?.size ?? 0) || b.copiedAt.localeCompare(a.copiedAt);

export const samePlaces = (a: readonly Place[], b: readonly Place[]): boolean => a.length === b.length && a.every(({ folder, mark }, i) => b[i]?.folder === folder && b[i].mark === mark);

/** Which of the files of `copy` named in `starts` begin with the file given for them there. */
async function beginWith(copy: OpenCopy, starts: ReadonlyMap<string, CopiedFile>): Promise<Set<string>> {
  const found = new Set<string>();
  if (starts.size === 0) return found;
  for await (const { file, content } of copy.files()) {
    const start = starts.get(file.path);
    if (start === undefined) continue;
    const hash = createHash("sha256");
    let left = start.size;
    for await (const chunk of content) {
      hash.update(chunk.subarray(0, left));
      left -= Math.min(left, chunk.length);
    }
    if (hash.digest("hex") === start.sha256) found.add(file.path);
  }
  return found;
}

/** What `other` has that `base` does not: `adds`, files to take in, by their paths in `base`, each with its path in `other`; `unlike`, whether there
 *  is more, of which only one of the two can have its name. */
async function compare(base: OpenCopy, other: OpenCopy): Promise<{ adds: Map<string, { file: CopiedFile; from: string }>; unlike: boolean }> {
  const inBase = new Map(base.facts.files.map((file) => [file.path, file]));
  const adds = new Map<string, { file: CopiedFile; from: string }>();
  const [shorter, longer] = [new Map<string, CopiedFile>(), new Map<string, { file: CopiedFile; start: CopiedFile }>()];
  let unlike = false;
  for (const [i, file] of moved(other.facts.files, other.facts, base.facts).entries()) {
    const known = inBase.get(file.path);
    const from = other.facts.files[i]?.path ?? file.path;
    if (known === undefined) adds.set(file.path, { file, from });
    else if (known.sha256 === file.sha256) continue;
    else if (!isTranscript(file.path) || known.size === file.size) unlike = true;
    else if (known.size > file.size) shorter.set(file.path, file);
    else longer.set(from, { file, start: known });
  }
  if ((await beginWith(base, shorter)).size < shorter.size) unlike = true;
  const goOn = await beginWith(other, new Map([...longer].map(([from, { start }]) => [from, start])));
  for (const [from, { file }] of longer) {
    if (goOn.has(from)) adds.set(file.path, { file, from });
    else unlike = true;
  }
  return { adds, unlike };
}

/** One file of a copy. */
async function* contentOf(copy: OpenCopy, path: string): AsyncGenerator<Buffer> {
  for await (const { file, content } of copy.files()) {
    if (file.path !== path) continue;
    yield* content;
    return;
  }
}

export interface OneCopyOptions {
  folders: AgentFolders;
  now: () => Date;
  log: (line: string) => void;
  /** Called once the session's copy holds more than before. */
  changed: (id: string) => Promise<void>;
}

/** Make the copy of `id` one, in the folder of `agent`, and answer the folder, where the next copy belongs too when there is none.
 *  `agent` `null`: not known, so a copy stays where it is. */
export type OneCopy = (id: string, agent: string | null, signal: AbortSignal) => Promise<string>;

export function createOneCopy({ folders, now, log, changed }: OneCopyOptions): OneCopy {
  /** Read a copy to its end; false: it is damaged, and is aside now. */
  const isSound = async (id: string, { folder }: Place, signal: AbortSignal): Promise<boolean> => {
    try {
      await withCopy(folder, id, async (copy) => {
        if (copy !== null) for await (const { content } of copy.files()) for await (const _ of content) signal.throwIfAborted();
      });
      return true;
    } catch (err) {
      if (!(err instanceof DamagedCopyError)) throw err;
      log(`transcripts: ${message(err)}; it is kept as ${await setAside(folder, id, "damaged", now())}, and the session has another copy`);
      return false;
    }
  };

  /** A step from two copies towards one. */
  const join = async (id: string, all: readonly Place[], [first, second]: [Place, Place], home: string | null, signal: AbortSignal): Promise<void> => {
    if (first.mark === second.mark) {
      const [drop, keeper] = second.folder === home ? [first, second] : [second, first];
      return takeAway(drop.folder, id, drop.mark, keeper, await folders.pathFor(null), now());
    }
    for (const place of [first, second]) if (!(await isSound(id, place, signal))) return;
    await withCopy(first.folder, id, (one) =>
      withCopy(second.folder, id, async (two) => {
        if (one?.mark !== first.mark || two?.mark !== second.mark) return;
        const pair = [
          { copy: one, folder: first.folder },
          { copy: two, folder: second.folder },
        ].sort((a, b) => byWorth(a.copy.facts, b.copy.facts));
        const [base, other] = pair as [(typeof pair)[number], (typeof pair)[number]];
        const { adds, unlike } = await compare(base.copy, other.copy);
        if (adds.size > 0) {
          const known = new Set(base.copy.facts.files.map(({ path }) => path));
          const fresh = [...adds].filter(([path]) => !known.has(path));
          await writeCopy(
            base.folder,
            ofOnly(base.copy.facts),
            [...base.copy.facts.files.map((file) => adds.get(file.path)?.file ?? file), ...fresh.map(([, { file }]) => file)],
            (async function* () {
              for await (const { file, content } of base.copy.files()) {
                const instead = adds.get(file.path);
                yield instead === undefined ? content : contentOf(other.copy, instead.from);
              }
              for (const [, { from }] of fresh) yield contentOf(other.copy, from);
            })(),
            now(),
            signal,
            true,
            async () => samePlaces(await folders.find(id), all),
          );
          await changed(id);
        } else if (unlike) {
          log(`transcripts: ${id} had two copies that differ; the one the session does not go by is kept as ${await setAside(other.folder, id, "other", now())}`);
        } else await takeAway(other.folder, id, other.copy.mark, { folder: base.folder, mark: base.copy.mark }, await folders.pathFor(null), now());
      }),
    );
  };

  const onItsWay = async (id: string): Promise<boolean> => {
    let any = false;
    for (const folder of await folders.paths()) if (await recall(folder, await folders.pathFor(null), now(), id)) any = true;
    return any;
  };

  return async (id, agent, signal) => {
    for (let pass = 0; pass < PASSES; pass += 1) {
      signal.throwIfAborted();
      const places = await folders.find(id);
      const home = agent === null ? null : await folders.pathFor(agent);
      const [first, second] = places;
      try {
        if (first === undefined) {
          // Two processes that move one copy to and fro may both have it out of its place for a moment.
          if (!(await onItsWay(id))) return home ?? (await folders.pathFor(null));
          await wait(PASS_MS);
          continue;
        }
        if (second !== undefined) await join(id, places, [first, second], home, signal);
        else if (home === null || first.folder === home) return first.folder;
        else if (await linkCopy(first.folder, home, id)) await takeAway(first.folder, id, first.mark, { folder: home, mark: first.mark }, await folders.pathFor(null), now());
      } catch (err) {
        if (!(err instanceof CopyChangedError) && !isGone(err)) throw err;
      }
    }
    throw new CopyChangedError(`another process has to do with the copy of ${id}`);
  };
}

/** A file was moved by another process between a look and a step. */
const isGone = (err: unknown): boolean => (err as NodeJS.ErrnoException).code === "ENOENT";
