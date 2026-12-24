// Every agent session on this Mac, kept current: the stores' transcripts parsed into summaries
// (ARCHITECTURE §2.2–2.3), each new or grown transcript re-parsed from where it stopped.
//
// Watching: one recursive `fs.watch` per store root. On macOS that is one FSEvents stream per root
// — no descriptor per file or folder, so hundreds of transcripts carry no EMFILE risk, and events
// arrive within milliseconds. The stream starts on a thread of its own, so a root is walked when
// its watch starts and once more `STREAM_START_MS` later, for what changed before events flowed. An event names a path; the path is stat'ed and read from its parsed
// offset, so a coalesced, repeated or missed-detail event only costs a stat. FSEvents may swallow a
// second change to a path that changed moments before, so a transcript that changed is read once
// more `RECHECK_MS` later, until a read finds nothing new. A root that does not
// exist yet (an agent that never ran, no Codex) cannot be watched: a 2 s tick checks for it, and
// for roots that went away or roster changes (a folder agent added or removed). The Codex date tree
// is walked once when its root is first watched, then followed by its events.
//
// A summary's agent is the agent its store belongs to (`StoreAgents`, the roster's `storeAgent`):
// when that changes — a re-link, its Undo — every summary of the store changes with it, at once.
//
// Sub-agents' transcripts are read the same way and add what they spent to the session that started
// them (`families.ts`); they have no summary of their own. Claude Code's lie in their session's folder
// and are many times the sessions' size, so they wait: the sessions are parsed first and listed at
// once, and what their sub-agents spent joins them as it is read. While that first fill runs, two are read at a
// time and the sessions' sums move at most every `FILL_MS`.
//
// A transcript whose original is gone is read from the app's copy of its session (`held-copies.ts`), in its
// original's place, so it stays the same entry: nothing leaves the list in between, and what was parsed of the
// original counts for the copy when both hold the same. The original wins while it is there: a copy stands in only for
// a file that is not on disk, and for none of its session's while that session's transcript is in another place. On a
// start the copies come after every original was read, since only then it is known which are gone. A folder that is no
// agent's any more is not read, so its sessions come from their copies too.
//
// The folders the user added (`AddedFolders`) are stores like the others. One that is gone for a while, as a disk that is
// not plugged in, leaves its sessions to their copies; one the user took off the list takes them along, copies and all. A
// session that is in its agent's own folder, or was, never gives way to a transcript in an added one.
//
// Reads run a few at a time, each opening and closing its file. Summaries carry a revision; the
// API answers the changes since a caller's revision, and a change notice goes out at most every
// `NOTIFY_MS`. The parse index is saved at most every `SAVE_MS` while things change, and on stop.

import { randomUUID } from "node:crypto";
import { watch, type FSWatcher } from "node:fs";
import { stat } from "node:fs/promises";
import { join, sep } from "node:path";

import type { SessionProvider, SessionSummary, SessionsChanged, SessionsSince } from "../../shared/sessions.ts";
import { createFamilies } from "./families.ts";
import { readIndex, writeIndex, type FileMark, type IndexedFile } from "./index-file.ts";
import {
  BUILTIN_CODEX,
  addedRoot,
  builtinRoots,
  folderAgentRoots,
  listSessionFiles,
  mayHoldSessions,
  sessionFileAt,
  type SessionFile,
  type StoreRoot,
} from "./roots.ts";
import { createHeldCopies, isAllOf, markOf, type Copies, type HeldFile } from "./held-copies.ts";
import { summarize, type CodexLimits, type SessionState } from "./session-state.ts";
import { beyondTurns } from "./recorded.ts";
import { mergeTimelines, type Spending } from "./timeline.ts";
import { parseCopied, readTranscript, type ReadOptions } from "./transcript-file.ts";

/** Reads in flight at once. */
const CONCURRENCY = 4;
/** How many of them may be Claude Code sub-agents' transcripts: a session that grows never waits for one. */
const SUBAGENT_CONCURRENCY = 2;
/** How often sessions' sums move while the first walk's sub-agents are read. */
const FILL_MS = 1000;
/** How long events gather before their paths are read. */
const SETTLE_MS = 40;
const NOTIFY_MS = 150;
const SAVE_MS = 5000;
const TICK_MS = 2000;
/** How long after a transcript changed it is read once more (FSEvents may swallow the next change). */
const RECHECK_MS = 500;
/** How long after a root's watch starts it is walked once more: the FSEvents stream starts on its
 *  own thread, and what changes before it runs reaches no event. */
