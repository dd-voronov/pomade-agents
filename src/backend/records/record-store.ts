// The app's files on disk, `<workspace>/Apps/pomade-agents/` (ARCHITECTURE §3.2, §4) — the session
// records, the agent profiles, what agent providers reported of their sessions and agents, and the
// app settings — mirrored in memory and kept in step with the disk (PLATFORM rule 8: the file is the
// truth). All but the settings are sets of files kept by one machinery: every guarantee below holds
// for each.
//
// The backend writes these files itself rather than through the Host API's file methods
// (PLATFORM rule 3 allows a backend either): the records must be written whether or not Pomade's
// socket is up at that moment — the first run adopts every session the moment indexing ends, and
// a reconnecting backend keeps working — and one writer path keeps one set of guarantees. Pomade
// sees these writes as any external write, exactly as it sees a Host API write.
//
// Guarantees:
// - **Atomic.** A record is written to a temporary file beside it and renamed over it; a new
//   record is linked into place, so it never replaces a file that appeared meanwhile.
// - **One write at a time per file**, each starting from the file as it is on disk then: a change
//   is applied to what the disk holds, never to an older copy, and once more when the file was edited by hand meanwhile.
// - **Never over an unreadable file.** A record or profile that is not valid YAML or not of its
//   kind is held as a problem and refused for writes until someone fixes or deletes it.
// - **Re-read on change.** One recursive watch on the app's data folder re-reads a record, a
//   profile or the settings when they change on disk — a hand edit, a git pull — and says so. FSEvents may swallow
//   a second change to a file that changed moments before, so a file that changed is read once
//   more `RECHECK_MS` later, until a read finds it as it was.

import { watch, type FSWatcher } from "node:fs";
import { link, mkdir, readFile, readdir, rename, rmdir, unlink, utimes, writeFile } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

import type { AgentProfile } from "../../shared/roster.ts";
import type { SessionRecord } from "../../shared/sessions.ts";
import { isRecordId, sameRecord } from "../sessions/rules.ts";
import {
  parseProfile,
  parseProvider,
  parseRecord,
  parseReport,
  parseSettings,
  renderProfile,
  renderProvider,
  renderRecord,
  renderReport,
  rewriteProfile,
  rewriteProvider,
  rewriteRecord,
  rewriteReport,
  settingsWithTime,
  type AppSettings,
  type KeptProvider,
  type KeptReport,
  type Parsed,
} from "./record-file.ts";

export const SESSIONS_FOLDER = "sessions";
export const AGENTS_FOLDER = "agents";
export const PROFILE_FILE = "agent.yaml";
export const REPORTS_FOLDER = "reports";
export const PROVIDERS_FOLDER = "providers";
export const SETTINGS_FILE = "settings.yaml";

/** What a missing `settings.yaml` holds. */
const NO_SETTINGS: AppSettings = { adoptedAt: null, finishedSince: null };

/** How long watch events gather before the files they name are read. */
const SETTLE_MS = 40;
/** How long after the watch fails it is set up again. */
const REWATCH_MS = 2000;
/** `watch` answers before macOS listens, and tells nothing of what changes until then. So the folder is touched this often until that is told; */
const TOUCH_MS = 20;
/** the first reading waits so long for it, */
const LISTEN_MS = 500;
/** and after so long it is given up. */
const DEAF_MS = 30_000;
/** How long after a file changed it is read once more (FSEvents may swallow the next change). */
const RECHECK_MS = 500;
/** Files read at once at the start. */
const READ_BATCH = 32;

/** A file as the disk holds it: usable, or why it is not. */
export type Held<T> = { value: T; problem: null } | { value: null; problem: string };
export type HeldRecord = Held<SessionRecord>;
export type HeldProfile = Held<AgentProfile>;

/** Why a change could not be written. */
export class RecordError extends Error {
  /** `missing`: no file; `unreadable`: a file the app cannot use. */
  readonly kind: "missing" | "unreadable";
  constructor(kind: "missing" | "unreadable", message: string) {
    super(message);
    this.kind = kind;
  }
}

export interface RecordStoreOptions {
  /** `<workspace>/Apps/pomade-agents`. */
  dataDir: string;
  now: () => Date;
  log: (line: string) => void;
}

