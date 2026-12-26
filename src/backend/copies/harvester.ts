// Taking sessions in from a store of the Harvester, the service that archived transcripts before the app
// did: `manifest.csv`, one row or more per transcript, and the gzip files its `stored_raw` names. The store is only read.
//
// A session's sub-agents have rows of their own, found by their place in the session's folder. The store holds
// nothing else of a session's folder, and does not say whose sub-agent a Codex rollout is.
//
// A session's agent is the one the app's own record of it names; without a record, the one whose sessions folder the transcript was
// in, told by the agents' own layouts; only for a transcript from elsewhere the one the manifest names, where `claude-default` is `claude`.

import { readFile } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";

import type { SessionProvider } from "../../shared/sessions.ts";
import { parseRecord } from "../records/record-file.ts";
import { AGENTS_FOLDER, BUILTIN_CLAUDE, BUILTIN_CODEX } from "../stores/roots.ts";
import { gunzipped, isInnerPath, isMissing, message, type FileSource } from "./copy-file.ts";
import type { CopyStore } from "./copy-store.ts";
import { placeOf } from "./originals.ts";

export const MANIFEST = "manifest.csv";
const COLUMNS = ["provider", "agent", "session_id", "kind", "path", "size", "mtime", "stored_raw"] as const;
const PROVIDERS: Readonly<Record<string, SessionProvider>> = { claude: "claude-code", codex: "codex" };

/** What the Harvester calls the built-in Claude Code agent. */
const HARVESTER_CLAUDE = "claude-default";

type Row = Record<(typeof COLUMNS)[number], string>;

export interface TakenIn {
  id: string;
  /** `taken`: the copy was made, or got more; `nothing-new`: it holds all of it; `not-found`: the store has no such session. */
  outcome: "taken" | "nothing-new" | "not-found" | "failed";
  /** Why it failed. */
  problem?: string;
  /** Sub-agents' transcripts that could not be read, and why; the rest was taken. */
  left: { path: string; problem: string }[];
}

/** The rows of a CSV text; a quoted field may hold commas, line breaks and doubled quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let at = 0;
  const field = /"((?:[^"]|"")*)"|([^",\r\n]*)/y;
  while (at < text.length) {
    field.lastIndex = at;
    const match = field.exec(text);
    row.push(match?.[1]?.replaceAll('""', '"') ?? match?.[2] ?? "");
    at = field.lastIndex;
    if (text[at] === ",") {
      at += 1;
      if (at === text.length) row.push("");
      else continue;
    }
    const end = /\r?\n|$/y;
    end.lastIndex = at;
    if (end.exec(text) === null) throw new Error(`it is not valid CSV (row ${rows.length + 1})`);
    at = end.lastIndex;
    rows.push(row);
    row = [];
  }
  return rows;
}

async function readManifest(store: string): Promise<Row[]> {
  const [header = [], ...rows] = parseCsv(await readFile(join(store, MANIFEST), "utf8"));
  const at = COLUMNS.map((name) => header.indexOf(name));
  const missing = COLUMNS.filter((_, i) => at[i] === -1);
  if (missing.length > 0) throw new Error(`it has no column ${missing.join(", ")}`);
  return rows.map((row) => Object.fromEntries(COLUMNS.map((name, i) => [name, row[at[i] ?? -1] ?? ""])) as Row);
}

/** A stored transcript as a file of a copy: unpacked once for its size, which also checks it, and again when it is copied. */
async function sourceOf(store: string, row: Row, path: string): Promise<FileSource> {
  if (!isInnerPath(row.stored_raw)) throw new Error("the manifest names a file outside the store");
  const stored = join(store, row.stored_raw);
  let size = 0;
  for await (const chunk of gunzipped(stored)) size += chunk.length;
  // The Harvester writes over its file in place: one it was stopped at is short.
  if (size < Number(row.size)) throw new Error(`${row.stored_raw} holds ${size} bytes; the manifest says ${row.size}`);
  return { path, size, mtimeMs: Number(row.mtime) * 1000 || 0, content: () => gunzipped(stored) };
}

/** The agent the sessions folder `folder` is of, by its place; `null`: it is where no agent keeps its sessions. */
function agentAt(folder: string, provider: SessionProvider): string | null {
  const configDir = dirname(folder);
  if (provider === "codex") return basename(folder) === "sessions" && basename(configDir) === ".codex" ? BUILTIN_CODEX : null;
  if (basename(folder) !== "projects") return null;
  if (basename(configDir) === ".claude") return BUILTIN_CLAUDE;
  return basename(dirname(configDir)) === AGENTS_FOLDER ? basename(configDir) : null;
}

/** The agent the app's record of session `id`, beside the agents' folders in `sessions`, names; `null`: there is no usable record. */
async function recordedAgent(sessions: string, id: string): Promise<string | null> {
  const text = await readFile(join(sessions, `${id}.yaml`), "utf8").catch((err: unknown) => {
    if (isMissing(err)) return null;
    throw err;
  });
  const record = text === null ? null : parseRecord(id, text);
  return record?.ok === true ? record.value.agent : null;
}

/** Take the sessions `ids` from the Harvester's store in the folder `from` into `copies`. A copy that is there keeps all it holds. */
export async function takeIn(copies: CopyStore, from: string, ids: readonly string[], signal: AbortSignal): Promise<TakenIn[]> {
  let rows: Row[];
  try {
    rows = await readManifest(from);
  } catch (err) {
    throw new Error(`${join(from, MANIFEST)} cannot be read: ${message(err)}`, { cause: err });
  }
  const stored = rows.filter((row) => row.stored_raw !== "");

  const take = async (id: string): Promise<TakenIn> => {
    const left: TakenIn["left"] = [];
    // A session has a row per segment, all of one file; the largest when two folders held it.
    const [own] = stored.filter((row) => row.session_id === id && row.kind === "main").sort((a, b) => Number(b.size) - Number(a.size));
    if (own === undefined) return { id, outcome: "not-found", left };
    try {
      const provider = PROVIDERS[own.provider];
      if (provider === undefined || !own.path.endsWith(".jsonl")) throw new Error("the manifest’s row is not one of a Claude Code or Codex session");
      const of = placeOf(id, provider, own.path);
      const files = [await sourceOf(from, own, of.transcript)];
      const sessionFolder = own.path.slice(0, -".jsonl".length) + sep;
      for (const row of new Map(stored.map((r) => [r.path, r])).values()) {
        if (!row.path.startsWith(sessionFolder)) continue;
        const path = row.path.slice(of.folder.length + 1);
        try {
          files.push(await sourceOf(from, row, path));
        } catch (err) {
          left.push({ path, problem: message(err) });
        }
      }
      const named = own.agent === HARVESTER_CLAUDE ? BUILTIN_CLAUDE : own.agent;
      const agent = (await recordedAgent(copies.folder, id)) ?? agentAt(of.folder, provider) ?? (named === "" ? null : named);
      const outcome = await copies.write({ of, agent, files }, "missing", signal);
      return { id, outcome: outcome === "copied" ? "taken" : "nothing-new", left };
    } catch (err) {
      signal.throwIfAborted();
      return { id, outcome: "failed", problem: message(err), left };
    }
  };

  const taken: TakenIn[] = [];
  for (const id of ids) taken.push(await take(id));
  return taken;
}