const STREAM_START_MS = 1000;

/** Which agent each store's sessions belong to. */
export interface StoreAgents {
  /** The agent the sessions in `root` belong to. */
  agentOf(root: StoreRoot): string;
  /** The folders under `Agents/` that hold a store without being an agent: the agent providers' own. */
  otherFolders(): readonly string[];
  /** Called after the answer of `agentOf` may have changed; returns an unsubscribe function. */
  onChange(listener: () => void): () => void;
}

/** The folders the user added to the agents' own. */
export interface AddedFolders {
  folders(): readonly { path: string; provider: SessionProvider }[];
  onChange(listener: () => void): () => void;
}

export interface SessionStoreOptions {
  /** The user's home: the built-in stores are under it. `null`: no built-in stores. */
  home: string | null;
  /** The open workspace: folder agents' stores are under its `Agents/`. `null`: none. */
  workspace: string | null;
  /** Machine-local state: the parse index. */
  stateDir: string;
  agents: StoreAgents;
  /** Absent: none. */
  added?: AddedFolders;
  /** The app's copies of the transcripts; `null`: none are kept. */
  copies: Copies | null;
  log: (line: string) => void;
}

/** The summaries, whole or as the changes since a revision. */
export interface SummariesAnswer {
  /** Names one store run; revisions count within it. */
  epoch: string;
  revision: number;
  /** True: `summaries` is every session's — replace the copy. False: only the changes since `since`. */
  full: boolean;
  summaries: SessionSummary[];
  /** Transcripts whose summary is gone since `since` (always empty when `full`). */
  removed: string[];
  /** True while the first walk of the stores is still running. Sub-agents' transcripts are not waited for:
   *  what they spent may still be joining the summaries. */
  indexing: boolean;
}

export interface SessionStore {
  /** Summaries since `since`, or all of them. */
  answer(since?: SessionsSince): SummariesAnswer;
  /** Called (coalesced) after summaries changed; returns an unsubscribe function. */
  onChange(listener: (changed: SessionsChanged) => void): () => void;
  /** The newest limits a Codex session of the agent of `configDir` recorded (`null`: the built-in agent);
   *  a sub-agent's rollout may repeat its parent's old records under new times, so it is left out. */
  codexLimits(configDir: string | null): CodexLimits | null;
  /** When the session of a transcript (its summary's `transcript`) was active and what it and its sub-agents
   *  spent then, the money beyond their turns included; `null` when the transcript is not known, or is a sub-agent's. */
  spendingOf(transcript: string): Spending | null;
  /** Read a transcript once more now, for what no event told of yet; resolves once that is in the
   *  summaries, at once for one the store does not know. */
  reread(transcript: string): Promise<void>;
  /** The transcripts of the sub-agents a session started, by its own (its summary's `transcript`). */
  subAgentsOf(transcript: string): string[];
  /** The store a session's transcript is in, or was; `null`: the app does not know the transcript, or no longer reads that store. */
  rootOf(transcript: string): StoreRoot | null;
  /** Resolves once every session the first walk of the stores found is parsed. */
  readonly indexed: Promise<void>;
  /** Resolves once the sub-agents' transcripts that walk found are parsed too. */
  readonly filled: Promise<void>;
  /** Stop watching and save the index. */
  stop(): Promise<void>;
}

interface Entry {
  file: SessionFile;
  mark: FileMark;
  state: SessionState;
  /** Read from the app's copy: the original is gone. */
  copied: boolean;
  /** `null` for a sub-agent's transcript (`state.excluded`). */
  summary: SessionSummary | null;
  /** What the session spent and when, its sub-agents' part in it; a sub-agent's own. */
  spending: Spending;
  revision: number;
}

interface WatchedRoot {
  root: StoreRoot;
  watcher: FSWatcher | null;
  /** The walk once the watch is surely running. */
  catchUp: ReturnType<typeof setTimeout> | null;
}

