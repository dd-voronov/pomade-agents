// Removes the originals of one session from its agent's folder, once its copy is sure to hold them: the one place in the app
// that deletes what an agent wrote. Every doubt leaves the session whole.
//
// 1. What is on disk is listed: the session's transcript, and for Claude Code everything in the folder beside it, for Codex its
//    sub-agents' transcripts. Each must be a plain file with one name, at that very place inside the agent's own sessions
//    folder with symlinks resolved, in the copy, and not written lately.
// 2. The copy is read from the disk to its end, each file against its hash; then each original, against the same hash.
// 3. The copy is brought to the disk and the removal is written down; then all is listed once more and must be as it was.
// 4. The files go one by one, each looked at right before. **The transcript goes first**: from then on the app
//    reads the session from its copy and a resume puts back whatever is missing, so a stop anywhere in between loses nothing.
//    When something changed after all, the files already gone are put back from the copy.
// 5. The folders of the session that are empty go; the project's folder and Codex's folders by date stay.

import { constants } from "node:fs";
import { lstat, open, readdir, realpath, rmdir, unlink } from "node:fs/promises";
import { join, relative, sep } from "node:path";

import type { LeftReason } from "../../shared/session-settings.ts";
import { DamagedCopyError, fileBytes, hashOf, isInnerPath, isMissing, message, type CopiedFile } from "../copies/copy-file.ts";
import type { HeldCopy } from "../copies/copy-store.ts";
import type { StoreRoot } from "../stores/roots.ts";

/** Why a session is left whole. */
export interface Left {
  reason: LeftReason;
  detail: string;
}

export type Removal = { removed: true; files: number; bytes: number } | ({ removed: false } & Left);

/** The two calls that take something away. */
export interface Disk {
  unlink(path: string): Promise<void>;
  rmdir(path: string): Promise<void>;
}

export interface RemovalOptions {
  copy: HeldCopy;
  /** The agent's own sessions folder the session is in. */
  root: StoreRoot;
  /** The session's transcript, absolute. */
  transcript: string;
  /** Codex: its sub-agents' transcripts, absolute. */
  subAgents: readonly string[];
  /** The transcript is gone already, and this is the rest of a removal that was cut short. */
  rest: boolean;
  /** A file written later than this is too new, ms. */
  quietSince: number;
  /** Why the session must stay as it is now; `null`: nothing speaks against going on. */
  held: () => Left | null;
  /** Called before the first file goes, with what will. */
  begin: (files: number, bytes: number) => Promise<void>;
  disk?: Disk;
}

const TRANSCRIPT = ".jsonl";

class LeftError extends Error {
  readonly left: Left;
  constructor(left: Left) {
    super(left.detail);
    this.left = left;
  }
}

const leave = (reason: LeftReason, detail: string): never => {
  throw new LeftError({ reason, detail });
};

interface Listed {
  /** The transcript first, when it is there. */
  files: string[];
  /** The session's own folders, each before those in it. */
  folders: string[];
}

/** A file as it is at one moment: another one, or the same one written or renamed since, differs. */
const markOf = async (path: string): Promise<{ mark: string; plain: boolean; names: number; writtenAt: number } | null> => {
  try {
    const { dev, ino, size, mode, nlink, mtimeNs, ctimeNs, ...info } = await lstat(path, { bigint: true });
    const plain = (mode & BigInt(constants.S_IFMT)) === BigInt(constants.S_IFREG);
    return { mark: [dev, ino, size, mode, nlink, mtimeNs, ctimeNs].join(" "), plain, names: Number(nlink), writtenAt: Number(info.mtimeMs) };
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
};

/** Everything of the session that is on disk; whatever is neither a folder nor a plain file leaves it whole. */
async function listed({ root, transcript, subAgents }: Pick<RemovalOptions, "root" | "transcript" | "subAgents">): Promise<Listed> {
  const found: Listed = { files: [], folders: [] };
  const nameOf = (path: string): string => relative(root.path, path);
  const walk = async (folder: string): Promise<void> => {
    found.folders.push(folder);
    for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) found.files.push(path);
      else leave("unfamiliar", `${nameOf(path)} is a symlink or no plain file.`);
    }
  };
  for (const path of root.provider === "codex" ? [transcript, ...subAgents] : [transcript]) if ((await markOf(path)) !== null) found.files.push(path);
  if (root.provider === "claude-code") {
    const folder = transcript.slice(0, -TRANSCRIPT.length);
    const own = await lstat(folder).catch((err: unknown) => {
      if (isMissing(err)) return null;
      throw err;
    });
    if (own !== null && !own.isDirectory()) leave("unfamiliar", `${nameOf(folder)} is no folder.`);
    if (own !== null) await walk(folder);
  }
  return found;
}

