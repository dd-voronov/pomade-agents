// What `settings.sessions` answers (docs/contracts/skills-and-settings.md "Session settings"): the settings behind the sessions with the numbers
// they lead to now, and the methods that change them.

import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";

import { HostError } from "pomade-kit/sdk";

import {
  ARCHIVE_AFTER_DAYS,
  type AddTranscriptFolderResult,
  type ArchiveState,
  type SessionSettings,
  type SessionSettingsChanged,
  type TranscriptFolder,
  type WatchChoice,
} from "../../shared/session-settings.ts";
import type { Session } from "../../shared/sessions.ts";
import type { Archive } from "../archive/archive.ts";
import type { SessionData } from "../sessions/session-data.ts";
import type { SessionStore } from "../stores/session-store.ts";
import type { StoreRoot } from "../stores/roots.ts";
import { shownFolder, type Places } from "./session-keys.ts";
import type { SessionSettingsStore } from "./session-settings.ts";

export interface SessionSettingsService {
  read(): Promise<SessionSettings>;
  setWatch(watch: WatchChoice): Promise<SessionSettings>;
  addFolder(folder: string): Promise<AddTranscriptFolderResult>;
  removeFolder(path: string): Promise<SessionSettings>;
  setArchive(on: boolean): Promise<SessionSettings>;
  onChange(listener: (changed: SessionSettingsChanged) => void): () => void;
  stop(): void;
}

export interface SessionSettingsViewOptions {
  settings: SessionSettingsStore;
  sessions: Pick<SessionData, "answer" | "counts">;
  store: Pick<SessionStore, "rootOf">;
  /** `null`: no copies are kept, so nothing is ever archived. */
  archive: Pick<Archive, "state" | "onChange"> | null;
  places: Places;
  /** The agents' own stores now. */
  agentRoots: () => Promise<readonly StoreRoot[]>;
}

const NO_ARCHIVE: ArchiveState = { on: false, afterDays: ARCHIVE_AFTER_DAYS, oldEnough: 0, archived: 0, freedBytes: 0, left: [], waiting: null };

const isFolder = (path: string): Promise<boolean> => stat(path).then((info) => info.isDirectory(), () => false);

export function startSessionSettingsView({ settings, sessions, store, archive, places, agentRoots }: SessionSettingsViewOptions): SessionSettingsService {
  const epoch = randomUUID();
  let revision = 0;
  const listeners = new Set<(changed: SessionSettingsChanged) => void>();
  const changed = (): void => {
    revision += 1;
    for (const listener of listeners) listener({ epoch, revision });
  };
  const unsubscribe = [settings.onChange(changed), archive?.onChange(changed)];

  const foldersNow = async (listed: readonly Session[]): Promise<TranscriptFolder[]> => {
    const counted = new Map<string, number>();
    for (const { summary, hidden } of listed) {
      const path = hidden !== null ? undefined : (summary.addedFolder ?? store.rootOf(summary.transcript)?.path);
      if (path !== undefined) counted.set(path, (counted.get(path) ?? 0) + 1);
    }
    const roots = await agentRoots();
    const inWorkspace = (root: StoreRoot): boolean => places.workspace !== null && root.path.startsWith(`${places.workspace}/Agents/`);
    const row = async (path: string, among: readonly StoreRoot[]): Promise<TranscriptFolder> => ({
      path,
      shown: shownFolder(path, places),
      provider: among[0]?.provider ?? "claude-code",
      source: "agent",
      agents: among.length,
      found: (await Promise.all(among.map((root) => isFolder(root.path)))).some((there) => there),
      sessions: among.reduce((sum, root) => sum + (counted.get(root.path) ?? 0), 0),
    });
    const own = await Promise.all(roots.filter((root) => !inWorkspace(root)).map((root) => row(root.path, [root])));
    const agents = places.workspace === null ? [] : [await row(`${places.workspace}/Agents/*/projects`, roots.filter(inWorkspace))];
    const added = await Promise.all(
      settings.folders().map(async ({ path, provider }): Promise<TranscriptFolder> => ({ path, shown: shownFolder(path, places), provider, source: "added", agents: 0, found: await isFolder(path), sessions: counted.get(path) ?? 0 })),
    );
    // The folder agents' beside the built-in agent's of the same provider.
    return [...own.filter((folder) => folder.provider === "claude-code"), ...agents, ...own.filter((folder) => folder.provider !== "claude-code"), ...added];
  };

  const read = async (): Promise<SessionSettings> => {
    const { sessions: listed, indexing } = sessions.answer();
    return { off: settings.off(), indexing, watch: settings.watch(), sessions: sessions.counts(), folders: await foldersNow(listed), archive: archive?.state() ?? NO_ARCHIVE };
  };

  const changing = async <T>(change: () => Promise<T>): Promise<T> => {
    const off = settings.off();
    if (off !== null) throw new HostError("not-ready", off);
    try {
      return await change();
    } catch (err) {
      if (err instanceof HostError) throw err;
      throw new HostError("io-error", err instanceof Error ? err.message : String(err));
    }
  };

  return {
    read,
    async setWatch(watch) {
      await changing(() => settings.setWatch(watch));
      return read();
    },
    async addFolder(folder) {
      const added = await changing(() => settings.addFolder(folder));
      return added.ok ? { ...added, settings: await read() } : added;
    },
    async removeFolder(path) {
      if (!(await changing(() => settings.removeFolder(path)))) throw new HostError("not-found", `${path} is not one of the folders you added.`);
      return read();
    },
    async setArchive(on) {
      await changing(() => settings.setArchive(on));
      return read();
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      for (const end of unsubscribe) end?.();
      listeners.clear();
    },
  };
}
