// The maps' places on the disk, so that the same hidden things give the same map after a restart, and new pieces move no others. They are kept in the app's
// machine-local state, one map for each graph's folder and set of hidden things, and can be made again: a file that is damaged is thrown away.

import { mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { LAYOUT_VERSION, type KeptMap } from "./places.ts";

export const KEPT_FILE = "graph-map.sqlite";
/** The ones used last; a map of 50,000 nodes takes about 1.4 MB. */
export const KEPT_MOST = 40;

export interface KeptMaps {
  read(key: string): KeptMap | null;
  write(key: string, map: KeptMap): void;
  close(): void;
}

export interface KeptMapsOptions {
  path: string;
  now: () => Date;
  log: (line: string) => void;
}

export function openKeptMaps({ path, now, log }: KeptMapsOptions): KeptMaps {
  let db: DatabaseSync | null = null;
  const close = (): void => {
    db?.close();
    db = null;
  };
  const open = (): DatabaseSync => {
    if (db !== null) return db;
    mkdirSync(dirname(path), { recursive: true });
    db = new DatabaseSync(path);
    db.exec("PRAGMA synchronous = OFF; CREATE TABLE IF NOT EXISTS maps (key TEXT PRIMARY KEY, version INTEGER, used TEXT, head TEXT, ids TEXT, rows BLOB) WITHOUT ROWID");
    return db;
  };
  /** With a file that is damaged it is done again with a new one; when that fails too, nothing is kept. */
  const use = <T>(none: T, work: (held: DatabaseSync) => T): T => {
    for (const last of [false, true]) {
      try {
        return work(open());
      } catch (err) {
        log(`the kept maps of the graph ${last ? "cannot be used" : "are made anew"}: ${err instanceof Error ? err.message : String(err)}`);
        try {
          close();
        } catch {
          db = null;
        }
        if (!last) for (const suffix of ["", "-journal", "-wal", "-shm"]) rmSync(`${path}${suffix}`, { force: true });
      }
    }
    return none;
  };
  return {
    read: (key) =>
      use<KeptMap | null>(null, (held) => {
        const row = held.prepare("SELECT head, ids, rows FROM maps WHERE key = ? AND version = ?").get(key, LAYOUT_VERSION) as { head: string; ids: string; rows: Uint8Array | null } | undefined;
        if (row === undefined) return null;
        held.prepare("UPDATE maps SET used = ? WHERE key = ?").run(now().toISOString(), key);
        return { ...(JSON.parse(row.head) as Pick<KeptMap, "from" | "laidOutWith" | "areas">), ids: row.ids === "" ? [] : row.ids.split("\n"), rows: new Float32Array(Uint8Array.from(row.rows ?? []).buffer) };
      }),
    write: (key, { ids, rows, ...head }) =>
      use<void>(undefined, (held) => {
        held.prepare("INSERT OR REPLACE INTO maps (key, version, used, head, ids, rows) VALUES (?, ?, ?, ?, ?, ?)").run(key, LAYOUT_VERSION, now().toISOString(), JSON.stringify(head), ids.join("\n"), new Uint8Array(rows.buffer, rows.byteOffset, rows.byteLength));
        held.prepare("DELETE FROM maps WHERE key NOT IN (SELECT key FROM maps ORDER BY used DESC LIMIT ?)").run(KEPT_MOST);
      }),
    close,
  };
}
