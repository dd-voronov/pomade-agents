// The files an agent keeps of one session, where the agent keeps them. Read only.
//
// - Claude Code: `<encoded-cwd>/<id>.jsonl` and everything in the folder beside it, `<encoded-cwd>/<id>/`: the sub-agents'
//   transcripts and what goes with them, long tool results.
// - Codex: the session's rollout and those of its sub-agents, which lie among the sessions' (`subAgents`).
//
// A transcript is written while it is read: a file is read up to the size it had when it was listed.

import { open, readdir, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";

import type { SessionSummary } from "../../shared/sessions.ts";
import type { StoreRoot } from "../stores/roots.ts";
import { fileBytes, isMissing, type CopyOf, type FileSource } from "./copy-file.ts";

const TRANSCRIPT = ".jsonl";

export interface Originals {
  of: CopyOf;
  /** The session's agent, by its roster id: whose folder of copies the copy belongs in; `null`: not known. */
  agent: string | null;
  /** The session's transcript first, the others by path. */
  files: FileSource[];
}

/** The first `size` bytes of a file. Fails when it holds fewer. */
async function* firstBytes(path: string, size: number): AsyncGenerator<Buffer> {
  const handle = await open(path, "r");
  try {
    yield* fileBytes(handle, size);
  } finally {
    await handle.close();
  }
}

/** The regular files under `folder`, at any depth. */
async function filesUnder(folder: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (err) {
    if (isMissing(err)) return [];
    throw err;
  }
  const found: string[] = [];
  for (const entry of entries) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) found.push(...(await filesUnder(path)));
    else if (entry.isFile()) found.push(path);
  }
  return found;
}

const CODEX_SESSIONS = "/sessions/";

/** The sessions folder a transcript is in, when that is known. */
export type InFolder = Pick<StoreRoot, "path" | "added">;

/** Whose files these are; `transcript` is the session's transcript, absolute. Without `root` the folder is told by the agents' own layouts. */
export function placeOf(id: string, provider: SessionSummary["provider"], transcript: string, root: InFolder | null = null): CopyOf {
  if (root !== null) return { id, provider, folder: root.path, transcript: relative(root.path, transcript).split(sep).join("/"), ...(root.added ? { added: true } : {}) };
  const inCodex = transcript.lastIndexOf(CODEX_SESSIONS);
  if (provider === "codex" && inCodex === -1) throw new Error(`${transcript} is in no Codex sessions folder`);
  const folder = provider === "codex" ? transcript.slice(0, inCodex + CODEX_SESSIONS.length - 1) : join(transcript, "..", "..");
  return { id, provider, folder, transcript: relative(folder, transcript).split(sep).join("/") };
}

/** What there is to copy of a session now; `null`: its transcript is gone. */
export async function originalsOf(session: Pick<SessionSummary, "id" | "provider" | "agent" | "transcript">, subAgents: readonly string[], root: InFolder | null = null): Promise<Originals | null> {
  const of = placeOf(session.id, session.provider, session.transcript, root);
  const others = session.provider === "codex" ? [...subAgents] : await filesUnder(session.transcript.slice(0, -TRANSCRIPT.length));
  const files: FileSource[] = [];
  for (const path of [session.transcript, ...others.sort()]) {
    const info = await stat(path).catch((err: unknown) => {
      if (isMissing(err)) return null;
      throw err;
    });
    if (info?.isFile() !== true) {
      if (path === session.transcript) return null;
      continue;
    }
    const { size, mtimeMs } = info;
    files.push({ path: relative(of.folder, path).split(sep).join("/"), size, mtimeMs, content: () => firstBytes(path, size) });
  }
  return { of, agent: session.agent, files };
}
