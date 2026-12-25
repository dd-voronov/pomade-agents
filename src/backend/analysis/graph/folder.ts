// A graph's folder on the disk: read and checked, and written so that both files change or neither does.
//
// - **A write** puts the new files aside in `<graph>/.index/pomade-write/`, then a note of what it is about to do, and then puts
//   both in place, the nodes first. A note that is still there tells of a write cut short. Its own process may be gone, so
//   whoever reads the graph next finishes it: with the nodes in place the missing edges are added, else nothing happened and the
//   note is dropped. Between the two, only edges are missing: no edge ever names a node that is not there.
// - **A folder that does not match** is told with the first thing wrong, and nothing in it is changed. An empty or missing one is
//   a new graph, made by its first write.
// - **Other files** in the folder are not touched.

import { existsSync, lstatSync, renameSync, type BigIntStats } from "node:fs";
import { lstat, mkdir, open, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import { ASIDE, lockGraph, type GraphLock } from "./lock.ts";
import { EMPTY_GRAPH, VERSION_TEXT, edgeKey, isObject, readGraph, versionProblem, type Graph, type GraphEdge, type GraphNode } from "./shape.ts";

export const NODES_FILE = "nodes.jsonl";
export const EDGES_FILE = "edges.jsonl";
export const VERSION_FILE = "graph.json";
const WRITE_FOLDER = join(ASIDE, "pomade-write");
const NOTE_FILE = "write.json";
/** The Python tools put their two files in place one after the other; a graph read in between does not match for a moment. */
const LOOK_AGAIN_MS = 300;

export type FolderRead =
  /** `isNew`: nothing is there yet. `stamp`: changes with the files. */
  | { ok: true; graph: Graph; isNew: boolean; stamp: string }
  | { ok: false; problem: string };

const codeOf = (err: unknown): string => (err as NodeJS.ErrnoException).code ?? "";

function stampOf(path: string): string {
  let info: BigIntStats;
  try {
    info = lstatSync(path, { bigint: true });
  } catch {
    // Not there, or not to be looked at: reading the folder tells which.
    return "-";
  }
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
}

/** Changes whenever one of the files does. */
export function folderStamp(folder: string): string {
  return [NODES_FILE, EDGES_FILE, VERSION_FILE].map((name) => stampOf(join(folder, name))).join(" ");
}

const textOf = async (path: string): Promise<string | null> => {
  let bytes;
  try {
    if (!(await lstat(path)).isFile()) throw new Error("it is not a plain file");
    bytes = await readFile(path);
  } catch (err) {
    if (codeOf(err) === "ENOENT") return null;
    throw err;
  }
  // Bytes that are no text would be lost with the next write.
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
};

async function readOnce(folder: string): Promise<FolderRead> {
  const no = (problem: string): FolderRead => ({ ok: false, problem });
  const stamp = folderStamp(folder);
  let names;
  try {
    names = await readdir(folder);
  } catch (err) {
    if (codeOf(err) === "ENOENT") return { ok: true, graph: EMPTY_GRAPH, isNew: true, stamp };
    return no(codeOf(err) === "ENOTDIR" ? "It is not a folder." : ["EACCES", "EPERM"].includes(codeOf(err)) ? "The app may not read it." : `It cannot be read (${codeOf(err)}).`);
  }
  const texts: Record<string, string | null> = {};
  for (const name of [VERSION_FILE, NODES_FILE, EDGES_FILE]) {
    try {
      texts[name] = await textOf(join(folder, name));
    } catch (err) {
      return no(`${name}: ${err instanceof TypeError ? "it is not text in UTF-8" : err instanceof Error ? err.message : String(err)}.`);
    }
  }
  const version = texts[VERSION_FILE] ?? null;
  const problem = version === null ? null : versionProblem(version);
  if (problem !== null) return no(`${problem}.`);
  const nodes = texts[NODES_FILE] ?? null;
  const edges = texts[EDGES_FILE] ?? null;
  if (nodes === null && edges === null) {
    // What begins with a dot is the Finder's or git's, or was put aside by the app.
    const other = names.find((name) => !name.startsWith(".") && name !== VERSION_FILE);
    return other === undefined ? { ok: true, graph: EMPTY_GRAPH, isNew: true, stamp } : no(`There is no graph in it, and it is not empty (it holds ${other}). Name the folder of a graph, or an empty one for a new graph.`);
  }
  if (nodes === null || edges === null) return no(`It has no ${nodes === null ? NODES_FILE : EDGES_FILE}: a graph is two files, ${NODES_FILE} and ${EDGES_FILE}.`);
  const read = readGraph(nodes, edges);
  return read.ok ? { ok: true, graph: read.value, isNew: false, stamp } : no(`${read.problem}.`);
}

/** The graph in a folder. Read once more when it does not match, or was changed meanwhile. */
export async function readFolder(folder: string): Promise<FolderRead> {
  for (let tries = 0; ; tries += 1) {
    const read = await readOnce(folder);
    const steady = read.ok ? read.stamp === folderStamp(folder) : tries > 0;
    if (steady || tries >= 5) return read;
    await pause(LOOK_AGAIN_MS);
  }
}

/** What a write is about to do, as the note beside its files tells it. */
interface WriteNote {
  /** The nodes added or changed: with every one of them there, its sources and its status, the nodes are in place. */
  nodes: { id: string; sources: string[]; status?: string }[];
  /** The lines added to the edges. */
  edges: string[];
}

export interface Change {
  /** The graph it was made from, and the one it makes. */
  before: Graph;
  /** Node lines changed, by line, and those added. */
  changed: ReadonlyMap<number, string>;
  addedNodes: readonly string[];
  /** Edge lines changed, by line; a write with these is not gone on with after a kill: it is as if it had not begun. */
  changedEdges?: ReadonlyMap<number, string>;
  addedEdges: readonly string[];
  /** Every node behind `changed` and `addedNodes`, as it becomes. */
  nodes: readonly GraphNode[];
}

const joined = (lines: readonly string[]): string => (lines.length === 0 ? "" : `${lines.join("\n")}\n`);

/** The two files' texts after a change: each line it does not touch as it was. */
export const textsAfter = ({ before, changed, addedNodes, changedEdges, addedEdges }: Change): { nodes: string; edges: string } => ({
  nodes: joined([...before.nodeLines.map((line, at) => changed.get(at) ?? line), ...addedNodes]),
  edges: joined([...before.edgeLines.map((line, at) => changedEdges?.get(at) ?? line), ...addedEdges]),
});

async function put(path: string, text: string, mode = 0o644): Promise<void> {
  const file = await open(path, "w", mode);
  try {
    await file.writeFile(text, "utf8");
    await file.chmod(mode);
    await file.sync();
  } finally {
    await file.close();
  }
}

const modeOf = (path: string): Promise<number> => stat(path).then((info) => info.mode & 0o777, () => 0o644);

/** Make the change, both files or neither; false: the graph is no longer the one the change was made from (`stamp`), and nothing was
 *  written. The caller holds the lock. */
export async function writeChange(folder: string, stamp: string, change: Change, lock: GraphLock): Promise<boolean> {
  const aside = join(folder, WRITE_FOLDER);
  await rm(aside, { recursive: true, force: true });
  await mkdir(aside, { recursive: true });
  const names = [NODES_FILE, EDGES_FILE];
  try {
    const texts = textsAfter(change);
    // A graph that was there without a version stays so.
    if (change.before === EMPTY_GRAPH) {
      await put(join(aside, VERSION_FILE), VERSION_TEXT);
      names.unshift(VERSION_FILE);
    }
    await put(join(aside, NODES_FILE), texts.nodes, await modeOf(join(folder, NODES_FILE)));
    await put(join(aside, EDGES_FILE), texts.edges, await modeOf(join(folder, EDGES_FILE)));
    const note: WriteNote = { nodes: change.nodes.map((node) => ({ id: node.id, sources: node.class === "signal" ? node.sources : [], ...(node.class === "signal" ? { status: node.status } : {}) })), edges: [...change.addedEdges] };
    await put(join(aside, `${NOTE_FILE}.tmp`), JSON.stringify(note));
    // From here to the end nothing waits: no other reader of this process sees one file without the other.
    if (folderStamp(folder) !== stamp || !lock.holds()) {
      await rm(aside, { recursive: true, force: true });
      return false;
    }
    renameSync(join(aside, `${NOTE_FILE}.tmp`), join(aside, NOTE_FILE));
    for (const name of names) renameSync(join(aside, name), join(folder, name));
    await rm(aside, { recursive: true, force: true });
    return true;
  } catch (err) {
    // One file in place and the next refused: as after a kill. When that fails too, the note stays for the next reader.
    if (isWriteCutShort(folder)) await finishWrite(folder).catch(() => undefined);
    else await rm(aside, { recursive: true, force: true });
    throw err;
  }
}

const isWriteCutShort = (folder: string): boolean => existsSync(join(folder, WRITE_FOLDER, NOTE_FILE));

/** Bring a write that was cut short to its end, one way or the other. The caller holds the lock. */
async function finishWrite(folder: string): Promise<void> {
  const aside = join(folder, WRITE_FOLDER);
  const note = JSON.parse(await readFile(join(aside, NOTE_FILE), "utf8")) as WriteNote;
  const there = new Map<string, { sources: string[]; status: unknown }>();
  for (const line of ((await textOf(join(folder, NODES_FILE))) ?? "").split("\n")) {
    try {
      const node: unknown = JSON.parse(line);
      if (isObject(node) && typeof node.id === "string") there.set(node.id, { sources: Array.isArray(node.sources) ? (node.sources as string[]) : [], status: node.status });
    } catch {
      // A line changed by hand meanwhile: reading the graph tells of it.
    }
  }
  if (note.nodes.every(({ id, sources, status }) => {
    const node = there.get(id);
    return node !== undefined && sources.every((source) => node.sources.includes(source)) && (status === undefined || node.status === status);
  })) {
    const path = join(folder, EDGES_FILE);
    const text = (await textOf(path)) ?? "";
    const lines = text.split("\n");
    const held = new Set<string>();
    for (const line of lines) {
      try {
        held.add(edgeKey(JSON.parse(line) as GraphEdge));
      } catch {
        // As above.
      }
    }
    const missing = note.edges.filter((line) => {
      const edge = JSON.parse(line) as GraphEdge;
      return !held.has(edgeKey(edge)) && there.has(edge.from) && there.has(edge.to);
    });
    if (missing.length > 0) {
      const staged = join(aside, `${EDGES_FILE}.rest`);
      await put(staged, `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${joined(missing)}`, await modeOf(path));
      await rename(staged, path);
    }
  }
  await rm(aside, { recursive: true, force: true });
}

/** Finish what a killed write left, if there is anything and its writer is really gone. `held`: the caller has the lock. */
export async function mendFolder(folder: string, waitMs: number, held?: GraphLock): Promise<void> {
  if (!isWriteCutShort(folder)) return;
  const lock = held ?? (await lockGraph(folder, waitMs));
  try {
    if (isWriteCutShort(folder)) await finishWrite(folder);
  } finally {
    if (held === undefined) lock.release();
  }
}

/** Why a new graph cannot be started in a folder that is not there; `null`: it can. Outside the workspace the folder it is in must
 *  be there: a disk that is not connected, or a slip in the path, is no wish for a new graph. */
export function newFolderProblem(folder: string, workspace: string | null): string | null {
  if (existsSync(folder) || (workspace !== null && folder.startsWith(`${workspace}/`)) || existsSync(dirname(folder))) return null;
  return `There is no folder ${dirname(folder)} to start a new graph in.`;
}
