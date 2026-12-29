// What a removed agent leaves outside its profile, and taking it away (ARCHITECTURE §3.2): the alias line
// the app wrote for it in the rc file, and its id in the projects' visible agents. Only the exact line a
// Create appends is taken out, and only while the folder it runs in is gone; any other line of the user's
// stays. Each part is tried on its own: what cannot be taken away is said, and the rest still goes.

import { lstat } from "node:fs/promises";
import { join } from "node:path";

import type { AgentProfile } from "../../shared/roster.ts";
import { AGENTS_FOLDER } from "../stores/roots.ts";
import type { ProjectReads } from "./connections.ts";
import { resolveConfigDir } from "./roster.ts";
import { aliasLine, removeLines } from "./shell.ts";

export interface LeftoverOptions {
  /** The workspace, as Pomade names it: the folder in the agent's alias is under it. */
  workspace: string;
  home: string | null;
  /** The rc file the alias is in; `null` when it cannot be known. */
  rcFile: string | null;
  /** Pomade's projects; `null` while Pomade is not connected. */
  projects: () => (ProjectReads & { setVisibleAgents(projectId: string, agents: string[]): Promise<void> }) | null;
  log: (line: string) => void;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const isGone = (path: string): Promise<boolean> =>
  lstat(path).then(
    () => false,
    (err: unknown) => (err as NodeJS.ErrnoException).code === "ENOENT",
  );

/** Take away what the agent of the removed `profile` left; answers what could not be, one line each. Never rejects. */
export async function removeLeftovers(profile: AgentProfile, { workspace, home, rcFile, projects, log }: LeftoverOptions): Promise<string[]> {
  const left: string[] = [];
  const failed = (what: string, err: unknown): void => {
    left.push(`${what}: ${message(err)}`);
    log(`remove: ${profile.id}: ${what}: ${message(err)}`);
  };

  const takeAlias = async (): Promise<void> => {
    if (rcFile === null) return;
    // A re-linked agent's alias may still name the folder it was created with.
    const folders = new Set([resolveConfigDir(profile.configDir, home, workspace), join(workspace, AGENTS_FOLDER, profile.id)]);
    const lines: string[] = [];
    for (const folder of folders) {
      const line = folder === null || !(await isGone(folder)) ? null : aliasLine(profile.id, folder);
      if (line !== null) lines.push(line);
    }
    try {
      if (await removeLines(rcFile, lines)) log(`remove: took the alias of ${profile.id} out of ${rcFile}`);
    } catch (err) {
      failed(`The alias in ${rcFile}`, err);
    }
  };

  const disconnect = async (): Promise<void> => {
    try {
      const pomade = projects();
      if (pomade === null) throw new Error("Pomade is not connected");
      for (const project of await pomade.projects()) {
        try {
          const visible = await pomade.visibleAgents(project);
          if (visible.includes(profile.id)) await pomade.setVisibleAgents(project, visible.filter((id) => id !== profile.id));
        } catch (err) {
          failed(`The connection to ${project}`, err);
        }
      }
    } catch (err) {
      failed("The project connections", err);
    }
  };

  await takeAlias();
  await disconnect();
  return left;
}