const isInside = (folder: string, path: string): boolean => path === folder || path.startsWith(folder + sep);

async function exists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

export async function startSessionStore(options: SessionStoreOptions): Promise<SessionStore> {
  const { home, workspace, stateDir, agents, added, copies, log } = options;
  const epoch = randomUUID();
  let revision = 0;
  let stopped = false;
  /** Read after an await: `stop()` may have run meanwhile. */
  const isStopped = (): boolean => stopped;
  /** True until every session of the first walk of every root is parsed. */
  let indexing = true;
  /** True until its sub-agents' transcripts are, too. */
  let filling = true;
  /** False until the first reconcile queued every root's walk. */
  let walking = false;
  let reconciling = false;

  const entries = new Map<string, Entry>();
  const removed = new Map<string, number>();
  /** Parsed marks from the last run, taken over by each file's first read. */
  const carried = await readIndex(stateDir);
  const families = createFamilies();
  const roots = new Map<string, WatchedRoot>();
  const held = createHeldCopies();
  /** The copies whose files only unpacking them tells. */
  const unsure: string[] = [];
  /** Session id → its transcripts that are on disk. */
  const originals = new Map<string, Set<string>>();
  /** The copies' part of the first walk: it waits for the originals, then runs once. */
  let copiesIn: "waiting" | "coming" | "in" = copies === null ? "in" : "waiting";

  const pendingFiles = new Map<string, SessionFile>();
  const pendingSubAgents = new Map<string, SessionFile>();
  /** Transcripts to read from their start, whatever was parsed of them. */
  const afresh = new Set<string>();
  const pendingFolders = new Map<string, { root: StoreRoot; folder: string }>();
  /** Called once a read that starts from now on is over, by path. */
  const rereads = new Map<string, (() => void)[]>();
  const inFlight = new Set<string>();
  const subAgentsInFlight = new Set<string>();
  /** By session, the transcripts to read from its copy: the sessions' own, and Claude Code sub-agents'. */
  const pendingUnpack = new Map<string, Set<string>>();
  const pendingSubAgentUnpack = new Map<string, Set<string>>();
  let unpacking = false;
  let settleTimer: NodeJS.Timeout | null = null;
  const rechecks = new Map<string, NodeJS.Timeout>();

  const listeners = new Set<(changed: SessionsChanged) => void>();
  let notifyTimer: NodeJS.Timeout | null = null;
  let saveTimer: NodeJS.Timeout | null = null;
  /** Sessions whose sub-agents' share changed since their summaries were made. */
  const shareChanged = new Set<string>();
  let shareTimer: NodeJS.Timeout | null = null;
  let resolveIndexed = (): void => {};
  const indexed = new Promise<void>((resolve) => {
    resolveIndexed = resolve;
  });
  let resolveFilled = (): void => {};
  const filled = new Promise<void>((resolve) => {
    resolveFilled = resolve;
  });

  // ── Changes out ──────────────────────────────────────────────────────────

  const saveLater = (): void => {
    saveTimer ??= setTimeout(() => void save(), SAVE_MS);
  };

  const changed = (): void => {
    revision += 1;
    notifyTimer ??= setTimeout(() => {
      notifyTimer = null;
      const payload = { epoch, revision };
      for (const listener of listeners) listener(payload);
    }, NOTIFY_MS);
    saveLater();
  };

  /** Saves run one after another, each writing the entries as they are when it starts. */
  let saving = Promise.resolve();
  const save = (): Promise<void> => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    saving = saving.then(async () => {
      // What the last run parsed and this one has not come to yet stays.
      const files = new Map<string, IndexedFile>(carried);
      for (const [path, entry] of entries) files.set(path, { mark: entry.mark, state: entry.state });
      for (const path of afresh) files.delete(path);
      try {
        await writeIndex(stateDir, files);
      } catch (err) {
        log(`sessions: could not save the parse index: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
    return saving;
  };

  /** The summary and spending of a transcript: a session's hold what its sub-agents spent. */
  const compose = ({ file, state, copied }: Pick<Entry, "file" | "state" | "copied">): Pick<Entry, "summary" | "spending"> => {
    if (state.excluded) return { summary: null, spending: { turns: state.timeline, beyond: {} } };
    const started = families.subAgentsOf(file.path);
    const subAgents = mergeTimelines(started.map((s) => s.timeline));
    // Of two sessions one of which is a copy, the copy's total starts with the other's.
    const beyond = families.copiesOf(file.path).length > 0 ? {} : beyondTurns(state, file.fileId, started);
    return {
      summary: summarize(state, { fileId: file.fileId, provider: file.root.provider, agent: agents.agentOf(file.root), transcript: file.path, fromCopy: copied, addedFolder: file.root.added ? file.root.path : null }, subAgents, beyond),
      spending: { turns: started.length === 0 ? state.timeline : mergeTimelines([state.timeline, subAgents]), beyond },
    };
  };

  const moveShares = (): void => {
    if (shareTimer) clearTimeout(shareTimer);
    shareTimer = null;
    for (const path of shareChanged) {
      const entry = entries.get(path);
      if (entry === undefined) continue;
      const next = compose(entry);
      if (JSON.stringify(next) === JSON.stringify({ summary: entry.summary, spending: entry.spending })) continue;
      changed();
      Object.assign(entry, next, { revision });
    }
    shareChanged.clear();
  };

  /** What counts to the session of `path` changed; `null`: to none. */
  const shareMoved = (path: string | null): void => {
    if (path === null) return;
    shareChanged.add(path);
    if (!filling) moveShares();
    else shareTimer ??= setTimeout(moveShares, FILL_MS);
  };

  /** The entry of `path` changed from `before` to `after`: whether its session has an original on disk may have, too. */
  const placed = (path: string, before: Entry | null, after: Entry | null): void => {
    const was = before === null || before.copied ? null : (before.summary?.id ?? null);
    const is = after === null || after.copied ? null : (after.summary?.id ?? null);
    if (was === is) return;
    if (was !== null) {
      const paths = originals.get(was);
      paths?.delete(path);
      if (paths?.size === 0) originals.delete(was);
      bringIn(was);
    }
    if (is === null) return;
    originals.set(is, (originals.get(is) ?? new Set()).add(path));
    // Its copy stands in for a transcript in another place no more.
    for (const { file } of held.of(is)) if (entries.get(file.path)?.copied === true && standIn(file.path) === null) drop(file.path);
  };

  /** What the copies have for a transcript that is not on disk; `null`: nothing, its session's transcript is in another
   *  place, or it was in a folder the user took off the list. */
  const standIn = (path: string): HeldFile | null => {
    const one = held.at(path);
    if (one === null) return null;
    const { root } = one.file;
    if (root.added && !(added?.folders() ?? []).some((folder) => folder.path === root.path)) return null;
    const elsewhere = [...(originals.get(one.id) ?? [])].some((other) => other !== one.transcript && (root.added === true || entries.get(other)?.file.root.added !== true));
    return elsewhere ? null : one;
  };

  /** Look for the transcripts of a session's copy that have no entry. */
  const bringIn = (id: string): void => {
    if (copiesIn !== "in") return;
    let any = false;
    for (const { file, copied } of held.of(id)) {
      if (entries.has(file.path)) continue;
      const known = carried.get(file.path);
      if (known !== undefined && isAllOf(known.mark, copied)) families.restore(file, known.state);
      queueFile(file);
      any = true;
    }
    if (any) settle();
  };

  const drop = (path: string): void => {
    carried.delete(path);
    afresh.delete(path);
    const entry = entries.get(path);
    const session = families.sessionOf(path);
    const twins = families.twinsOf(path);
    families.delete(path);
    if (session !== path) shareMoved(session);
    for (const twin of twins) shareMoved(families.sessionOf(twin));
    if (entry === undefined) return;
    entries.delete(path);
    placed(path, entry, null);
    saveLater();
    if (entry.summary === null) return;
    changed();
    removed.set(path, revision);
  };

  // ── Reading ──────────────────────────────────────────────────────────────

  const queueFile = (file: SessionFile): void => {
    (file.sessionFolder === null ? pendingFiles : pendingSubAgents).set(file.path, file);
  };

  const recheckLater = (file: SessionFile): void => {
    clearTimeout(rechecks.get(file.path));
    rechecks.set(
      file.path,
      setTimeout(() => {
        rechecks.delete(file.path);
        queueFile(file);
        settle();
      }, RECHECK_MS),
    );
  };

  const read = async (file: SessionFile): Promise<void> => {
    const known = entries.get(file.path);
    const again = afresh.has(file.path);
    const previous = again ? null : (known ?? carried.get(file.path) ?? null);
    const result = roots.has(file.root.path)
      ? await readTranscript(file.root.provider, file.path, previous, {
          ...readingOf(file),
          writtenAt: (size) => {
            const copied = held.at(file.path)?.copied;
            return copied?.size === size ? copied.mtimeMs : null;
          },
        })
      : { kind: "gone" as const };
    if (isStopped()) return;
    if (result.kind === "gone") {
      readCopy(file);
      return;
    }
    if (result.kind === "unchanged" && known) return;
    const { mark, state } = result.kind === "parsed" ? result : (previous as IndexedFile);
    if (result.kind === "parsed") {
      if (!again) recheckLater(file);
      if (!settled(file, state, again)) return;
    } else {
      families.restore(file, state);
    }
    enter({ file, mark, state, copied: false });
  };

  const readingOf = (file: SessionFile): Pick<ReadOptions, "subAgent" | "elsewhere"> => ({
    subAgent: file.sessionFolder !== null,
    elsewhere: (state, key) => families.countedElsewhere(file, state, key),
  });

  /** Settle what a transcript just parsed counts against the others, which may have to be read again; false: it is itself to be read again. */
  const settled = (file: SessionFile, state: SessionState, again: boolean): boolean => {
    const toRepeat = families.set(file, state);
    for (const path of toRepeat ?? [file.path]) {
      afresh.add(path);
      const other = path === file.path ? file : (entries.get(path)?.file ?? sessionFileAt(file.root, path));
      if (other !== null) queueFile(other);
    }
    if (toRepeat === null) return false;
    if (again) afresh.delete(file.path);
    return true;
  };

  /** Take a transcript as it was read. */
  const enter = (read: Pick<Entry, "file" | "mark" | "state" | "copied">): void => {
    const { path } = read.file;
    const before = entries.get(path) ?? null;
    carried.delete(path);
    removed.delete(path);
    if (read.state.excluded) saveLater();
    else changed();
    const entry = { ...read, ...compose(read), revision };
    entries.set(path, entry);
    placed(path, before, entry);
    if (read.state.excluded) shareMoved(families.sessionOf(path));
    else for (const twin of families.twinsOf(path)) shareMoved(twin);
  };

  // ── From the copies ──────────────────────────────────────────────────────

  /** A transcript is not on disk: take it from the app's copy, or let it go. What was parsed of it before stands until the
   *  copy is read, and for good when the copy holds the same. */
  const readCopy = (file: SessionFile): void => {
    const { path } = file;
    const one = standIn(path);
    if (one === null) {
      drop(path);
      return;
    }
    const known = entries.get(path);
    const previous = afresh.has(path) ? undefined : (known ?? carried.get(path));
    if (previous === undefined || !isAllOf(previous.mark, one.copied)) {
      const pending = file.sessionFolder === null ? pendingUnpack : pendingSubAgentUnpack;
      pending.set(one.id, (pending.get(one.id) ?? new Set()).add(path));
      return;
    }
    if (known?.copied === true) return;
    families.restore(file, previous.state);
    enter({ file, mark: markOf(one.copied, previous.mark.offset), state: previous.state, copied: true });
  };

  /** Read the transcripts at `paths` from the copy of session `id`, in one pass. */
  const unpack = async (id: string, paths: ReadonlySet<string>): Promise<void> => {
    if (copies === null) return;
    const wanted = new Map([...paths].flatMap((path) => {
      const one = standIn(path);
      return one?.id === id ? [[one.copied.path, one.file] as const] : [];
    }));
    await copies.read(
      id,
      async (copied, content) => {
        const file = wanted.get(copied.path);
        if (file === undefined || isStopped()) return;
        const before = entries.get(file.path);
        const again = afresh.has(file.path);
        const { offset, state } = await parseCopied(file.root.provider, untilStopped(content), copied.mtimeMs, readingOf(file));
        // The original came back, or another copy was made, while this one was read.
        if (entries.get(file.path) !== before || standIn(file.path)?.copied.sha256 !== copied.sha256) {
          queueFile(file);
          return;
        }
        if (settled(file, state, again)) enter({ file, mark: markOf(copied, offset), state, copied: true });
      },
      new Set(wanted.keys()),
    );
  };

  async function* untilStopped(content: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
    for await (const chunk of content) {
      if (isStopped()) throw new Error("the backend stopped");
      yield chunk;
    }
  }

  const unpackNext = (pending: Map<string, Set<string>>): void => {
    const [next] = pending;
    if (unpacking || next === undefined) return;
    const [id, paths] = next;
    pending.delete(id);
    unpacking = true;
    unpack(id, paths)
      .catch((err: unknown) => {
        if (!isStopped()) log(`sessions: could not read the copy of ${id}: ${err instanceof Error ? err.message : String(err)}`);
      })
      .finally(() => {
        unpacking = false;
        pump();
      });
  };

  /** Bring in, once, every session whose original is gone. */
  const bringInAll = async (): Promise<void> => {
    if (copies === null) return;
    for (const id of unsure) await learn(id);
    copiesIn = "in";
    for (const id of held.ids()) bringIn(id);
  };

  /** Take what the copy of `id` holds now. */
  const learn = async (id: string): Promise<string[]> => {
    try {
      const facts = (await copies?.get(id)) ?? null;
      return facts === null ? [] : held.set(facts);
    } catch (err) {
      log(`sessions: could not read the copy of ${id}: ${err instanceof Error ? err.message : String(err)}`);
      return [];
    }
  };

  /** Copies are taken in the order they were written. */
  let learning = Promise.resolve();
  const onCopy = (id: string): void => {
    learning = learning.then(async () => {
      const places = await learn(id);
      if (isStopped()) return;
      for (const path of places) {
        const entry = entries.get(path);
        if (entry?.copied === true) queueFile(entry.file);
      }
      bringIn(id);
      settle();
    });
  };

  /** Give every summary the agent its store belongs to now. */
  const reassign = (): void => {
    for (const entry of entries.values()) {
      if (entry.summary === null) continue;
      const agent = agents.agentOf(entry.file.root);
      if (entry.summary.agent === agent) continue;
      changed();
      entry.summary = { ...entry.summary, agent };
      entry.revision = revision;
    }
  };

  const rescan = async (root: StoreRoot, folder: string): Promise<void> => {
    for (const file of await listSessionFiles(root, folder)) {
      const known = entries.has(file.path) ? undefined : carried.get(file.path);
      if (known !== undefined) families.restore(file, known.state);
      queueFile(file);
    }
    // Known transcripts under a folder that changed may be gone with it.
    for (const entry of entries.values()) {
      if (entry.file.root === root && isInside(folder, entry.file.path)) queueFile(entry.file);
    }
  };

  const pump = (): void => {
    if (stopped) return;
    for (const [key, { root, folder }] of pendingFolders) {
      pendingFolders.delete(key);
      inFlight.add(key);
      void rescan(root, folder).finally(() => {
        inFlight.delete(key);
        pump();
      });
    }
    readPending(pendingFiles, inFlight, () => inFlight.size + subAgentsInFlight.size < CONCURRENCY);
    const quiet = walking && inFlight.size === 0 && pendingFiles.size === 0 && pendingFolders.size === 0;
    // All that is wanted of one copy is known by now, so one pass over it does.
    if (quiet) unpackNext(pendingUnpack);
    if (quiet && copiesIn === "waiting") {
      copiesIn = "coming";
      void bringInAll().finally(pump);
      return;
    }
    const walked = quiet && copiesIn === "in" && pendingUnpack.size === 0 && !unpacking;
    if (indexing && walked) {
      indexing = false;
      changed();
      void save();
      resolveIndexed();
    }
    if (indexing) return;
    readPending(pendingSubAgents, subAgentsInFlight, () => subAgentsInFlight.size < SUBAGENT_CONCURRENCY && inFlight.size + subAgentsInFlight.size < CONCURRENCY);
    if (pendingSubAgents.size === 0 && subAgentsInFlight.size === 0) unpackNext(pendingSubAgentUnpack);
    if (filling && walked && !unpacking && pendingSubAgents.size === 0 && subAgentsInFlight.size === 0) {
      // What is left of the last run is gone from the stores, or could not be read.
      for (const path of [...carried.keys()]) drop(path);
      filling = false;
      moveShares();
      families.trim();
      void save();
      resolveFilled();
    }
  };

  const readPending = (pending: Map<string, SessionFile>, reading: Set<string>, free: () => boolean): void => {
    for (const [path, file] of pending) {
      if (!free()) break;
      if (reading.has(path)) continue;
      pending.delete(path);
      reading.add(path);
      const waiting = rereads.get(path) ?? [];
      rereads.delete(path);
      read(file)
        .catch((err: unknown) => log(`sessions: could not read ${path}: ${err instanceof Error ? err.message : String(err)}`))
        .finally(() => {
          reading.delete(path);
          for (const done of waiting) done();
          pump();
        });
    }
  };

  const settle = (): void => {
    settleTimer ??= setTimeout(() => {
      settleTimer = null;
      pump();
    }, SETTLE_MS);
  };

  const queueFolder = (root: StoreRoot, folder: string): void => {
    pendingFolders.set(`${root.path}\0${folder}`, { root, folder });
  };

  // ── Watching ─────────────────────────────────────────────────────────────

  const onEvent = (root: StoreRoot, filename: string | null): void => {
    if (filename === null) {
      queueFolder(root, root.path);
    } else {
      const path = join(root.path, filename);
      const file = sessionFileAt(root, path);
      if (file) queueFile(file);
      else if (mayHoldSessions(root, path)) queueFolder(root, path);
    }
    settle();
  };

  const unwatch = (watched: WatchedRoot): void => {
    watched.watcher?.close();
    watched.watcher = null;
    if (watched.catchUp !== null) clearTimeout(watched.catchUp);
    watched.catchUp = null;
  };

  /** Start watching a root that exists, then walk it. */
  const watchRoot = (watched: WatchedRoot): void => {
    const { root } = watched;
    try {
      watched.watcher = watch(root.path, { recursive: true }, (_event, filename) => onEvent(root, filename));
    } catch (err) {
      log(`sessions: cannot watch ${root.path}: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    watched.watcher.on("error", (err) => {
      log(`sessions: watching ${root.path} failed (${err.message}); retrying`);
      unwatch(watched);
    });
    queueFolder(root, root.path);
    watched.catchUp = setTimeout(() => {
      watched.catchUp = null;
      queueFolder(root, root.path);
      settle();
    }, STREAM_START_MS);
  };

  /** Bring the roots in line with the roster and with what exists on disk. */
  const reconcile = async (): Promise<void> => {
    if (reconciling) return;
    reconciling = true;
    try {
      await reconcileRoots();
    } finally {
      reconciling = false;
    }
    walking = true;
    pump();
  };

  const reconcileRoots = async (): Promise<void> => {
    const own = [...(home === null ? [] : builtinRoots(home)), ...(workspace === null ? [] : await folderAgentRoots(workspace, agents.otherFolders()))];
    if (isStopped()) return;
    // An agent's own folder is that, whatever the list says.
    const wanted = new Map([...(added?.folders() ?? []).map(({ path, provider }) => addedRoot(path, provider)), ...own].map((root) => [root.path, root]));
    for (const [path, watched] of roots) {
      const next = wanted.get(path);
      if (next !== undefined && next.added === watched.root.added && next.provider === watched.root.provider) continue;
      unwatch(watched);
      roots.delete(path);
      for (const [file, entry] of entries) {
        if (entry.file.root.path !== path) continue;
        if (next !== undefined || held.at(file) === null) drop(file);
        else queueFile(entry.file);
      }
    }
    for (const root of wanted.values()) {
      if (roots.has(root.path)) continue;
      roots.set(root.path, { root, watcher: null, catchUp: null });
      if (root.added) for (const id of held.ids()) if (held.of(id)[0]?.file.root.path === root.path) bringIn(id);
    }
    for (const watched of roots.values()) {
      const present = await exists(watched.root.path);
      if (isStopped()) return;
      if (present && watched.watcher === null) watchRoot(watched);
      else if (!present && watched.watcher !== null) {
        unwatch(watched);
        queueFolder(watched.root, watched.root.path);
      }
    }
  };

  // Before anything is read: a copy says when a file that was put back from it had been written.
  if (copies !== null) {
    try {
      const copied = await copies.glance();
      for (const facts of copied.known) held.set(facts);
      unsure.push(...copied.unsure);
    } catch (err) {
      log(`sessions: could not look at the copies: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const unsubscribeCopies = copies?.onWrite(onCopy);

  const started = Date.now();
  const unsubscribeAgents = agents.onChange(reassign);
  const unsubscribeAdded = added?.onChange(() => void reconcile());
  await reconcile();
  const tick = setInterval(() => void reconcile(), TICK_MS);
  void indexed.then(() => {
    let sessions = 0;
    let transcripts = 0;
    let malformed = 0;
    let fromCopies = 0;
    for (const entry of entries.values()) {
      if (entry.file.sessionFolder === null) transcripts += 1;
      if (entry.summary === null) continue;
      sessions += 1;
      if (entry.copied) fromCopies += 1;
      malformed += entry.summary.malformedLines;
    }
    log(`sessions: ${sessions} sessions from ${transcripts} transcripts indexed in ${Date.now() - started} ms; ${malformed} malformed lines`);
    if (fromCopies > 0) log(`sessions: ${fromCopies} of them from the app's copies, their originals gone`);
  });
  void filled.then(() => {
    const read = [...entries.values()].filter((entry) => entry.file.sessionFolder !== null).length;
    if (read > 0) log(`sessions: ${read} sub-agents' transcripts counted to their sessions after ${Date.now() - started} ms`);
  });

  return {
    answer(since) {
      const after = since !== undefined && since.epoch === epoch && since.revision <= revision ? since.revision : null;
      const summaries: SessionSummary[] = [];
      for (const entry of entries.values()) {
        if (entry.summary !== null && (after === null || entry.revision > after)) summaries.push(entry.summary);
      }
      const gone = after === null ? [] : [...removed].filter(([, at]) => at > after).map(([path]) => path);
      return { epoch, revision, full: after === null, summaries, removed: gone, indexing };
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    codexLimits(configDir) {
      let newest: CodexLimits | null = null;
      for (const { file, state } of entries.values()) {
        const { codexLimits: limits, excluded } = state;
        if (limits === null || excluded || file.root.added || (configDir === null ? file.root.folderAgent !== BUILTIN_CODEX : file.root.configDir !== configDir)) continue;
        if (newest === null || Date.parse(limits.at) > Date.parse(newest.at)) newest = limits;
      }
      return newest;
    },
    spendingOf(transcript) {
      const entry = entries.get(transcript);
      return entry === undefined || entry.summary === null ? null : entry.spending;
    },
    reread(transcript) {
      const file = entries.get(transcript)?.file;
      if (file === undefined || stopped) return Promise.resolve();
      return new Promise((resolve) => {
        rereads.set(transcript, [...(rereads.get(transcript) ?? []), resolve]);
        queueFile(file);
        pump();
      });
    },
    subAgentsOf: (transcript) => families.subAgentPathsOf(transcript),
    rootOf: (transcript) => roots.get(entries.get(transcript)?.file.root.path ?? "")?.root ?? null,
    indexed,
    filled,
    async stop() {
      if (stopped) return;
      stopped = true;
      for (const waiting of rereads.values()) for (const done of waiting) done();
      rereads.clear();
      clearInterval(tick);
      unsubscribeAgents();
      unsubscribeAdded?.();
      unsubscribeCopies?.();
      for (const timer of [settleTimer, notifyTimer, shareTimer, ...rechecks.values()]) if (timer) clearTimeout(timer);
      for (const watched of roots.values()) unwatch(watched);
      await save();
    },
  };
}
