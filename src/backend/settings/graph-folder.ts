// The knowledge graph's folder in `settings.yaml` (ARCHITECTURE §3.8, §4):
//
//     graphFolder: Knowledge/02-Graphs/Main     # absent: DEFAULT_GRAPH_FOLDER
//
// Read from the record store's copy of the file, which follows the file on disk, and written through it. While the file cannot be
// read, or names no folder there, there is no folder: the usual one could be another graph than the user meant. A key of another
// setting that is at fault leaves it be.

import { HostError } from "pomade-kit/sdk";
import { isMap, parseDocument, type Document } from "yaml";

import { DEFAULT_GRAPH_FOLDER, type GraphSettings, type SetGraphFolderResult } from "../../shared/graph-settings.ts";
import type { GraphState } from "../analysis/graph/graph.ts";
import type { Parsed } from "../records/record-file.ts";
import type { RecordStore } from "../records/record-store.ts";
import { expandFolder, shownFolder, type Places } from "./session-keys.ts";

const GRAPH_KEY = "graphFolder";

/** The folder the file's text (`null`: no file) names, as it is written; `null`: none. */
export function readGraphFolder(text: string | null): Parsed<string | null> {
  if (text === null) return { ok: true, value: null };
  const doc = parseDocument(text);
  const [error] = doc.errors;
  if (error) return { ok: false, problem: `it is not valid YAML (${error.message.split("\n")[0] ?? ""})` };
  if (doc.contents === null) return { ok: true, value: null };
  if (!isMap(doc.contents)) return { ok: false, problem: "it is not a mapping of keys to values" };
  const value = (doc.toJS() as Record<string, unknown>)[GRAPH_KEY] ?? null;
  return value === null || (typeof value === "string" && value.trim() !== "") ? { ok: true, value } : { ok: false, problem: `its ${GRAPH_KEY} is not the path of a folder` };
}

/** The file's text with the folder named; `null`: the key taken out. Everything else stays. */
export function withGraphFolder(text: string | null, folder: string | null): string {
  const doc = parseDocument(text ?? "") as unknown as Document;
  if (doc.contents === null) doc.contents = doc.createNode({}) as Document["contents"];
  if (folder === null) doc.delete(GRAPH_KEY);
  else doc.set(GRAPH_KEY, folder);
  return doc.toString({ lineWidth: 0 });
}

export type NamedFolder = { ok: true; path: string } | { ok: false; problem: string };

export interface GraphFolderSetting {
  /** The folder now, absolute, or why there is none. */
  folder(): NamedFolder;
  read(): Promise<GraphSettings>;
  /** Name the folder a typed path names, when its graph can be used or a new one started there; `null`: the usual one. */
  set(typed: string | null): Promise<SetGraphFolderResult>;
}

export interface GraphFolderOptions {
  /** The app data; `null` when none is kept (`off` says why). */
  store: Pick<RecordStore, "settings" | "settingsText" | "rewriteSettings"> | null;
  off: string;
  places: Places;
  /** The app data's folder, which holds no graph. */
  dataDir: string | null;
  /** `settings.yaml` as messages name it (workspace-relative). */
  settingsPath: string | null;
  /** What is in a folder; changes nothing in one that is no graph. */
  stateOf: (folder: string) => Promise<GraphState>;
}

export function createGraphFolder({ store, off, places, dataDir, settingsPath, stateOf }: GraphFolderOptions): GraphFolderSetting {
  const cannot = (problem: string): string => `${settingsPath ?? "settings.yaml"} cannot be used: ${problem}. Fix or delete the file.`;
  const OWN = "It is where the app keeps its own data.";
  const isOwn = (path: string): boolean => dataDir !== null && (path === dataDir || path.startsWith(`${dataDir}/`));

  const named = (): NamedFolder & { usual: boolean } => {
    if (store === null) return { ok: false, problem: off, usual: true };
    const read = readGraphFolder(store.settingsText());
    if (!read.ok) return { ok: false, problem: cannot(read.problem), usual: false };
    const path = expandFolder(read.value ?? DEFAULT_GRAPH_FOLDER, places);
    const usual = read.value === null;
    if (path === null) return { ok: false, problem: cannot(`its ${GRAPH_KEY} is not the path of a folder`), usual };
    return isOwn(path) ? { ok: false, problem: `${shownFolder(path, places)}: ${OWN}`, usual } : { ok: true, path, usual };
  };
  /** Why nothing can be written into the settings now. */
  const offNow = (): string | null => {
    if (store === null) return off;
    const read = readGraphFolder(store.settingsText());
    const whole = store.settings();
    return !read.ok ? cannot(read.problem) : !whole.ok ? cannot(whole.problem) : null;
  };

  const read = async (): Promise<GraphSettings> => {
    const { usual, ...folder } = named();
    const state: GraphState = folder.ok ? await stateOf(folder.path) : { state: "refused", problem: folder.problem };
    return {
      off: offNow(),
      folder: folder.ok ? { path: folder.path, shown: shownFolder(folder.path, places) } : null,
      usual,
      state: state.state,
      problem: state.state === "refused" ? state.problem : null,
      ...(state.state === "refused" ? { signals: 0, entities: 0, links: 0 } : state.counts),
    };
  };

  return {
    folder: named,
    read,
    async set(typed) {
      const cause = offNow();
      if (store === null || cause !== null) throw new HostError("not-ready", cause ?? off);
      let written: string | null = null;
      if (typed !== null) {
        const path = expandFolder(typed, places);
        if (path === null) return { ok: false, reason: "It is not the path of a folder." };
        if (isOwn(path)) return { ok: false, reason: OWN };
        const state = await stateOf(path);
        if (state.state === "refused") return { ok: false, reason: state.problem };
        written = shownFolder(path, places);
      }
      if (typed === null && named().usual) return { ok: true, settings: await read() };
      try {
        await store.rewriteSettings((text) => {
          const now = readGraphFolder(text);
          if (!now.ok) throw new Error(cannot(now.problem));
          return withGraphFolder(text, written);
        });
      } catch (err) {
        throw new HostError("io-error", err instanceof Error ? err.message : String(err));
      }
      return { ok: true, settings: await read() };
    },
  };
}
