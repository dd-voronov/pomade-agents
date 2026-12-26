// The leads on record: `leads.json` in the app's state folder. It is of this Mac, as the keeper and its sessions are, so it does not travel with the
// workspace as the analysis database does. It outlives the backend, which takes up from it what went on without it.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { AgentProvider } from "pomade-kit/protocol";

import type { LeadEnd } from "../../../shared/analysis-leads.ts";
import type { SourceRef } from "../../../shared/analysis-runs.ts";
import type { StartKind } from "../../../shared/analysis-starting.ts";

export const LEADS_FILE = "leads.json";
/** So many that ended are kept. */
const KEPT = 20;

export interface Lead {
  /** Its session in the keeper. */
  id: string;
  what: StartKind;
  /** The workspace whose analysis it leads: the root as Pomade names it. */
  workspace: string;
  agent: string;
  provider: AgentProvider;
  /** What ends the agent when it is typed. */
  exit: string;
  /** The agent's own session; `null` while it is not known. */
  session: string | null;
  /** What it was started for by name. */
  sources: SourceRef[];
  /** The last run there was before it. */
  after: number;
  run: number | null;
  startedAt: string;
  /** It was seen working. */
  worked: boolean;
  /** When the exit command was typed, unless that is void. */
  exitAt: string | null;
  /** It answered that with its question about background work. */
  backgroundAsked: boolean;
  /** It works on after the exit command. */
  worksOn: boolean;
  waitsSince: string | null;
  /** From when its time counts, and from when that of its wait, in epoch ms: neither the waits nor the time the Mac slept is in them. */
  countsFrom: number;
  waitCountsFrom: number | null;
  /** Why the app ends it, once it does. */
  why: string | null;
  /** With `why`: how the keeper is asked to stop it. */
  stoppedAs: "stopped" | "stopped-by-you" | "time-limit";
  ended: LeadEnd | null;
  /** The analysis was told of its end. */
  told: boolean;
}

export interface LeadStore {
  all(): readonly Lead[];
  add(lead: Lead): Promise<void>;
  remove(id: string): Promise<void>;
  /** Write what was changed in them; resolves once it is on disk. */
  save(): Promise<void>;
  /** Resolves once all that was saved is on disk. */
  written(): Promise<void>;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

function leadOf(value: unknown): Lead | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Partial<Lead>;
  const texts = [v.id, v.workspace, v.agent, v.exit, v.startedAt];
  if (!texts.every((text) => typeof text === "string") || (v.what !== "sessions" && v.what !== "work") || (v.provider !== "claude" && v.provider !== "codex")) return null;
  return {
    ...(v as Lead),
    session: v.session ?? null,
    sources: Array.isArray(v.sources) ? v.sources : [],
    after: v.after ?? 0,
    run: v.run ?? null,
    worked: v.worked === true,
    exitAt: v.exitAt ?? null,
    backgroundAsked: v.backgroundAsked === true,
    worksOn: v.worksOn === true,
    waitsSince: v.waitsSince ?? null,
    countsFrom: v.countsFrom ?? Date.parse(v.startedAt ?? ""),
    waitCountsFrom: v.waitCountsFrom ?? null,
    why: v.why ?? null,
    stoppedAs: v.stoppedAs ?? "stopped",
    ended: v.ended ?? null,
    told: v.told === true,
  };
}

export async function openLeadStore(stateDir: string, log: (line: string) => void): Promise<LeadStore> {
  const path = join(stateDir, LEADS_FILE);
  let leads: Lead[] = [];
  try {
    const read: unknown = JSON.parse(await readFile(path, "utf8"));
    leads = Array.isArray(read) ? read.flatMap((one) => leadOf(one) ?? []) : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") log(`analysis: ${path} cannot be used (${message(err)}); no agent is taken up from it`);
  }
  let writing: Promise<void> = Promise.resolve();
  const save = (): Promise<void> => {
    const ended = leads.filter((lead) => lead.ended !== null && lead.told);
    const gone = new Set(ended.slice(0, Math.max(0, ended.length - KEPT)));
    leads = leads.filter((lead) => !gone.has(lead));
    const text = `${JSON.stringify(leads, null, 2)}\n`;
    writing = writing
      .then(async () => {
        await mkdir(stateDir, { recursive: true });
        await writeFile(`${path}.tmp`, text, "utf8");
        await rename(`${path}.tmp`, path);
      })
      .catch((err: unknown) => log(`analysis: could not write ${path}: ${message(err)}`));
    return writing;
  };
  return {
    all: () => leads,
    add(lead) {
      leads.push(lead);
      return save();
    },
    remove(id) {
      leads = leads.filter((lead) => lead.id !== id);
      return save();
    },
    save,
    written: () => writing,
  };
}