/** What a file holds, read without following a symlink. */
async function contentHash(path: string): Promise<string> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    return await hashOf(fileBytes(handle));
  } finally {
    await handle.close();
  }
}

const inFolder = (path: string, folder: string): boolean => path.startsWith(folder + sep) && isInnerPath(relative(folder, path).split(sep).join("/"));

/** `disk`, held to the files and folders of one session: anything else is a mistake of this app, and nothing happens. */
function within(disk: Disk, root: StoreRoot, { files, folders }: Listed): Disk {
  const allowed = (path: string, among: readonly string[]): void => {
    if (root.added || !among.includes(path) || !inFolder(path, root.path)) throw new Error(`${path} is not the session's to remove`);
  };
  return {
    async unlink(path) {
      allowed(path, files);
      await disk.unlink(path);
    },
    async rmdir(path) {
      allowed(path, folders);
      await disk.rmdir(path);
    },
  };
}

export async function removeOriginals(options: RemovalOptions): Promise<Removal> {
  const { copy, root, transcript, quietSince, held, begin } = options;
  const { facts } = copy;
  const pathIn = (path: string): string => relative(root.path, path).split(sep).join("/");
  const goOn = (): void => {
    const why = held();
    if (why !== null) leave(why.reason, why.detail);
  };
  const removed: string[] = [];
  try {
    goOn();
    if (root.added || facts.added || facts.folder !== root.path || facts.transcript !== pathIn(transcript) || !transcript.endsWith(TRANSCRIPT) || !inFolder(transcript, root.path)) {
      leave("two-places", "Its copy was made from another folder.");
    }
    const inCopy = new Map<string, CopiedFile>(facts.files.map((file) => [file.path, file]));

    const first = await listed(options);
    if (first.files.includes(transcript) === options.rest) leave("changed", options.rest ? "Its transcript is there again." : "Its transcript went away while the session was checked.");
    const realRoot = await realpath(root.path);
    const marks = new Map<string, string>();
    let bytes = 0;
    for (const path of first.files) {
      const name = pathIn(path);
      if (!inFolder(path, root.path)) leave("unfamiliar", `${path} is outside the agent’s sessions folder.`);
      const now = await markOf(path);
      if (now === null) return { removed: false, reason: "changed", detail: `${name} went away while the session was checked.` };
      if (!now.plain) leave("unfamiliar", `${name} is a symlink or no plain file.`);
      if (now.names !== 1) leave("unfamiliar", `${name} has a second name somewhere on the disk (a hard link).`);
      if ((await realpath(path)) !== join(realRoot, name)) leave("unfamiliar", `${name} is behind a symlink.`);
      const copied = inCopy.get(name);
      if (copied === undefined) return { removed: false, reason: "not-in-copy", detail: `${name} is not in the copy.` };
      if (now.writtenAt > quietSince) leave("recent", `${name} was written in the last day.`);
      marks.set(path, now.mark);
      bytes += copied.size;
    }

    try {
      for await (const { content } of copy.files()) for await (const _ of content) goOn();
    } catch (err) {
      if (!(err instanceof DamagedCopyError)) throw err;
      leave("copy-unreadable", `${message(err)}.`);
    }
    for (const path of first.files) {
      goOn();
      if ((await contentHash(path)) !== inCopy.get(pathIn(path))?.sha256) leave("differs", `${pathIn(path)} is not what its copy holds.`);
    }

    const same = async (path: string): Promise<void> => {
      if ((await markOf(path))?.mark !== marks.get(path)) leave("changed", `${pathIn(path)} changed while the session was checked.`);
    };
    await copy.settle();
    await begin(first.files.length, bytes);
    const again = await listed(options);
    if (JSON.stringify(again) !== JSON.stringify(first)) leave("changed", "Its files changed while the session was checked.");
    for (const path of first.files) await same(path);

    const disk = within(options.disk ?? { unlink, rmdir }, root, first);
    for (const path of first.files) {
      goOn();
      await same(path);
      await disk.unlink(path);
      removed.push(pathIn(path));
    }
    const late = (await listed(options)).files;
    if (late.length > 0) leave("changed", `${pathIn(late[0] ?? "")} was written while the session was archived.`);
    for (const folder of first.folders.toReversed()) await disk.rmdir(folder).catch(() => undefined);
    return { removed: true, files: first.files.length, bytes };
  } catch (err) {
    const left: Left = err instanceof LeftError ? err.left : { reason: "not-removed", detail: `${message(err)}.` };
    if (removed.length === 0) return { removed: false, ...left };
    try {
      await copy.putBack(new Set(removed));
    } catch (undo) {
      throw new Error(`${left.detail} What was removed could not be put back (${message(undo)}); its copy is whole, and a resume puts it back.`, { cause: undo });
    }
    return { removed: false, ...left };
  }
}
