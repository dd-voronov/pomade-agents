// The settings behind the sessions (ARCHITECTURE §3.8): which sessions are watched, the transcript folders the user added,
// and whether the archive is on. Read from the record store's copy of `settings.yaml`, which follows the file on disk, and
// written through it.
//
// - **The archive is on only while the file can be read and says so.** Without a file, with one that cannot be used, and
//   without app data it is off; nothing but `setArchive` and the user's own hand writes it.
// - **A file that cannot be used** changes nothing else: what it said before stands while the backend runs, so a slip of a
//   hand edit takes no session off the list. Nothing is written over it.

import type { SessionProvider } from "../../shared/sessions.ts";
import type { WatchChoice } from "../../shared/session-settings.ts";
import type { RecordStore } from "../records/record-store.ts";
import { NO_SESSION_KEYS, expandFolder, readSessionKeys, shownFolder, withArchive, withFolders, withWatch, type Places, type SessionKeys } from "./session-keys.ts";
import { checkTranscriptFolder, type KnownFolders } from "./transcript-folders.ts";

/** A folder the user added, absolute. */
export interface AddedFolder {
  path: string;
  provider: SessionProvider;
}

export interface SessionSettingsStore {
  watch(): WatchChoice;
  /** In the order they were added, each once. */
  folders(): readonly AddedFolder[];
  archive(): boolean;
  /** Why nothing can be changed now; `null` while it can. */
  off(): string | null;
  setWatch(watch: WatchChoice): Promise<void>;
  setArchive(on: boolean): Promise<void>;
  /** Add the folder a typed path names, when transcripts can be taken from it. */
  addFolder(typed: string): Promise<{ ok: true; path: string } | { ok: false; reason: string }>;
  /** Take an added folder off the list; false: it is not on it. */
  removeFolder(path: string): Promise<boolean>;
  /** Called after any of the above answers changed; returns an unsubscribe function. */
  onChange(listener: () => void): () => void;
  stop(): void;
}

export interface SessionSettingsOptions {
  /** The app data; `null` when none is kept (`off` says why). */
  store: Pick<RecordStore, "settings" | "settingsText" | "rewriteSettings" | "onChange"> | null;
  off: string;
  places: Places;
  /** The agents' own transcript folders now, absolute. */
  agentFolders: () => Promise<string[]>;
  /** The app's copies, absolute. */
  copies: string | null;
  /** `settings.yaml` as messages name it (workspace-relative). */
  settingsPath: string | null;
}

export function startSessionSettings(options: SessionSettingsOptions): SessionSettingsStore {
  const { store, places, agentFolders, copies } = options;
  const listeners = new Set<() => void>();
  const cannot = (problem: string): string => `${options.settingsPath ?? "settings.yaml"} cannot be used: ${problem}. Fix or delete the file.`;

  interface Current {
    keys: SessionKeys;
    folders: AddedFolder[];
    off: string | null;
  }
  const foldersOf = (keys: SessionKeys): AddedFolder[] => {
    const byPath = new Map<string, AddedFolder>();
    for (const { path: written, provider } of keys.folders) {
      const path = expandFolder(written, places);
      if (path !== null && !byPath.has(path)) byPath.set(path, { path, provider });
    }
    return [...byPath.values()];
  };
  const read = (before: Current | null): Current => {
    if (store === null) return { keys: NO_SESSION_KEYS, folders: [], off: options.off };
    const whole = store.settings();
    const keys = readSessionKeys(store.settingsText());
    const problem = !keys.ok ? keys.problem : !whole.ok ? whole.problem : null;
    const usable = keys.ok ? keys.value : (before?.keys ?? NO_SESSION_KEYS);
    return { keys: { ...usable, archive: problem === null && usable.archive }, folders: foldersOf(usable), off: problem === null ? null : cannot(problem) };
  };
  let current = read(null);

  const unsubscribe =
    store?.onChange((id) => {
      if (id !== null) return;
      const next = read(current);
      const same = JSON.stringify(next) === JSON.stringify(current);
      current = next;
      if (!same) for (const listener of listeners) listener();
    }) ?? (() => undefined);

  /** Rewrite the file from what it holds then; never over one that cannot be read. */
  const rewrite = async (change: (text: string | null, keys: SessionKeys) => string): Promise<void> => {
    if (store === null) throw new Error(options.off);
    await store.rewriteSettings((text) => {
      const keys = readSessionKeys(text);
      if (!keys.ok) throw new Error(cannot(keys.problem));
      return change(text, keys.value);
    });
  };

  return {
    watch: () => current.keys.watch,
    folders: () => current.folders,
    archive: () => current.keys.archive,
    off: () => current.off,

    setWatch: (watch) => rewrite((text) => withWatch(text, watch)),
    setArchive: (on) => rewrite((text) => withArchive(text, on)),

    async addFolder(typed) {
      const path = expandFolder(typed, places);
      if (path === null) return { ok: false, reason: "It is not the path of a folder." };
      const own = await agentFolders();
      const known: KnownFolders = { copies, read: [...own, ...current.folders.map((folder) => folder.path)].map((folder) => ({ path: folder, shown: shownFolder(folder, places) })) };
      const checked = await checkTranscriptFolder(path, known);
      if (!checked.ok) return checked;
      await rewrite((text, keys) => (foldersOf(keys).some((folder) => folder.path === path) ? (text ?? "") : withFolders(text, [...keys.folders, { path: shownFolder(path, places), provider: checked.provider }])));
      return { ok: true, path };
    },

    async removeFolder(path) {
      if (!current.folders.some((folder) => folder.path === path)) return false;
      let listed = false;
      await rewrite((text, keys) => {
        const left = keys.folders.filter((folder) => expandFolder(folder.path, places) !== path);
        listed = left.length < keys.folders.length;
        return listed ? withFolders(text, left) : (text ?? "");
      });
      return listed;
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      unsubscribe();
      listeners.clear();
    },
  };
}
