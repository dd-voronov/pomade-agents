// One session's copy on disk: `<id>.tar.gz`, every file of the session as it was read, and beside it
// `<id>.json`, what the copy holds, so nobody unpacks a copy to know it.
//
// - **The archive stands alone.** Its first entry, `copy.json`, says whose copy it is and where its files
//   belong; the others are the files, the session's transcript first. The `.json` beside it only repeats that, with each file's
//   hash and the archive's own size and time: when those do not fit the archive (a stop between the two
//   writes, a lost file), it is made again from the archive.
// - **Checked before it counts.** An archive is written under a temporary name, brought to the disk, unpacked and compared
//   with the hashes of what was read, then renamed into place. Whatever fails before that leaves the
//   copy before it as it was.
// - **Private.** Transcripts hold live secrets: folders are 0700, files 0600, and the store's `.gitignore`
//   keeps all of it out of git.

import { createHash, randomBytes, type Hash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { chmod, mkdir, open, readFile, readdir, rename, stat, unlink, writeFile, type FileHandle } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";

import { isSessionProvider, type SessionProvider } from "../../shared/sessions.ts";
import { isRecordId } from "../sessions/rules.ts";
import { TAR_END, TarError, packFile, unpackFiles, type TarFile } from "./tar.ts";

const ARCHIVE = ".tar.gz";
const FACTS = ".json";
/** The archive's first entry. */
const ABOUT = "copy.json";
const FORMAT = 1;
const CHUNK_BYTES = 256 * 1024;
/** The most `copy.json` may take: some hundred bytes for each of a session's files. */
const MAX_ABOUT_BYTES = 64 * 1024 * 1024;

/** Whose copy it is, and where its files belong. */
export interface CopyOf {
  id: string;
  provider: SessionProvider;
  /** The sessions folder the files are in (`~/.claude/projects`, `~/.codex/sessions`), absolute. */
  folder: string;
  /** The session's transcript, relative to `folder`. */
  transcript: string;
  /** The user added the folder to those transcripts are taken from: no agent looks there. */
  added?: true;
}

/** Just that of something that says more. */
export const ofOnly = ({ id, provider, folder, transcript, added }: CopyOf): CopyOf => ({ id, provider, folder, transcript, ...(added ? { added } : {}) });

export interface CopiedFile {
  /** Relative to `folder`. */
  path: string;
  size: number;
  /** When the original was last written, by its modified time: a file put back, whose time is new, keeps the one it had. */
  mtimeMs: number;
  sha256: string;
}

/** What a copy holds. */
export interface CopyFacts extends CopyOf {
  /** When it was written, ISO 8601. */
  copiedAt: string;
  /** The session's transcript first. */
  files: CopiedFile[];
  /** The compressed file. */
  archive: { size: number; mtimeMs: number };
}

/** A file to put into a copy. */
export interface FileSource {
  path: string;
  size: number;
  mtimeMs: number;
  /** Exactly `size` bytes; each call reads them anew. */
  content(): AsyncIterable<Buffer>;
}

/** The archive cannot be read as a copy. */
export class DamagedCopyError extends Error {}

export const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Whether a missing file or folder is what went wrong. */
export const isMissing = (err: unknown): boolean => ["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "");

export const archivePath = (store: string, id: string): string => join(store, id + ARCHIVE);
const factsPath = (store: string, id: string): string => join(store, id + FACTS);

/** A path that stays inside the folder it is relative to. */
export function isInnerPath(path: string): boolean {
  return path !== "" && !isAbsolute(path) && !path.includes("\0") && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

// ── Temporary files ────────────────────────────────────────────────────────

const TEMPORARY_RE = /^\.pomade-agents-copy\.(\d+)\.[0-9a-f]+\.tmp$/;

/** A name for a file that is not whole yet; it names the process that writes it. */
export const temporaryName = (): string => `.pomade-agents-copy.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Remove from `folder` the temporary files a process that ended left there. */
export async function sweepTemporary(folder: string): Promise<void> {
  const names = await readdir(folder).catch(() => []);
  for (const name of names) {
    const pid = TEMPORARY_RE.exec(name)?.[1];
    if (pid !== undefined && !isRunning(Number(pid))) await unlink(join(folder, name)).catch(() => undefined);
  }
}

// ── Reading ────────────────────────────────────────────────────────────────

/** An open file's bytes from its start: to its end, or the first `size`, which it then must hold. The file stays open. */
export async function* fileBytes(handle: FileHandle, size?: number): AsyncGenerator<Buffer> {
  let position = 0;
  while (size === undefined || position < size) {
    // A buffer of its own for each piece: whoever takes it may still hold the one before.
    const piece = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, (size ?? Infinity) - position));
    const { bytesRead } = await handle.read(piece, 0, piece.length, position);
    if (bytesRead === 0) {
      if (size === undefined) return;
      throw new Error("it became shorter while it was read");
    }
    position += bytesRead;
    yield piece.subarray(0, bytesRead);
  }
}

/** An open gzip file's content. */
async function* gunzippedFrom(handle: FileHandle): AsyncGenerator<Buffer> {
  const raw = Readable.from(fileBytes(handle));
  const gunzip = createGunzip({ chunkSize: CHUNK_BYTES });
  raw.once("error", (err) => gunzip.destroy(err));
  raw.pipe(gunzip);
  try {
    yield* gunzip as AsyncIterable<Buffer>;
  } finally {
    raw.destroy();
    gunzip.destroy();
  }
}

/** A gzip file's content. */
export async function* gunzipped(path: string): AsyncGenerator<Buffer> {
  const handle = await open(path, "r");
  try {
    yield* gunzippedFrom(handle);
  } finally {
    await handle.close();
  }
}

/** `chunks` as they are, `hash` fed with them. */
export async function* hashing(chunks: AsyncIterable<Buffer>, hash: Hash): AsyncGenerator<Buffer> {
  for await (const chunk of chunks) {
    hash.update(chunk);
    yield chunk;
  }
}

export async function hashOf(chunks: AsyncIterable<Buffer>): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of chunks) hash.update(chunk);
  return hash.digest("hex");
}

interface About extends CopyOf {
  copiedAt: string;
  files: Omit<CopiedFile, "sha256">[];
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isSize = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function isAbout(value: unknown, id: string): value is About {
  if (!isObject(value) || value.format !== FORMAT || value.id !== id || !isSessionProvider(value.provider)) return false;
  const { folder, transcript, copiedAt, files, added } = value;
  if (added !== undefined && added !== true) return false;
  if (typeof folder !== "string" || !isAbsolute(folder) || typeof transcript !== "string" || typeof copiedAt !== "string" || !Array.isArray(files)) return false;
  const sound = files.every((f: unknown) => isObject(f) && typeof f.path === "string" && isInnerPath(f.path) && isSize(f.size) && typeof f.mtimeMs === "number");
  return sound && (files[0] as CopiedFile | undefined)?.path === transcript;
}

function isFacts(value: unknown, id: string): value is CopyFacts {
  if (!isAbout(value, id)) return false;
  const { archive, files } = value as unknown as Record<string, unknown>;
  return isObject(archive) && isSize(archive.size) && typeof archive.mtimeMs === "number" && (files as Record<string, unknown>[]).every((f) => typeof f.sha256 === "string");
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** An error of reading an archive: `DamagedCopyError` when its bytes are at fault, else as it is. */
function readingError(id: string, err: unknown): unknown {
  const code = (err as NodeJS.ErrnoException).code ?? "";
  return err instanceof TarError || code.startsWith("Z_") ? new DamagedCopyError(`the copy of ${id} is damaged: ${message(err)}`) : err;
}

async function* fromCopy(id: string, content: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
  try {
    yield* content;
  } catch (err) {
    throw readingError(id, err);
  }
}

/** What `copy.json` says and the files after it; each `content` is to be read before the next file. */
async function* unpack(id: string, bytes: AsyncIterable<Buffer>): AsyncGenerator<{ about: About; index: number; file: TarFile; content: AsyncGenerator<Buffer> }> {
  let about: About | null = null;
  let index = 0;
  try {
    for await (const { file, content } of unpackFiles(bytes)) {
      if (about === null) {
        if (file.path !== ABOUT || file.size > MAX_ABOUT_BYTES) throw new DamagedCopyError(`the copy of ${id} does not say whose it is`);
        const pieces: Buffer[] = [];
        for await (const piece of content) pieces.push(piece);
        const value = parseJson(Buffer.concat(pieces).toString("utf8"));
        if (!isAbout(value, id)) throw new DamagedCopyError(`the copy of ${id} does not say whose it is`);
        about = value;
        continue;
      }
      const expected = about.files[index];
      if (expected?.path !== file.path || expected.size !== file.size) throw new DamagedCopyError(`the copy of ${id} holds other files than it says`);
      yield { about, index, file, content: fromCopy(id, content) };
      index += 1;
    }
  } catch (err) {
    throw readingError(id, err);
  }
  if (about === null || index !== about.files.length) throw new DamagedCopyError(`the copy of ${id} holds fewer files than it says`);
}

/** What an archive holds, found by unpacking it. */
async function factsFromArchive(id: string, bytes: AsyncIterable<Buffer>, archive: CopyFacts["archive"]): Promise<CopyFacts> {
  let facts: CopyFacts | null = null;
  for await (const { about, index, content } of unpack(id, bytes)) {
    facts ??= { ...ofOnly(about), copiedAt: about.copiedAt, files: [], archive };
    const { path, size, mtimeMs } = about.files[index] as About["files"][number];
    facts.files.push({ path, size, mtimeMs, sha256: await hashOf(content) });
  }
  if (facts === null) throw new DamagedCopyError(`the copy of ${id} holds no files`);
  return facts;
}

export interface OpenCopy {
  facts: CopyFacts;
  /** The files, each with its content, to be read before the next one. A file that is not what was copied throws
   *  `DamagedCopyError` at its end. */
  files(): AsyncGenerator<{ file: CopiedFile; content: AsyncGenerator<Buffer> }>;
}

/** What the `.json` beside an archive of `archive`'s size and time says; `null` when it is missing or not that archive's. */
async function factsBeside(store: string, id: string, archive: CopyFacts["archive"]): Promise<CopyFacts | null> {
  const written = parseJson(await readFile(factsPath(store, id), "utf8").catch(() => ""));
  if (!isFacts(written, id) || written.archive.size !== archive.size || written.archive.mtimeMs !== archive.mtimeMs) return null;
  const { copiedAt, files } = written;
  return { ...ofOnly(written), copiedAt, files, archive };
}

/** What a session's copy holds, without unpacking it: `null` when only that would tell. */
export async function quickFacts(store: string, id: string): Promise<CopyFacts | null> {
  try {
    const { size, mtimeMs } = await stat(archivePath(store, id));
    return await factsBeside(store, id, { size, mtimeMs });
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

/** Give `use` the copy of a session, held open: another copy renamed over it meanwhile changes nothing. `null`: there is none. */
export async function withCopy<T>(store: string, id: string, use: (copy: OpenCopy | null) => Promise<T>): Promise<T> {
  if (!isRecordId(id)) return use(null);
  const path = archivePath(store, id);
  let handle;
  try {
    handle = await open(path, "r");
  } catch (err) {
    if (isMissing(err)) return use(null);
    throw err;
  }
  try {
    const { size, mtimeMs } = await handle.stat();
    let facts = await factsBeside(store, id, { size, mtimeMs });
    if (facts === null) {
      facts = await factsFromArchive(id, gunzippedFrom(handle), { size, mtimeMs });
      await writeFacts(store, facts);
    }
    return await use({
      facts,
      async *files() {
        for await (const { index, content } of unpack(id, gunzippedFrom(handle))) {
          const file = facts.files[index];
          if (file === undefined) throw new DamagedCopyError(`the copy of ${id} holds other files than it says`);
          const hash = createHash("sha256");
          yield {
            file,
            content: (async function* () {
              yield* hashing(content, hash);
              if (hash.digest("hex") !== file.sha256) throw new DamagedCopyError(`${file.path} in the copy of ${id} is not what was copied`);
            })(),
          };
        }
      },
    });
  } finally {
    await handle.close();
  }
}

/** The ids of the sessions `store` holds a copy of. */
export async function copiedIds(store: string): Promise<string[]> {
  let names;
  try {
    names = await readdir(store);
  } catch (err) {
    if (isMissing(err)) return [];
    throw err;
  }
  return names.flatMap((name) => (name.endsWith(ARCHIVE) && isRecordId(name.slice(0, -ARCHIVE.length)) ? [name.slice(0, -ARCHIVE.length)] : [])).sort();
}

// ── Writing ────────────────────────────────────────────────────────────────

/** The store's folder, private and out of git. */
export async function prepareStore(store: string): Promise<void> {
  await mkdir(store, { recursive: true, mode: 0o700 });
  await chmod(store, 0o700);
  const ignore = join(store, ".gitignore");
  if ((await readFile(ignore, "utf8").catch(() => null)) !== "*\n") await writeFile(ignore, "*\n", { mode: 0o600 });
}

async function writeFacts(store: string, facts: CopyFacts): Promise<void> {
  const tmp = join(store, temporaryName());
  try {
    await writeFile(tmp, JSON.stringify({ format: FORMAT, ...facts }), { mode: 0o600 });
    await rename(tmp, factsPath(store, facts.id));
  } catch (err) {
    await unlink(tmp).catch(() => undefined);
    throw err;
  }
}

/** Move a copy that cannot be read out of the way of the next one. It is kept: it may still hold something. */
export async function setAside(store: string, id: string, now: Date): Promise<string> {
  const aside = `${archivePath(store, id)}.damaged-${now.toISOString().replace(/[:.]/g, "-")}`;
  await rename(archivePath(store, id), aside);
  return aside;
}

/**
 * Write the copy of a session and put it in the place of the one before it. `files`, the session's transcript first, are taken in
 * the order they are asked for: each file's content is read once, before the next one's.
 */
export async function writeCopy(store: string, of: CopyOf, files: readonly Omit<FileSource, "content">[], contents: AsyncIterable<AsyncIterable<Buffer>>, now: Date, signal: AbortSignal): Promise<CopyFacts> {
  await prepareStore(store);
  const { id } = of;
  const copiedAt = now.toISOString();
  const about: About = { ...ofOnly(of), copiedAt, files: files.map(({ path, size, mtimeMs }) => ({ path, size, mtimeMs })) };
  if (!isAbout({ format: FORMAT, ...about }, id) || !isRecordId(id)) throw new Error(`${id} cannot be copied: its files are not where a session's are`);
  const read: string[] = [];

  async function* archive(): AsyncGenerator<Buffer> {
    const text = Buffer.from(JSON.stringify({ format: FORMAT, ...about }));
    yield* packFile({ path: ABOUT, size: text.length, mtimeMs: now.getTime() }, Readable.from([text]));
    let index = 0;
    for await (const content of contents) {
      const file = about.files[index];
      if (file === undefined) break;
      const hash = createHash("sha256");
      yield* packFile(file, hashing(content, hash));
      read.push(hash.digest("hex"));
      index += 1;
    }
    if (index !== about.files.length) throw new Error(`${id}: ${index} of ${about.files.length} files were read`);
    yield TAR_END;
  }

  const tmp = join(store, temporaryName());
  try {
    await pipeline(archive(), createGzip({ chunkSize: CHUNK_BYTES }), createWriteStream(tmp, { flags: "wx", mode: 0o600, flush: true }), { signal });
    const { size, mtimeMs } = await stat(tmp);
    const written = await factsFromArchive(id, abortable(gunzipped(tmp), signal), { size, mtimeMs }).catch((err: unknown) => {
      // Not to be taken for damage of the copy that is there.
      throw err instanceof DamagedCopyError ? new Error(`the new copy cannot be read back: ${err.message}`) : err;
    });
    const facts: CopyFacts = { ...about, files: about.files.map((file, i) => ({ ...file, sha256: read[i] ?? "" })), archive: { size, mtimeMs } };
    if (JSON.stringify(written.files) !== JSON.stringify(facts.files)) throw new Error(`the copy of ${id} did not come out as it was read`);
    signal.throwIfAborted();
    await rename(tmp, archivePath(store, id));
    await writeFacts(store, facts);
    return facts;
  } catch (err) {
    await unlink(tmp).catch(() => undefined);
    throw err;
  }
}

async function* abortable(chunks: AsyncIterable<Buffer>, signal: AbortSignal): AsyncGenerator<Buffer> {
  for await (const chunk of chunks) {
    signal.throwIfAborted();
    yield chunk;
  }
}
