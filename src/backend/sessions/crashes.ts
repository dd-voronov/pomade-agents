// The sessions whose agent crashed in its tab, until the user goes back to them or dismisses them
// (ARCHITECTURE §2.8): Live now keeps such a session's row as Needs you, and `Session.crashedAt` says when.
//
// A crash is what Pomade calls one (`agentTab.exited`, reason `crash`): the agent ended by itself with an
// error status, or its shell died under it. `/exit`, Ctrl+C, a closed tab and Pomade quitting have reasons
// of their own, and a tab Pomade brings back later, or an end nobody was connected to hear, tells of
// nothing: neither is a crash. An end while the session runs elsewhere too — another tab, a Runner
// run — is none either: it is still at work.
//
// It is over when an agent runs the session again, wherever it was resumed, when the user dismisses it or sets
// the session's status (`session-data.ts`), or when they close the dead tab it left (`status-moves.ts`, which
// tells that). Kept in `<stateDir>/crashes.json`, machine-local as the tabs are, so that a crash not looked at yet
// is there after a restart and a dismissed one is not.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { AgentTabExitedPayload } from "pomade-kit/protocol";

import type { LiveState } from "./live-state.ts";

export const CRASHES_FILE = "crashes.json";

export interface CrashesOptions {
  stateDir: string;
  live: Pick<LiveState, "entries" | "ofSession" | "onChange">;
  now: () => Date;
  log: (line: string) => void;
}

export interface Crashes {
  /** Pomade's `agentTab.exited`. */
  tabExited(exited: AgentTabExitedPayload): void;
  /** When the session's agent crashed (ISO 8601); `null`: it did not, or that is over. */
  ofSession(sessionId: string): string | null;
  /** Every session with a crash. */
  sessionIds(): string[];
  /** The user has taken note of the session's crash, set its status, or closed the dead tab it left; resolves once that is kept. */
  dismiss(sessionId: string): Promise<void>;
  /** Called with a session whose crash came or went; returns an unsubscribe function. */
  onChange(listener: (sessionId: string) => void): () => void;
  /** Stop following the live state; resolves once everything is written. */
  stop(): Promise<void>;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

async function read(path: string, log: (line: string) => void): Promise<Map<string, string>> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return new Map();
  }
  try {
    const kept: unknown = JSON.parse(text);
    if (typeof kept !== "object" || kept === null || Array.isArray(kept)) throw new Error("not an object");
    return new Map(Object.entries(kept).filter((one): one is [string, string] => typeof one[1] === "string" && !Number.isNaN(Date.parse(one[1]))));
  } catch (err) {
    log(`crashes: ${path} cannot be used (${message(err)}); starting with none`);
    return new Map();
  }
}

export async function openCrashes({ stateDir, live, now, log }: CrashesOptions): Promise<Crashes> {
  const path = join(stateDir, CRASHES_FILE);
  const crashes = await read(path, log);
  /** Crashes whose session has been Closed since: live again, it was resumed. Pomade tells of the end
   *  before or after the tab's state, so a session still live right after its crash was not. */
  const closed = new Set(crashes.keys());
  const listeners = new Set<(sessionId: string) => void>();
  let writing: Promise<void> = Promise.resolve();

  const save = (): Promise<void> => {
    const text = `${JSON.stringify(Object.fromEntries(crashes), null, 2)}\n`;
    writing = writing
      .then(async () => {
        await mkdir(stateDir, { recursive: true });
        await writeFile(`${path}.tmp`, text, "utf8");
        await rename(`${path}.tmp`, path);
      })
      .catch((err: unknown) => log(`crashes: could not write ${path}: ${message(err)}`));
    return writing;
  };
  const tell = (sessionId: string): void => {
    for (const listener of listeners) listener(sessionId);
  };
  const forget = (sessionId: string): Promise<void> => {
    closed.delete(sessionId);
    if (!crashes.delete(sessionId)) return writing;
    const saved = save();
    tell(sessionId);
    return saved;
  };

  const unsubscribe = live.onChange((sessionIds) => {
    for (const id of sessionIds) {
      if (!crashes.has(id)) continue;
      if (live.ofSession(id).live === "closed") closed.add(id);
      else if (closed.has(id)) void forget(id);
    }
  });

  return {
    tabExited({ tabId, sessionId, reason }) {
      if (reason !== "crash" || sessionId === null) return;
      if (live.entries().some((entry) => entry.sessionId === sessionId && !(entry.source === "tab" && entry.key === tabId))) return;
      crashes.set(sessionId, now().toISOString());
      if (live.ofSession(sessionId).live === "closed") closed.add(sessionId);
      else closed.delete(sessionId);
      void save();
      tell(sessionId);
    },

    ofSession: (sessionId) => crashes.get(sessionId) ?? null,

    sessionIds: () => [...crashes.keys()],

    dismiss: forget,

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    stop() {
      unsubscribe();
      return writing;
    },
  };
}
