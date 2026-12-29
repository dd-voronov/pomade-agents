// Deleting a folder agent (ARCHITECTURE §3.2). Its folder goes to the Trash, so it can be taken back from
// there; its profile, its alias and its project connections go for good. Its sessions stay: before anything
// goes, each one in the folder is brought into the app's copies, whatever its kind, and one that cannot be
// copied stops the deletion with nothing changed. An agent with a session running, or a tab open, is not deleted.

import { access, rename, mkdir } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";

import { HostError } from "pomade-kit/sdk";

import type { AgentProfile } from "../../shared/roster.ts";
import type { SessionSummary } from "../../shared/sessions.ts";
import type { Env } from "../core/locations.ts";
import { runProgram } from "../core/run-program.ts";
import { AGENTS_FOLDER } from "../stores/roots.ts";
import { resolveConfigDir, type Roster } from "./roster.ts";

/** Names a folder to use as the Trash: the tests' own, so that none of them fills the user's. */
export const TRASH_ENV = "POMADE_AGENTS_TRASH";
/** The system's own, there from macOS 15 on. */
const TRASH_PROGRAM = "/usr/bin/trash";
const TRASH_TIMEOUT_MS = 20_000;

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Moves a folder to the Trash; rejects, with the folder where it was, when it cannot. */
export function trashOf(env: Env): (folder: string) => Promise<void> {
  return async (folder) => {
    const own = env[TRASH_ENV];
    if (own !== undefined && own !== "") {
      await mkdir(own, { recursive: true });
      return rename(folder, join(own, basename(folder)));
    }
    await access(TRASH_PROGRAM);
    const given = Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined));
    const { code, stderr } = await runProgram(TRASH_PROGRAM, [folder], { env: given, timeoutMs: TRASH_TIMEOUT_MS });
    if (code !== 0) throw new Error(stderr.trim() || `${TRASH_PROGRAM} ended with ${String(code)}`);
  };
}

export interface DeletionOptions {
  /** The workspace, as Pomade names it. */
  workspace: string;
  home: string | null;
  roster: Pick<Roster, "agent" | "answer" | "refresh" | "removeOrphan">;
  /** The agents something runs with now: a tab, open or idle, a run, a provider's session. */
  running: () => readonly string[];
  /** Every session the stores hold, once they are read. */
  sessions: () => Promise<readonly SessionSummary[]>;
  /** Bring the session's copy up to date, whatever its kind; rejects when that fails. */
  copy: (id: string) => Promise<unknown>;
  trash: (folder: string) => Promise<void>;
  /** Takes away what a removed agent left outside its profile (`remove-agent.ts`). */
  removeLeftovers: (profile: AgentProfile) => Promise<string[]>;
  log: (line: string) => void;
}

/** Deletes the agent `id`; answers what of it could not be taken away besides, one line each. Rejects with `HostError`,
 *  nothing deleted: `not-found`, `invalid-params` (no folder agent of its own folder in `Agents/`), `not-ready` (it is
 *  running), `io-error` (a session could not be copied, or the folder not moved). */
export function createAgentDeletion({ workspace, home, roster, running, sessions, copy, trash, removeLeftovers, log }: DeletionOptions): (id: string) => Promise<string[]> {
  const deleting = new Set<string>();

  const folderOf = (id: string): string => {
    const facts = roster.agent(id);
    if (facts === undefined || facts.orphan) throw new HostError("not-found", `No agent ${JSON.stringify(id)} in the roster`);
    const { agents } = roster.answer();
    const folder = facts.profile.kind === "folder" ? resolveConfigDir(facts.profile.configDir, home, workspace) : null;
    if (folder === null || dirname(folder) !== join(workspace, AGENTS_FOLDER)) throw new HostError("invalid-params", `${id} has no folder of its own in ${AGENTS_FOLDER}/, so it cannot be deleted here.`);
    const entry = agents.find((agent) => agent.id === id);
    if (entry?.profile == null) throw new HostError("invalid-params", "Its agent.yaml cannot be read. Fix it first.");
    const other = agents.find((agent) => agent.id !== id && agent.configDir === folder);
    if (other !== undefined) throw new HostError("invalid-params", `The agent ${other.id} uses the same folder.`);
    return folder;
  };

  const refuseRunning = (id: string): void => {
    if (running().includes(id)) throw new HostError("not-ready", "It has a session open. Close its tabs first.");
  };

  const work = async (id: string): Promise<string[]> => {
    await roster.refresh();
    const folder = folderOf(id);
    refuseRunning(id);
    const its = new Set((await sessions()).filter((session) => session.transcript.startsWith(folder + sep)).map((session) => session.id));
    for (const session of its) {
      try {
        await copy(session);
      } catch (err) {
        throw new HostError("io-error", `Its session ${session} could not be copied, so nothing was deleted: ${message(err)}`);
      }
    }
    // Copying takes a while: a session may have been started meanwhile.
    refuseRunning(id);
    try {
      await trash(folder);
    } catch (err) {
      throw new HostError("io-error", `Its folder could not be moved to the Trash, so nothing was deleted: ${message(err)}`);
    }
    log(`delete: ${id}: ${folder} is in the Trash, its ${its.size} sessions are copied`);
    try {
      return await removeLeftovers(await roster.removeOrphan(id));
    } catch (err) {
      log(`delete: ${id}: its profile could not be removed: ${message(err)}`);
      return [`Its profile: ${message(err)}`];
    }
  };

  return async (id) => {
    if (deleting.has(id)) throw new HostError("not-ready", "It is being deleted already.");
    deleting.add(id);
    try {
      return await work(id);
    } finally {
      deleting.delete(id);
    }
  };
}
