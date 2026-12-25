// The archive over real stores, copies and files in a throwaway folder, with what Pomade and the records say made up. For the unit
// tests, and for the process they kill in the middle of a removal (`killed-archive.ts`).

import { mkdir, writeFile, utimes } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { Session, SessionRecord } from "../../shared/sessions.ts";
import { testSession } from "../../shared/test-sessions.ts";
import { openCopyStore, type CopyStore } from "../copies/copy-store.ts";
import { startCopying, type Copying } from "../copies/copying.ts";
import { latestSummary } from "../sessions/rules.ts";
import { startSessionStore, type AddedFolders, type SessionStore } from "../stores/session-store.ts";
import { startArchive, type Archive } from "./archive.ts";
import { openLedger } from "./ledger.ts";
import type { Disk } from "./removal.ts";

export const ID = "0c073000-0000-4000-8000-000000000001";
export const OTHER = "0c073000-0000-4000-8000-000000000002";
export const CODEX = "019a7c3e-5b2d-7f10-8c4e-000000000074";
export const HELPER = "019a7c3e-5b2d-7f10-8c4e-000000000075";

export const NOW = Date.parse("2026-12-20T12:00:00.000Z");
export const DAY = 24 * 60 * 60_000;
export const ago = (days: number): string => new Date(NOW - days * DAY).toISOString();
const WORKED = ago(5);

const line = (record: unknown): string => `${JSON.stringify(record)}\n`;
const prompt = (text: string): string => line({ type: "user", message: { role: "user", content: text }, origin: { kind: "human" }, timestamp: WORKED, cwd: "/work/quizlab" });
const turn = (id: string): string => line({ type: "assistant", timestamp: WORKED, message: { id, model: "claude-opus-5-6", content: [{ type: "text", text: "Done." }], usage: { input_tokens: 0, output_tokens: 50 } } });

export const projectOf = (root: string): string => join(root, "home/.claude/projects/-work-quizlab");
export const transcriptOf = (root: string, id = ID): string => join(projectOf(root), `${id}.jsonl`);
export const rollout = (root: string, id: string): string => join(root, "home/.codex/sessions/2026/12/15", `rollout-2026-12-15T10-00-00-${id}.jsonl`);

export async function put(path: string, content: string, at = WORKED): Promise<string> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  await utimes(path, new Date(at), new Date(at));
  return path;
}

/** A Claude Code session of four files, two folders deep. */
export async function seedClaude(root: string, id = ID): Promise<void> {
  await put(transcriptOf(root, id), prompt("Review the night's PRs") + turn(`${id}-1`));
  await put(join(projectOf(root), id, "subagents/agent-a1.jsonl"), turn(`${id}-2`));
  await put(join(projectOf(root), id, "subagents/agent-a1.meta.json"), "{}");
  await put(join(projectOf(root), id, "tool-results/listing.txt"), "a\nb\n");
}

/** A Codex session and its sub-agent, beside each other. */
export async function seedCodex(root: string): Promise<void> {
  const meta = (id: string, extra: object): string => line({ timestamp: WORKED, type: "session_meta", payload: { id, timestamp: WORKED, cwd: "/work/quizlab", ...extra } });
  await put(rollout(root, CODEX), meta(CODEX, { source: "exec" }) + line({ timestamp: WORKED, type: "event_msg", payload: { type: "user_message", message: "Check the import" } }));
  await put(rollout(root, HELPER), meta(HELPER, { source: { subagent: { thread_spawn: { parent_thread_id: CODEX, depth: 1 } } } }));
}

export const doneRecord = (id: string, patch: Partial<SessionRecord> = {}): SessionRecord => ({ id, provider: "claude-code", agent: "claude", status: "done", moved: { to: "done", why: "run-ended", at: ago(4) }, ...patch });

export interface Rig {
  store: SessionStore;
  copies: CopyStore;
  copying: Copying;
  archive: Archive;
  logged: string[];
  /** What is said of each session besides its transcript; read each time. */
  says: Map<string, Partial<Session>>;
  /** Those the user does not want watched: in no list. */
  unwatched: Set<string>;
  /** `mayBeHeld`'s answer. */
  held: { is: boolean | null };
  clock: { at: number };
  turn(on: boolean): void;
  stop(): Promise<void>;
}

export interface RigOptions {
  on?: boolean;
  disk?: Disk;
  connected?: boolean;
  settleMs?: number;
  added?: AddedFolders;
  says?: Rig["says"];
}

export async function openRig(root: string, { on = true, disk, connected = true, settleMs = 0, added, says = new Map() }: RigOptions = {}): Promise<Rig> {
  const logged: string[] = [];
  const log = (text: string): void => void logged.push(text);
  const clock = { at: NOW };
  const now = (): Date => new Date(clock.at);
  const held: Rig["held"] = { is: false };
  const unwatched: Rig["unwatched"] = new Set();
  await mkdir(join(root, "ws"), { recursive: true });
  const copies = openCopyStore({ folder: join(root, "sessions"), now, log });
  const store = await startSessionStore({
    home: join(root, "home"),
    workspace: join(root, "ws"),
    stateDir: join(root, "state"),
    agents: { agentOf: (place) => place.folderAgent, otherFolders: () => [], onChange: () => () => undefined },
    ...(added === undefined ? {} : { added }),
    copies,
    log,
  });
  const copying = startCopying({ sessions: store, copies, wanted: () => true, now, log });
  const list = (): Session[] => {
    const { summaries } = store.answer();
    return [...new Set(summaries.map(({ id }) => id))].filter((id) => !unwatched.has(id)).flatMap((id) => {
      const summary = latestSummary(summaries.filter((one) => one.id === id));
      return summary === null ? [] : [testSession({ id, summary, record: doneRecord(id), kind: "job", kindFound: "job", ...says.get(id) })];
    });
  };
  let isOn = on;
  const settingsChanged = new Set<() => void>();
  const archive = startArchive({
    settings: {
      archive: () => isOn,
      onChange: (listener) => {
        settingsChanged.add(listener);
        return () => settingsChanged.delete(listener);
      },
    },
    sessions: {
      list,
      get: (id) => list().find((session) => session.id === id),
      mayBeHeld: () => held.is,
      transcriptCount: (id) => store.answer().summaries.filter((summary) => summary.id === id).length,
      onChange: (listener) => store.onChange(listener),
    },
    store,
    copying,
    copies,
    ledger: await openLedger(join(root, "state"), log),
    now,
    log,
    ...(disk === undefined ? {} : { disk }),
    lookMs: 10,
    settleMs,
  });
  if (connected) archive.connected(true);
  await store.filled;
  return {
    store,
    copies,
    copying,
    archive,
    logged,
    says,
    unwatched,
    held,
    clock,
    turn(next) {
      isOn = next;
      for (const listener of settingsChanged) listener();
    },
    async stop() {
      await archive.stop();
      await copying.stop();
      await store.stop();
    },
  };
}