/** One set of files of a kind, each named by an id. */
export interface FileSet<T> {
  /** The file of `id`; `undefined` when there is none. */
  get(id: string): Held<T> | undefined;
  /** Every id with a file, usable or not. */
  ids(): string[];
  /** The id's file as last read or written; `null` when there is none. */
  text(id: string): string | null;
  /** Write a new file, unless one for the id is there already (then that file is read). */
  create(value: T): Promise<void>;
  /** Apply `change` to the file's value as the disk holds it now and write the result (when it
   *  differs). Rejects with `RecordError` when the file is missing or unreadable. */
  update(id: string, change: (value: T) => T): Promise<T>;
  /** Delete the id's file, and the folder of its own that held it when nothing else is left there;
   *  resolves the text it held (`null`: it was gone already, which is no error). */
  remove(id: string): Promise<string | null>;
  /** Put back the text `remove` answered: written new, or over the file that is there when that holds
   *  other text. Rejects with `RecordError` (`unreadable`) for a text that is not a usable file of the id. */
  restore(id: string, text: string): Promise<void>;
  /** Called after a file changed in memory; returns an unsubscribe function. */
  onChange(listener: (id: string) => void): () => void;
}

export interface RecordStore {
  /** The record of session `id`; `undefined` when it has no file. */
  get(id: string): HeldRecord | undefined;
  /** The app settings, or why `settings.yaml` cannot be read; a missing file is no settings yet. */
  settings(): Parsed<AppSettings>;
  /** Write a new record, unless a file for the session is there already (then that file is read). */
  create(record: SessionRecord): Promise<void>;
  /** Apply `change` to the record as the disk holds it now and write the result (when it differs).
   *  Rejects with `RecordError` when the file is missing or unreadable. */
  update(id: string, change: (record: SessionRecord) => SessionRecord): Promise<SessionRecord>;
  /** Write the first run's time into `settings.yaml`, unless the file holds one already. Rejects
   *  when the file cannot be read. */
  adopt(adoptedAt: string): Promise<void>;
  /** The same for the time the existing sessions were sorted into Finished. */
  markFinishedSince(at: string): Promise<void>;
  /** Called after a record (`id`) or the settings (`null`) changed in memory; returns an unsubscribe function. */
  onChange(listener: (id: string | null) => void): () => void;
  /** The agent profiles, `agents/<id>/agent.yaml`. */
  readonly profiles: FileSet<AgentProfile>;
  /** What agent providers reported of their sessions, `reports/<session id>.yaml`. */
  readonly reports: FileSet<KeptReport>;
  /** The agent each provider reported, `providers/<app id>.yaml`. */
  readonly providers: FileSet<KeptProvider>;
  /** Stop watching; resolves once the writes in flight are done. */
  stop(): Promise<void>;
  /** `settings.yaml`'s text as last read; `null` when there is no file. */
  settingsText(): string | null;
  /** Write `rewrite(text)` as `settings.yaml` — `text` being the file as the disk holds it now,
   *  `null` when absent — one write at a time with the other settings writes; resolves once the
   *  settings are read again. Rejects with `RecordError` (`unreadable`) when the file cannot be
   *  used, and with what `rewrite` throws (nothing is written then). */
  rewriteSettings(rewrite: (text: string | null) => string): Promise<void>;
}

/** How one kind of file is named, read and written. */
interface FileKind<T extends { id: string }> {
  /** Its folder under the data folder. */
  folder: string;
  /** What one file is, and whose it is, for messages. */
  what: string;
  owner: string;
  /** Each id has a folder of its own in the kind's folder; else its file is right there. */
  ownFolders: boolean;
  /** The file of `id`, relative to the kind's folder. */
  fileOf(id: string): string;
  /** The id a path relative to the kind's folder names, if it is one of its files. */
  idAt(relative: string): string | null;
  /** The ids whose files are in the kind's folder (absolute); throws `ENOENT` when it is missing. */
  scan(folder: string): Promise<string[]>;
  parse(id: string, text: string): Parsed<T>;
  render(value: T): string;
  rewrite(text: string, next: T): string;
  same(a: T, b: T): boolean;
  /** The value as written at `at`. */
  stamp(value: T, at: string): T;
}

/** The id a file `<id>.yaml` names. */
const flatId = (relative: string): string | null => {
  if (relative.includes(sep) || !relative.endsWith(".yaml")) return null;
  const id = relative.slice(0, -".yaml".length);
  return isRecordId(id) ? id : null;
};

