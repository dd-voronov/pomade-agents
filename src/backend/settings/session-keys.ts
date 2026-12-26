// The settings behind the sessions in `settings.yaml` (ARCHITECTURE §3.8, §4), read from the file's text and written back
// into it:
//
//     watch: workspace                  # absent: every session found
//     transcriptFolders:
//       - { path: ~/old-laptop/projects, provider: claude-code }
//     archive: true                     # absent: off
//
// The archive is on for the word `true` alone; any other value makes the file unusable, and then it is off. Writing goes
// through the `yaml` library's document model, so the file's other keys, its comments and its order stay.

import { isAbsolute, join, normalize, relative, sep } from "node:path";

import { isMap, parseDocument, type Document } from "yaml";

import { isSessionProvider, type SessionProvider } from "../../shared/sessions.ts";
import { isWatchChoice, type WatchChoice } from "../../shared/session-settings.ts";
import type { Parsed } from "./skill-folders.ts";

const WATCH_KEY = "watch";
const FOLDERS_KEY = "transcriptFolders";
const ARCHIVE_KEY = "archive";
const STRINGIFY = { lineWidth: 0 } as const;

/** An added folder as the file names it: workspace-relative, from `~`, or absolute. */
export interface WrittenFolder {
  path: string;
  provider: SessionProvider;
}

export interface SessionKeys {
  watch: WatchChoice;
  folders: WrittenFolder[];
  archive: boolean;
}

export const NO_SESSION_KEYS: SessionKeys = { watch: "all", folders: [], archive: false };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** What `settings.yaml`'s text (`null`: no file) holds, or why it cannot be read. */
export function readSessionKeys(text: string | null): Parsed<SessionKeys> {
  if (text === null) return { ok: true, value: NO_SESSION_KEYS };
  const doc = parseDocument(text);
  const [error] = doc.errors;
  if (error) return { ok: false, problem: `it is not valid YAML (${error.message.split("\n")[0] ?? ""})` };
  if (doc.contents === null) return { ok: true, value: NO_SESSION_KEYS };
  if (!isMap(doc.contents)) return { ok: false, problem: "it is not a mapping of keys to values" };
  const root = doc.toJS() as Record<string, unknown>;
  const watch = root[WATCH_KEY] ?? "all";
  if (!isWatchChoice(watch)) return { ok: false, problem: `its ${WATCH_KEY} is neither all nor workspace` };
  const archive = root[ARCHIVE_KEY] ?? false;
  if (typeof archive !== "boolean") return { ok: false, problem: `its ${ARCHIVE_KEY} is neither true nor false` };
  const listed = root[FOLDERS_KEY] ?? [];
  if (!Array.isArray(listed)) return { ok: false, problem: `its ${FOLDERS_KEY} is not a list` };
  const folders: WrittenFolder[] = [];
  for (const entry of listed as unknown[]) {
    if (!isObject(entry) || typeof entry.path !== "string" || entry.path.trim() === "" || !isSessionProvider(entry.provider)) {
      return { ok: false, problem: `its ${FOLDERS_KEY} has an entry without a path or a provider (claude-code or codex)` };
    }
    folders.push({ path: entry.path.trim(), provider: entry.provider });
  }
  return { ok: true, value: { watch, folders, archive } };
}

function rewritten(text: string | null, change: (doc: Document) => void): string {
  const doc = parseDocument(text ?? "") as unknown as Document;
  if (doc.contents === null) doc.contents = doc.createNode({}) as Document["contents"];
  change(doc);
  return doc.toString(STRINGIFY);
}

export const withWatch = (text: string | null, watch: WatchChoice): string => rewritten(text, (doc) => doc.set(WATCH_KEY, watch));
export const withArchive = (text: string | null, on: boolean): string => rewritten(text, (doc) => doc.set(ARCHIVE_KEY, on));
export const withFolders = (text: string | null, folders: readonly WrittenFolder[]): string =>
  rewritten(text, (doc) => doc.set(FOLDERS_KEY, doc.createNode(folders.map(({ path, provider }) => ({ path, provider })))));

/** Where paths are written from. */
export interface Places {
  home: string | null;
  workspace: string | null;
}

/** The absolute folder a typed or written path names; `null`: it names none. */
export function expandFolder(input: string, { home, workspace }: Places): string | null {
  const typed = input.trim();
  if (typed === "" || /[\0\r\n]/.test(typed)) return null;
  const from = typed === "~" || typed.startsWith("~/") ? (home === null ? null : join(home, typed.slice(1))) : isAbsolute(typed) ? typed : workspace === null ? null : join(workspace, typed);
  if (from === null) return null;
  const path = normalize(from);
  return path === sep ? path : path.replace(/\/+$/, "");
}

const under = (root: string | null, path: string): string | null => {
  if (root === null) return null;
  const rel = relative(root, path);
  return rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? null : rel;
};

/** An absolute folder as it is shown and written: the same words name it on another Mac with the same workspace. */
export function shownFolder(path: string, { home, workspace }: Places): string {
  const inWorkspace = under(workspace, path);
  if (inWorkspace !== null && !inWorkspace.startsWith("~")) return inWorkspace;
  const inHome = under(home, path);
  return inHome === null ? path : `~/${inHome}`;
}
