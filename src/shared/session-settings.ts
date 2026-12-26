// The settings behind the sessions (ARCHITECTURE §3.8; docs/contracts/skills-and-settings.md "Session settings"): which sessions are
// watched, the transcript folders the user added to the agents' own, and the archive, with the numbers the Settings
// page shows beside each.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import { isSessionProvider, type SessionProvider } from "./sessions.ts";

/** Answers `SessionSettings`. */
export const SETTINGS_SESSIONS_METHOD = "settings.sessions";

/** Sets which sessions are watched; answers `SessionSettings`. */
export const SETTINGS_SET_WATCH_METHOD = "settings.setWatch";

/** Adds a folder to take transcripts from; answers `AddTranscriptFolderResult`. */
export const SETTINGS_ADD_TRANSCRIPT_FOLDER_METHOD = "settings.addTranscriptFolder";

/** Takes an added folder off the list, its files left as they are; answers `SessionSettings`. */
export const SETTINGS_REMOVE_TRANSCRIPT_FOLDER_METHOD = "settings.removeTranscriptFolder";

/** Turns the archive on or off; answers `SessionSettings`. */
export const SETTINGS_SET_ARCHIVE_METHOD = "settings.setArchive";

/** Published by the backend, unqualified, when what `settings.sessions` answers changed other than with the sessions;
 *  payload `SessionSettingsChanged`. */
export const SESSION_SETTINGS_CHANGED_EVENT = "sessionSettings.changed";

/** `all`: every session found; `workspace`: only those started in the workspace folder or below it, and any that Pomade
 *  holds now. */
export type WatchChoice = "all" | "workspace";

export const WATCH_CHOICES: readonly WatchChoice[] = ["all", "workspace"];

/** How long a session stays Done or Done–skip/Failed before it may be archived. */
export const ARCHIVE_AFTER_DAYS = 3;

/** A folder the app takes transcripts from. */
export type TranscriptFolder = {
  /** Absolute; the folder agents' folders are one row: `<workspace>/Agents/<any>/projects`, a `*` for the name. */
  path: string;
  /** As it is shown: workspace-relative inside the workspace, from `~` under the home folder, else absolute. */
  shown: string;
  provider: SessionProvider;
  /** `agent`: an agent's own, always read; `added`: the user's, which can be taken off. */
  source: "agent" | "added";
  /** How many agents' folders the row stands for; 0 for an added one. */
  agents: number;
  /** It is there now. The sessions of one that is not are still listed from the app's copies. */
  found: boolean;
  /** The listed sessions read from it: those that leave the list with it. */
  sessions: number;
};

/** Why a session old enough was left whole:
 *  - `in-use`: a tab, a Runner run or an agent provider holds it, or may, or its agent crashed and the user has not seen to it;
 *  - `recent`: a file of it was written in the last day, or it was just resumed;
 *  - `two-places`: transcripts of it are in two folders;
 *  - `not-copied`: its copy could not be brought up to date;
 *  - `copy-unreadable`: its copy cannot be read through;
 *  - `not-in-copy`, `differs`: a file on disk that the copy lacks, or holds otherwise;
 *  - `unfamiliar`: a symlink, a file with a second name, or anything else that is no plain file in the agent's folder;
 *  - `changed`: something about it changed while it was checked;
 *  - `not-removed`: the system refused. */
export const LEFT_REASONS = ["in-use", "recent", "two-places", "not-copied", "copy-unreadable", "not-in-copy", "differs", "unfamiliar", "changed", "not-removed"] as const;

export type LeftReason = (typeof LEFT_REASONS)[number];

export type LeftSession = {
  id: string;
  reason: LeftReason;
  /** One plain sentence, the file named where one is at fault. */
  detail: string;
};

export type ArchiveState = {
  on: boolean;
  afterDays: number;
  /** Sessions old enough now, their originals still in the agents' folders; counted whether the archive is on or off. */
  oldEnough: number;
  /** Sessions the app archived whose originals are still away: one put back by a resume leaves the count. */
  archived: number;
  /** What their originals took, in bytes. */
  freedBytes: number;
  /** Those of `oldEnough` that the last round left, with why. */
  left: LeftSession[];
  /** Why nothing is archived now although it is on; `null`: it is off, or nothing is in the way. */
  waiting: string | null;
};

export type SessionSettings = {
  /** Why none of it can be changed now; `null` while it can. The archive is off then. */
  off: string | null;
  /** The first walk of the transcripts is still running: every number may still grow. */
  indexing: boolean;
  watch: WatchChoice;
  /** How many sessions each choice lists. */
  sessions: Record<WatchChoice, number>;
  /** The agents' own first, then the added ones in the order they were added. */
  folders: TranscriptFolder[];
  archive: ArchiveState;
};

export type SetWatchParams = { watch: WatchChoice };

/** An absolute path, one from `~`, or a workspace-relative one. */
export type AddTranscriptFolderParams = { folder: string };

export type AddTranscriptFolderResult =
  | { ok: true; /** The added folder, absolute. */ path: string; settings: SessionSettings }
  | { ok: false; /** One plain sentence; nothing was written. */ reason: string };

/** `path`: an added folder's, as `TranscriptFolder` has it. */
export type RemoveTranscriptFolderParams = { path: string };

export type SetArchiveParams = { on: boolean };

export type SessionSettingsChanged = { epoch: string; revision: number };

export const isWatchChoice = (value: unknown): value is WatchChoice => (WATCH_CHOICES as readonly unknown[]).includes(value);

// ── Checks for values that crossed the broker ──────────────────────────────

type Shape = Record<string, unknown>;

const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

const isFolder = (v: unknown): boolean =>
  isObject(v) && isText(v.path) && isText(v.shown) && isSessionProvider(v.provider) && (v.source === "agent" || v.source === "added") && isCount(v.agents) && typeof v.found === "boolean" && isCount(v.sessions);

const isLeft = (v: unknown): boolean => isObject(v) && isText(v.id) && (LEFT_REASONS as readonly unknown[]).includes(v.reason) && isText(v.detail);

const isArchive = (v: unknown): boolean =>
  isObject(v) &&
  typeof v.on === "boolean" &&
  isCount(v.afterDays) &&
  isCount(v.oldEnough) &&
  isCount(v.archived) &&
  isCount(v.freedBytes) &&
  Array.isArray(v.left) &&
  v.left.every(isLeft) &&
  (v.waiting === null || isText(v.waiting));

/** True for a well-formed `SessionSettings`. */
export function isSessionSettings(value: unknown): value is SessionSettings {
  return (
    isObject(value) &&
    (value.off === null || isText(value.off)) &&
    typeof value.indexing === "boolean" &&
    isWatchChoice(value.watch) &&
    isObject(value.sessions) &&
    isCount(value.sessions.all) &&
    isCount(value.sessions.workspace) &&
    Array.isArray(value.folders) &&
    value.folders.every(isFolder) &&
    isArchive(value.archive)
  );
}

/** True for a well-formed `settings.addTranscriptFolder` answer. */
export function isAddTranscriptFolderResult(value: unknown): value is AddTranscriptFolderResult {
  if (!isObject(value)) return false;
  return value.ok === true ? isText(value.path) && isSessionSettings(value.settings) : value.ok === false && isText(value.reason);
}