/** How a kind whose files are `<folder>/<id>.yaml` is named. */
const FLAT = {
  ownFolders: false,
  fileOf: (id: string): string => `${id}.yaml`,
  idAt: flatId,
  scan: async (folder: string): Promise<string[]> => (await readdir(folder)).flatMap((name) => flatId(name) ?? []),
};

const RECORDS: FileKind<SessionRecord> = {
  ...FLAT,
  folder: SESSIONS_FOLDER,
  what: "record",
  owner: "Session",
  parse: parseRecord,
  render: renderRecord,
  rewrite: rewriteRecord,
  same: sameRecord,
  stamp: (record, at) => ({ ...record, updated: at }),
};

const PROFILES: FileKind<AgentProfile> = {
  folder: AGENTS_FOLDER,
  what: "profile",
  owner: "Agent",
  ownFolders: true,
  fileOf: (id) => join(id, PROFILE_FILE),
  idAt: (relative) => {
    const parts = relative.split(sep);
    return parts.length === 2 && parts[1] === PROFILE_FILE && isRecordId(parts[0] ?? "") ? (parts[0] ?? null) : null;
  },
  scan: async (folder) => {
    const ids: string[] = [];
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (!entry.isDirectory() || !isRecordId(entry.name)) continue;
      try {
        await readFile(join(folder, entry.name, PROFILE_FILE));
        ids.push(entry.name);
      } catch (err) {
        if (code(err) !== "ENOENT" && code(err) !== "ENOTDIR") throw err;
      }
    }
    return ids;
  },
  parse: parseProfile,
  render: renderProfile,
  rewrite: rewriteProfile,
  same: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  stamp: (profile) => profile,
};

const REPORTS: FileKind<KeptReport> = {
  ...FLAT,
  folder: REPORTS_FOLDER,
  what: "report",
  owner: "Session",
  parse: parseReport,
  render: renderReport,
  rewrite: rewriteReport,
  same: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  stamp: (report) => report,
};

const PROVIDERS: FileKind<KeptProvider> = {
  ...FLAT,
  folder: PROVIDERS_FOLDER,
  what: "agent",
  owner: "Agent provider",
  parse: parseProvider,
  render: renderProvider,
  rewrite: rewriteProvider,
  same: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  stamp: (provider) => provider,
};

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const code = (err: unknown): string | undefined => (err as NodeJS.ErrnoException | null)?.code;

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (err) {
    if (code(err) === "ENOENT") return null;
    throw err;
  }
}

let tmpCount = 0;
const tmpPathFor = (path: string): string => join(dirname(path), `.${basename(path)}.${process.pid}.${++tmpCount}.tmp`);

/** Write `text` to `path` only if nothing is there; false when something is. */
async function writeNew(path: string, text: string): Promise<boolean> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = tmpPathFor(path);
  try {
    await writeFile(tmp, text, "utf8");
  } catch (err) {
    throw writeFailure(path, err);
  }
  try {
    await link(tmp, path);
    return true;
  } catch (err) {
    if (code(err) === "EEXIST") return false;
    throw writeFailure(path, err);
  } finally {
    await unlink(tmp);
  }
}

/** A failed write as the caller reads it: the file it was for, never the temporary one, and the
 *  system's reason without the path it names (`EACCES: permission denied`). */
export function writeFailure(path: string, err: unknown): Error {
  const reason = message(err).split(", ")[0] ?? "";
  return new Error(`${path} could not be written (${reason})`);
}

/** Replace the file that holds `was`. `false`: it holds something else by now, as after an edit by hand, and stays. */
async function replaceWhile(was: string, path: string, text: string): Promise<boolean> {
  const tmp = tmpPathFor(path);
  try {
    await writeFile(tmp, text, "utf8");
  } catch (err) {
    throw writeFailure(path, err);
  }
  try {
    if ((await readText(path)) !== was) {
      await unlink(tmp);
      return false;
    }
    await rename(tmp, path);
    return true;
  } catch (err) {
    await unlink(tmp).catch(() => undefined);
    throw writeFailure(path, err);
  }
}

/** Tasks on one file run one after another. */
type Queue = <T>(key: string, task: () => Promise<T>) => Promise<T>;

function createQueue(chains: Map<string, Promise<unknown>>): Queue {
  return (key, task) => {
    const run = (chains.get(key) ?? Promise.resolve()).then(task);
    const settled = run.catch(() => undefined);
    chains.set(key, settled);
    void settled.then(() => {
      if (chains.get(key) === settled) chains.delete(key);
    });
    return run;
  };
}

