// The folders the copies are in: one per agent, beside the session records, `sessions/<agent>/`. The folder is named by the
// roster id of the session's agent; `_other` holds the copies of sessions whose agent is not known or cannot name a folder.
//
// Whatever else is in `sessions/` is not the copies': records, and folders with other names. A symlink is no agent's folder.

import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

import { isRecordId } from "../sessions/rules.ts";
import { archivePath, copiedIds, isMissing, markOf } from "./copy-file.ts";

/** No roster id begins with `_`. */
export const OTHER_FOLDER = "_other";

/** The folder for the copies of `agent`'s sessions; `null`: the agent is not known. A name in `.yaml` is a record's. */
export const folderNameOf = (agent: string | null): string => (agent !== null && isRecordId(agent) && !agent.toLowerCase().endsWith(".yaml") ? agent : OTHER_FOLDER);

/** A session's copy in one of the folders. */
export interface Place {
  /** Absolute. */
  folder: string;
  /** The archive as it is (`markOf`). */
  mark: string;
}

export interface AgentFolders {
  /** Those there are, absolute, by name. */
  paths(): Promise<string[]>;
  /** The folder for `agent`, whether it is there or not. */
  pathFor(agent: string | null): Promise<string>;
  /** Where the copy of session `id` is: one place, but for what a stop in the middle or another process left. */
  find(id: string): Promise<Place[]>;
  /** The folders with a copy, by session id, in the ids' order. */
  all(): Promise<Map<string, string[]>>;
}

export function agentFolders(root: string): AgentFolders {
  /** The folders as listed when `root` was last changed at `at`: the records beside them are many. */
  let listed: { at: number; names: string[] } | null = null;
  const names = async (): Promise<string[]> => {
    try {
      const at = (await stat(root)).mtimeMs;
      if (listed?.at !== at) {
        const entries = await readdir(root, { withFileTypes: true });
        listed = { at, names: entries.flatMap((entry) => (entry.isDirectory() && (entry.name === OTHER_FOLDER || folderNameOf(entry.name) === entry.name) ? [entry.name] : [])).sort() };
      }
      return listed.names;
    } catch (err) {
      if (isMissing(err)) return [];
      throw err;
    }
  };
  const paths = async (): Promise<string[]> => (await names()).map((name) => join(root, name));

  const look = async (id: string): Promise<Place[]> => {
    const places = await Promise.all(
      (await paths()).map(async (folder): Promise<Place[]> => {
        try {
          return [{ folder, mark: markOf(await stat(archivePath(folder, id))) }];
        } catch (err) {
          if (isMissing(err)) return [];
          throw err;
        }
      }),
    );
    return places.flat();
  };

  return {
    paths,

    async pathFor(agent) {
      const name = folderNameOf(agent);
      // Names that differ in case only are one folder on most Macs.
      const there = (await names()).filter((one) => one.toLowerCase() === name.toLowerCase());
      return join(root, there.includes(name) ? name : (there[0] ?? name));
    },

    async find(id) {
      if (!isRecordId(id)) return [];
      const places = await look(id);
      // A copy that moved during the look, from a folder not yet looked at to one that was, is there on the second.
      return places.length > 0 ? places : look(id);
    },

    async all() {
      const found = new Map<string, string[]>();
      for (const folder of await paths()) for (const id of await copiedIds(folder)) found.set(id, [...(found.get(id) ?? []), folder]);
      return new Map([...found].sort(([a], [b]) => (a < b ? -1 : 1)));
    },
  };
}
