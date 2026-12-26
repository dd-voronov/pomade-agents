// The knowledge graph's folder as the Settings page asks for it and sets it (docs/contracts/knowledge-graph.md "The knowledge graph's folder").

/** Answers `GraphSettings`. */
export const SETTINGS_GRAPH_METHOD = "settings.graph";

/** Names another folder, or goes back to the usual one; answers `SetGraphFolderResult`. */
export const SETTINGS_SET_GRAPH_FOLDER_METHOD = "settings.setGraphFolder";

/** The graph's folder in the workspace while the settings name none: one for trying out, so that nothing is written into a graph the user has beside it
 *  before they name that one. */
export const DEFAULT_GRAPH_FOLDER = "Knowledge/02-Graphs/Test";

export type GraphSettings = {
  /** Why the folder cannot be changed now; `null` while it can. */
  off: string | null;
  /** The folder: absolute, and as it is shown (workspace-relative, from `~`, or absolute); `null`: none can be named. */
  folder: { path: string; shown: string } | null;
  /** The settings name no folder: it is the usual one. */
  usual: boolean;
  /** `ready`: there is a graph; `new`: there is none yet, and the first thing written starts it; `refused`: it cannot be used. */
  state: "ready" | "new" | "refused";
  /** Why it is refused, in plain sentences; else `null`. */
  problem: string | null;
  /** Pieces of knowledge, the entities they name (sessions included) and the links among all of them; 0 when refused. */
  signals: number;
  entities: number;
  links: number;
};

/** `folder`: absolute, from `~`, or workspace-relative; `null`: the usual one. */
export type SetGraphFolderParams = { folder: string | null };

export type SetGraphFolderResult = { ok: true; settings: GraphSettings } | { ok: false; /** Plain sentences; nothing was changed. */ reason: string };

type Shape = Record<string, unknown>;
const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** True for a well-formed `GraphSettings`. */
export function isGraphSettings(value: unknown): value is GraphSettings {
  return (
    isObject(value) &&
    (value.off === null || isText(value.off)) &&
    (value.folder === null || (isObject(value.folder) && isText(value.folder.path) && isText(value.folder.shown))) &&
    typeof value.usual === "boolean" &&
    (value.state === "ready" || value.state === "new" || value.state === "refused") &&
    (value.problem === null || isText(value.problem)) &&
    isCount(value.signals) &&
    isCount(value.entities) &&
    isCount(value.links)
  );
}

/** True for a well-formed `settings.setGraphFolder` answer. */
export function isSetGraphFolderResult(value: unknown): value is SetGraphFolderResult {
  if (!isObject(value)) return false;
  return value.ok === true ? isGraphSettings(value.settings) : value.ok === false && isText(value.reason);
}