interface Shared {
  dataDir: string;
  now: () => Date;
  log: (line: string) => void;
  queue: Queue;
  /** Read the file `key` names once more in a moment. */
  recheckLater: (key: string, reread: () => Promise<void>) => void;
}

/** What a change on disk under a kind's folder is told to. */
interface Watched {
  folder: string;
  /** What a path relative to the folder names: one id's file, every file, or none. */
  names(relative: string): { id: string } | "all" | null;
  reload(id: string): Promise<void>;
  reloadAll(): Promise<void>;
}

/** A kind's files, mirrored in memory. */
type Mirror<T> = FileSet<T> & Watched;

function openFileSet<T extends { id: string }>(kind: FileKind<T>, shared: Shared, emit: (id: string) => void): Mirror<T> {
  const { dataDir, now, log, queue, recheckLater } = shared;
  const folder = join(dataDir, kind.folder);
  const pathOf = (id: string): string => join(folder, kind.fileOf(id));
  const keyOf = (id: string): string => `${kind.folder}/${id}`;
  const held = new Map<string, Held<T>>();
  /** The text each held file was read from or written as: an event for the same text is no change. */
  const texts = new Map<string, string>();
  const listeners = new Set<(id: string) => void>();
  const changed = (id: string): void => {
    emit(id);
    for (const listener of listeners) listener(id);
  };

  /** Take the file's text as the value; says whether anything changed. */
  const take = (id: string, text: string | null): boolean => {
    if (text === null) {
      texts.delete(id);
      if (!held.delete(id)) return false;
      recheckLater(keyOf(id), () => reload(id));
      return true;
    }
    if (texts.get(id) === text) return false;
    texts.set(id, text);
    recheckLater(keyOf(id), () => reload(id));
    const parsed = kind.parse(id, text);
    held.set(id, parsed.ok ? { value: parsed.value, problem: null } : { value: null, problem: parsed.problem });
    if (!parsed.ok) log(`records: ${pathOf(id)} cannot be used: ${parsed.problem}`);
    return true;
  };

  const load = async (id: string): Promise<void> => {
    if (take(id, await readText(pathOf(id)))) changed(id);
  };
  const reload = (id: string): Promise<void> => queue(keyOf(id), () => load(id));

  return {
    folder: kind.folder,
    names(relative) {
      const id = kind.idAt(relative);
      if (id !== null) return { id };
      // An id's own folder appearing or going away names no file: every file is read again.
      return kind.ownFolders && !relative.includes(sep) ? "all" : null;
    },
    reload,
    async reloadAll() {
      let found: string[] = [];
      try {
        found = await kind.scan(folder);
      } catch (err) {
        if (code(err) !== "ENOENT") throw err;
      }
      const all = [...new Set([...held.keys(), ...found])];
      for (let i = 0; i < all.length; i += READ_BATCH) await Promise.all(all.slice(i, i + READ_BATCH).map(reload));
    },

    get: (id) => held.get(id),
    ids: () => [...held.keys()],
    text: (id) => texts.get(id) ?? null,

    create(value) {
      const { id } = value;
      return queue(keyOf(id), async () => {
        const text = kind.render(kind.stamp(value, now().toISOString()));
        if (!(await writeNew(pathOf(id), text))) {
          await load(id);
          return;
        }
        if (take(id, text)) changed(id);
      });
    },

    update(id, change) {
      const path = pathOf(id);
      const attempt = async (): Promise<T> => {
        const text = await readText(path);
        if (text === null) {
          if (take(id, null)) changed(id);
          throw new RecordError("missing", `${kind.owner} ${id} has no ${kind.what} file (${path})`);
        }
        const parsed = kind.parse(id, text);
        if (!parsed.ok) {
          if (take(id, text)) changed(id);
          throw new RecordError("unreadable", `The ${kind.what} ${path} cannot be used: ${parsed.problem}. Fix or delete the file.`);
        }
        const next = change(parsed.value);
        if (kind.same(next, parsed.value)) {
          if (take(id, text)) changed(id);
          return parsed.value;
        }
        const written = kind.stamp(next, now().toISOString());
        const nextText = kind.rewrite(text, written);
        if (!(await replaceWhile(text, path, nextText))) return attempt();
        if (take(id, nextText)) changed(id);
        return written;
      };
      return queue(keyOf(id), attempt);
    },

    remove(id) {
      return queue(keyOf(id), async () => {
        const path = pathOf(id);
        const text = await readText(path);
        try {
          await unlink(path);
        } catch (err) {
          if (code(err) !== "ENOENT") throw new Error(`${path} could not be removed (${message(err).split(", ")[0] ?? ""})`);
        }
        const own = dirname(path);
        // A folder that still holds something (another file of the id's) stays.
        if (own !== folder) await rmdir(own).catch(() => undefined);
        if (take(id, null)) changed(id);
        return text;
      });
    },

    restore(id, text) {
      return queue(keyOf(id), async () => {
        const path = pathOf(id);
        const parsed = kind.parse(id, text);
        if (!parsed.ok) throw new RecordError("unreadable", `The text to restore as ${path} cannot be used: ${parsed.problem}`);
        await mkdir(dirname(path), { recursive: true });
        while (!(await writeNew(path, text))) {
          const there = await readText(path);
          if (there === text || (there !== null && (await replaceWhile(there, path, text)))) break;
        }
        if (take(id, text)) changed(id);
      });
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export async function openRecordStore(options: RecordStoreOptions): Promise<RecordStore> {
  const { dataDir, log } = options;
  const sessionsDir = join(dataDir, SESSIONS_FOLDER);

  const listeners = new Set<(id: string | null) => void>();
  const emit = (id: string | null): void => {
    for (const listener of listeners) listener(id);
  };

  const chains = new Map<string, Promise<unknown>>();
  const queue = createQueue(chains);
  const SETTINGS_KEY = "\0settings";

  const rechecks = new Map<string, NodeJS.Timeout>();
  let stopped = false;
  const recheckLater = (key: string, reread: () => Promise<void>): void => {
    if (stopped) return;
    clearTimeout(rechecks.get(key));
    rechecks.set(
      key,
      setTimeout(() => {
        rechecks.delete(key);
        reread().catch((err: unknown) => log(`records: could not read ${dataDir}: ${message(err)}`));
      }, RECHECK_MS),
    );
  };

  const shared: Shared = { dataDir, now: options.now, log, queue, recheckLater };
  const records = openFileSet(RECORDS, shared, emit);
  const profiles = openFileSet(PROFILES, shared, () => undefined);
  const reports = openFileSet(REPORTS, shared, () => undefined);
  const providers = openFileSet(PROVIDERS, shared, () => undefined);
  const sets: readonly Watched[] = [records, profiles, reports, providers];

  // ── Settings ─────────────────────────────────────────────────────────────

  let settings: Parsed<AppSettings> = { ok: true, value: NO_SETTINGS };
  let settingsText: string | null = null;
  const reloadSettings = (): Promise<void> =>
    queue(SETTINGS_KEY, async () => {
      const text = await readText(join(dataDir, SETTINGS_FILE));
      if (text === settingsText) return;
      settingsText = text;
      recheckLater(SETTINGS_KEY, reloadSettings);
      settings = text === null ? { ok: true, value: NO_SETTINGS } : parseSettings(text);
      if (!settings.ok) log(`records: ${join(dataDir, SETTINGS_FILE)} cannot be used: ${settings.problem}`);
      emit(null);
    });

  const reloadAll = async (): Promise<void> => {
    await Promise.all(sets.map((set) => set.reloadAll()));
    await reloadSettings();
  };

  // ── Watching ─────────────────────────────────────────────────────────────

  let watcher: FSWatcher | null = null;
  let rewatchTimer: NodeJS.Timeout | null = null;
  let settleTimer: NodeJS.Timeout | null = null;
  /** What the gathered events name: of each set, ids or all its files; the settings; everything. */
  const pending = new Map<Watched, Set<string> | "all">();
  let settingsPending = false;
  let everything = false;

  const settle = (): void => {
    settleTimer ??= setTimeout(() => {
      settleTimer = null;
      const work: Promise<void>[] = [];
      if (everything) work.push(reloadAll());
      else {
        for (const [set, ids] of pending) {
          if (ids === "all") work.push(set.reloadAll());
          else for (const id of ids) work.push(set.reload(id));
        }
        if (settingsPending) work.push(reloadSettings());
      }
      pending.clear();
      settingsPending = false;
      everything = false;
      void Promise.all(work).catch((err: unknown) => log(`records: could not read ${dataDir}: ${message(err)}`));
    }, SETTLE_MS);
  };

  const onEvent = (filename: string | null): void => {
    if (filename === null || filename === "") everything = true;
    else if (filename === SETTINGS_FILE) settingsPending = true;
    else {
      const set = sets.find((s) => filename === s.folder || filename.startsWith(s.folder + sep));
      if (set === undefined) return;
      const named = filename === set.folder ? "all" : set.names(filename.slice(set.folder.length + 1));
      if (named === null) return;
      const ids = pending.get(set);
      if (named === "all") pending.set(set, "all");
      else if (ids === undefined) pending.set(set, new Set([named.id]));
      else if (ids !== "all") ids.add(named.id);
    }
    settle();
  };

  /** Listen first, then read: a change by hand between the two would be missed. */
  const watchAndRead = async (): Promise<void> => {
    await mkdir(sessionsDir, { recursive: true });
    if (stopped) return;
    watcher?.close();
    let hears = false;
    const next = watch(dataDir, { recursive: true }, (_event, filename) => {
      // What is told before the reading is in the reading.
      if (hears) onEvent(filename);
      hears = true;
    });
    next.on("error", (err) => {
      log(`records: watching ${dataDir} failed (${err.message}); watching again in ${REWATCH_MS} ms`);
      next.close();
      if (watcher === next) watcher = null;
      scheduleRewatch();
    });
    watcher = next;
    const isHeard = async (forMs: number): Promise<boolean> => {
      for (const until = performance.now() + forMs; !hears && !stopped && watcher === next && performance.now() < until; await wait(TOUCH_MS)) await utimes(sessionsDir, new Date(), new Date()).catch(() => undefined);
      return hears;
    };
    const heard = await isHeard(LISTEN_MS);
    await reloadAll();
    if (!heard)
      void isHeard(DEAF_MS)
        .then(async (late) => {
          if (late) await reloadAll();
          else if (!stopped && watcher === next) log(`records: ${dataDir} tells of no change; what is changed there by hand is seen at the next start`);
        })
        .catch((err: unknown) => log(`records: could not read ${dataDir}: ${message(err)}`));
  };

  const scheduleRewatch = (): void => {
    if (stopped) return;
    rewatchTimer ??= setTimeout(() => {
      rewatchTimer = null;
      watchAndRead().catch((err: unknown) => {
        log(`records: cannot watch ${dataDir}: ${message(err)}`);
        scheduleRewatch();
      });
    }, REWATCH_MS);
  };

  try {
    await watchAndRead();
  } catch (err) {
    log(`records: cannot watch ${dataDir}: ${message(err)}; trying again in ${REWATCH_MS} ms`);
    scheduleRewatch();
    await reloadAll();
  }

  // ── Writing ──────────────────────────────────────────────────────────────

  /** Change the settings from what the file holds then. */
  const rewriteSettings = (rewrite: (text: string | null) => string): Promise<void> => {
    const path = join(dataDir, SETTINGS_FILE);
    const attempt = async (): Promise<void> => {
      const text = await readText(path);
      if (text !== null) {
        const parsed = parseSettings(text);
        if (!parsed.ok) throw new RecordError("unreadable", `${path} cannot be used: ${parsed.problem}. Fix or delete the file.`);
      }
      const next = rewrite(text);
      if (next === text) return;
      if (!(text === null ? await writeNew(path, next) : await replaceWhile(text, path, next))) await attempt();
    };
    return queue(SETTINGS_KEY, attempt).then(reloadSettings);
  };

  /** Write one of the app's times into the settings, unless the file holds it already. */
  const writeTime = (key: keyof AppSettings, at: string): Promise<void> =>
    rewriteSettings((text) => {
      const held = text === null ? null : parseSettings(text);
      return text !== null && held?.ok === true && held.value[key] !== null ? text : settingsWithTime(text, key, at);
    });

  return {
    get: records.get,
    settings: () => settings,
    create: records.create,
    update: records.update,
    profiles,
    reports,
    providers,

    adopt: (adoptedAt) => writeTime("adoptedAt", adoptedAt),
    markFinishedSince: (at) => writeTime("finishedSince", at),

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async stop() {
      stopped = true;
      for (const timer of [rewatchTimer, settleTimer, ...rechecks.values()]) if (timer) clearTimeout(timer);
      watcher?.close();
      watcher = null;
      // The end of one write may begin the next.
      while (chains.size > 0) {
        await Promise.all(chains.values());
        await new Promise((resolve) => setImmediate(resolve));
      }
    },

    settingsText: () => settingsText,

    rewriteSettings,
  };
}
