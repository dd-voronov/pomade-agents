// Tells when the graph is another one: its files were changed, by this app or any other program, or the settings name another folder.
//
// The folder is watched while it is there. A slow look at the files' stamps beside it sees what a watch cannot: a folder that is made, put in the
// place of the old one, or named anew. Both only lead to a comparison of the stamps, so whatever else happens in the folder is no change.

import { watch, type FSWatcher } from "node:fs";

import { folderStamp } from "./folder.ts";

const TICK_MS = 2000;
/** The two files are put in place one after the other: that is one change. */
const SETTLE_MS = 100;

export interface GraphWatchOptions {
  /** The graph's folder now; `null`: there is none. */
  folder: () => string | null;
  changed: () => void;
}

export interface GraphWatch {
  /** Look now: the settings changed. */
  look(): void;
  stop(): void;
}

export function watchGraph({ folder, changed }: GraphWatchOptions): GraphWatch {
  let watched: { path: string; watcher: FSWatcher } | null = null;
  let settling: NodeJS.Timeout | null = null;

  const stampNow = (path: string | null): string => (path === null ? "" : `${path}\n${folderStamp(path)}`);
  const unwatch = (): void => {
    watched?.watcher.close();
    watched = null;
  };
  const follow = (path: string | null): void => {
    if (watched?.path === path) return;
    unwatch();
    if (path === null) return;
    try {
      const watcher = watch(path, settle);
      watcher.on("error", unwatch);
      watched = { path, watcher };
    } catch {
      // It is not there yet, or not to be watched: the slow look goes on.
    }
  };

  let seen = stampNow(folder());
  const look = (): void => {
    const path = folder();
    const now = stampNow(path);
    if (now !== seen) {
      seen = now;
      // The folder may be another one of the same name.
      unwatch();
      changed();
    }
    follow(path);
  };
  function settle(): void {
    settling ??= setTimeout(() => {
      settling = null;
      look();
    }, SETTLE_MS);
  }

  follow(folder());
  const tick = setInterval(look, TICK_MS);
  return {
    look,
    stop() {
      clearInterval(tick);
      if (settling !== null) clearTimeout(settling);
      unwatch();
    },
  };
}
