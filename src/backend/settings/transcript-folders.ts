// A folder the user wants transcripts taken from (ARCHITECTURE §2.2): whether it can be read, and whose transcripts it
// holds, told by what is in it, only looking.
//
// - Claude Code: `<any folder>/<session id>.jsonl`, the id a UUID, as `~/.claude/projects` has them.
// - Codex: `rollout-…-<session id>.jsonl`, up to `CODEX_DEPTH` folders down, as `~/.codex/sessions` has them.
//
// Every transcript belongs to one folder, so none is taken that is, is inside or holds one that is read already, nor one
// that has to do with the app's own copies. Folders are compared with symlinks resolved.

import { open, readdir, realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";

import type { SessionProvider } from "../../shared/sessions.ts";

const CLAUDE_FILE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/i;
const CODEX_FILE_RE = /^rollout-.*[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/;
/** `<year>/<month>/<day>/`. */
const CODEX_DEPTH = 3;
/** Entries looked at before a folder counts as one without transcripts: enough for years of sessions, and a whole disk ends soon. */
const LOOK_AT_MOST = 50_000;
/** The folders beside an agent's settings that hold its transcripts. */
const USUAL = ["projects", "sessions"];

export type TranscriptFolderCheck = { ok: true; provider: SessionProvider } | { ok: false; reason: string };

export interface KnownFolders {
  /** The folders read now, absolute, each as messages name it. */
  read: readonly { path: string; shown: string }[];
  /** The app's own copies, absolute. */
  copies: string | null;
}

const isInside = (child: string, parent: string): boolean => child === parent || child.startsWith(parent === sep ? sep : parent + sep);
const codeOf = (err: unknown): string => (err as NodeJS.ErrnoException).code ?? "";
const resolved = (path: string): Promise<string> => realpath(path).catch(() => path);
const NOT_READABLE = "The app may not read it.";

/** A transcript's first line is a JSON object. An empty file tells nothing. */
async function startsAsTranscript(path: string): Promise<boolean> {
  const handle = await open(path, "r");
  try {
    const first = Buffer.alloc(1);
    return (await handle.read(first, 0, 1, 0)).bytesRead === 1 && first[0] === 0x7b;
  } finally {
    await handle.close();
  }
}

/** Whose transcripts `folder` holds. A folder below it that cannot be read is passed over. */
export async function providersIn(folder: string): Promise<Set<SessionProvider>> {
  const found = new Set<SessionProvider>();
  let left = LOOK_AT_MOST;
  let folders = [folder];
  for (let depth = 0; depth <= CODEX_DEPTH && found.size < 2; depth += 1) {
    const next: string[] = [];
    for (const at of folders) {
      if (left <= 0 || found.size === 2) break;
      const entries = await readdir(at, { withFileTypes: true }).catch((err: unknown) => {
        if (at === folder) throw err;
        return [];
      });
      left -= entries.length;
      for (const entry of entries) {
        const path = join(at, entry.name);
        if (entry.isDirectory()) next.push(path);
        if (!entry.isFile()) continue;
        const provider = CODEX_FILE_RE.test(entry.name) ? "codex" : depth === 1 && CLAUDE_FILE_RE.test(entry.name) ? "claude-code" : null;
        if (provider !== null && !found.has(provider) && (await startsAsTranscript(path).catch(() => false))) found.add(provider);
      }
    }
    folders = next;
  }
  return found;
}

/** Whether transcripts can be taken from `folder` (absolute), and in whose format they are. */
export async function checkTranscriptFolder(folder: string, { read, copies }: KnownFolders): Promise<TranscriptFolderCheck> {
  const no = (reason: string): TranscriptFolderCheck => ({ ok: false, reason });
  let found;
  try {
    if (!(await stat(folder)).isDirectory()) return no("It is not a folder.");
    const real = await realpath(folder);
    if (copies !== null) {
      const own = await resolved(copies);
      if (isInside(real, own)) return no("It is where the app keeps its own copies.");
      if (isInside(own, real)) return no("It holds the app’s own copies of transcripts.");
    }
    for (const { path, shown } of read) {
      const known = await resolved(path);
      if (known === real) return no(`It is read already, as ${shown}.`);
      if (isInside(real, known)) return no(`It is inside ${shown}, which is read already.`);
      if (isInside(known, real)) return no(`It holds ${shown}, which is read already.`);
    }
    found = await providersIn(folder);
    if (found.size === 0) {
      for (const name of USUAL) {
        const below = await providersIn(join(folder, name)).catch(() => new Set());
        if (below.size === 1) return no(`Its transcripts are in its folder ${name}: add that one.`);
      }
    }
  } catch (err) {
    if (["ENOENT", "ENOTDIR"].includes(codeOf(err))) return no("There is no such folder.");
    if (["EACCES", "EPERM"].includes(codeOf(err))) return no(NOT_READABLE);
    throw err;
  }
  const [provider] = found;
  if (provider === undefined) return no("There are no transcripts of Claude Code or Codex in it.");
  return found.size > 1 ? no("It holds transcripts of both Claude Code and Codex: add the folder of each.") : { ok: true, provider };
}
