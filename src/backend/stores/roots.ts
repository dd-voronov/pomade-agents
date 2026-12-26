// Where the agents' transcript stores are (ARCHITECTURE §2.2) and which files in them are sessions.
//
// | Store | Root | Session file |
// |---|---|---|
// | built-in `claude` | `~/.claude/projects` | `<encoded-cwd>/<sessionId>.jsonl` |
// | folder agent `<name>`, or a provider's own folder | `<workspace>/Agents/<name>/projects` | same |
// | built-in `codex` | `~/.codex/sessions` | `**/rollout-<launch time>-<sessionId>.jsonl` |
// | a folder the user added | anywhere | as its provider's |
//
// Only regular `.jsonl` files at those places are sessions. A Claude store also holds, beside a
// session's file, the session's folder: its sub-agents' transcripts are the `agent-*.jsonl` under
// `<encoded-cwd>/<sessionId>/subagents/`, at any depth. Nothing else in it is read, nor is `memory/`.

import { access, readdir } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";

import type { SessionProvider } from "../../shared/sessions.ts";

export interface StoreRoot {
  /** Absolute folder the store's session files live under. */
  path: string;
  provider: SessionProvider;
  /** The config folder the store is in, absolute: what a profile's `configDir` names. */
  configDir: string;
  /** The agent the folder itself names: the built-in's id, or the folder agent's name. Its sessions'
   *  agent only while no profile names `configDir` (`storeAgent`). */
  folderAgent: string;
  /** The user added the folder: no agent looks for its sessions there. */
  added?: true;
}

export interface SessionFile {
  root: StoreRoot;
  path: string;
  /** The session id the file name carries; a sub-agent's transcript: its own name. */
  fileId: string;
  /** Claude Code, a sub-agent's transcript: the folder of the session it worked for, which is the session's
   *  transcript without `.jsonl`. `null`: its place does not say it is a sub-agent's. */
  sessionFolder: string | null;
}

export const BUILTIN_CLAUDE = "claude";
export const BUILTIN_CODEX = "codex";

/** The workspace folder holding the folder agents. */
export const AGENTS_FOLDER = "Agents";
const SHARED_FOLDER = "_shared";
/** The file that makes a folder under `Agents/` an agent. */
export const AGENT_MARKER = "CLAUDE.md";

const CLAUDE_FILE_RE = /^(.+)\.jsonl$/;
const SUBAGENTS_FOLDER = "subagents";
const SUBAGENT_FILE_RE = /^(agent-.+)\.jsonl$/;
const CODEX_FILE_RE = /^rollout-.*?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/;

export function builtinRoots(home: string): StoreRoot[] {
  return [
    { path: join(home, ".claude", "projects"), provider: "claude-code", configDir: join(home, ".claude"), folderAgent: BUILTIN_CLAUDE },
    { path: join(home, ".codex", "sessions"), provider: "codex", configDir: join(home, ".codex"), folderAgent: BUILTIN_CODEX },
  ];
}

/** True for a folder name the roster scan skips (ARCHITECTURE §3.1). */
export function isSkippedAgentFolder(name: string): boolean {
  return name === SHARED_FOLDER || name.toLowerCase().includes("template");
}

/** The folder agents (ARCHITECTURE §3.1): the name of every `<workspace>/Agents/<name>/` holding a
 *  `CLAUDE.md`, except `_shared` and templates, sorted. The roster and the session stores both
 *  take their folder agents from here. */
export async function folderAgentNames(workspace: string): Promise<string[]> {
  const agents = join(workspace, AGENTS_FOLDER);
  let entries;
  try {
    entries = await readdir(agents, { withFileTypes: true });
  } catch {
    return [];
  }
  const names: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || isSkippedAgentFolder(entry.name)) continue;
    try {
      await access(join(agents, entry.name, AGENT_MARKER));
    } catch {
      continue;
    }
    names.push(entry.name);
  }
  return names.sort((a, b) => a.localeCompare(b));
}

/** One store per folder agent, and per folder of `others`, which need no `CLAUDE.md`. */
export async function folderAgentRoots(workspace: string, others: readonly string[] = []): Promise<StoreRoot[]> {
  return [...new Set([...(await folderAgentNames(workspace)), ...others])].map((name) => {
    const configDir = join(workspace, AGENTS_FOLDER, name);
    return { path: join(configDir, "projects"), provider: "claude-code", configDir, folderAgent: name };
  });
}

/** The store at `folder` as its place describes it, whether or not an agent the app knows has it. */
export function rootAt(folder: string, provider: SessionProvider): StoreRoot {
  const configDir = dirname(folder);
  return { path: folder, provider, configDir, folderAgent: basename(configDir).replace(/^\./, "") };
}

/** The store at a folder the user added. Its sessions are the built-in agent's of their provider; the folder is
 *  no agent's config folder, so no profile names it. */
export function addedRoot(folder: string, provider: SessionProvider): StoreRoot {
  return { path: folder, provider, configDir: folder, folderAgent: provider === "codex" ? BUILTIN_CODEX : BUILTIN_CLAUDE, added: true };
}

/** The agent a store's sessions belong to: the agent whose profile names the store's config folder
 *  (`namers`, in roster order) — the folder's own agent when its profile is among them, else the
 *  first; the folder's own agent while no profile names it. */
export function storeAgent(namers: readonly string[], folderAgent: string): string {
  return namers.includes(folderAgent) ? folderAgent : (namers[0] ?? folderAgent);
}

/** The transcript a path names, when it is a session's or a sub-agent's place in `root`; else `null`. */
export function sessionFileAt(root: StoreRoot, path: string): SessionFile | null {
  const rel = relative(root.path, path);
  if (rel === "" || rel.startsWith("..")) return null;
  const parts = rel.split(sep);
  const name = basename(path);
  if (root.provider === "claude-code") {
    const [project = "", session = "", folder] = parts;
    const subAgent = parts.length > 3 && folder === SUBAGENTS_FOLDER;
    const id = (subAgent ? SUBAGENT_FILE_RE : parts.length === 2 ? CLAUDE_FILE_RE : null)?.exec(name)?.[1];
    return id === undefined ? null : { root, path, fileId: id, sessionFolder: subAgent ? join(root.path, project, session) : null };
  }
  const id = CODEX_FILE_RE.exec(name)?.[1];
  return id === undefined ? null : { root, path, fileId: id, sessionFolder: null };
}

/** True when `path` is a folder inside `root` that can hold transcripts (or folders that do). */
export function mayHoldSessions(root: StoreRoot, path: string): boolean {
  const rel = relative(root.path, path);
  if (rel.startsWith("..")) return false;
  if (rel === "") return true;
  if (root.provider === "codex") return true;
  const parts = rel.split(sep);
  return parts.length <= 2 || parts[2] === SUBAGENTS_FOLDER;
}

/** Every transcript under `folder` (the root or a folder inside it), walking only where they can be. */
export async function listSessionFiles(root: StoreRoot, folder: string = root.path): Promise<SessionFile[]> {
  let entries;
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  const found: SessionFile[] = [];
  for (const entry of entries) {
    const path = join(folder, entry.name);
    if (entry.isFile()) {
      const file = sessionFileAt(root, path);
      if (file) found.push(file);
    } else if (entry.isDirectory() && mayHoldSessions(root, path)) {
      found.push(...(await listSessionFiles(root, path)));
    }
  }
  return found;
}
