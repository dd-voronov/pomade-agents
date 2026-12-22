// Which usage records a transcript has counted, so that none counts twice in a session: a sub-agent's
// transcript may repeat its parent's records, or another sub-agent's, and a Claude Code one may
// write a message's records again further on.
//
// A usage record is known by what stays the same in every copy of it: the API message's id (Claude
// Code), the cumulative totals (Codex). The parse index keeps every one counted, so each is cut to
// 48 bits of its hash, 8 characters: among the 10,000 messages of a large session two of them
// share a key once in some millions of sessions.

import { createHash } from "node:crypto";

import type { SessionState } from "./session-state.ts";

const KEY_CHARS = 8;

/** What stands for a usage record in a state's `counted`. */
export const keyOf = (id: string): string => createHash("sha256").update(id).digest("base64url").slice(0, KEY_CHARS);

/** The keys in a state's `counted`, in the order they were counted. */
export function countedKeys(counted: string): string[] {
  const keys: string[] = [];
  for (let at = 0; at < counted.length; at += KEY_CHARS) keys.push(counted.slice(at, at + KEY_CHARS));
  return keys;
}

/** The first of them; `null`: nothing is counted. */
export const firstKey = (counted: string): string | null => (counted === "" ? null : counted.slice(0, KEY_CHARS));

/** True for a `counted` as this module writes it. */
export const isCounted = (v: unknown): v is string => typeof v === "string" && v.length % KEY_CHARS === 0;

/** What one read of a transcript asks before it counts a usage record. */
export interface Counting {
  /** Where the record `id` names was counted before: nowhere — it is counted here from now on — in
   *  this transcript, or in another one of the session, whose it stays. */
  note(state: SessionState, id: string): "new" | "here" | "elsewhere";
}

/** True when another transcript of the session counts `key`, so the one `state` is of must not. */
export type CountedElsewhere = (state: SessionState, key: string) => boolean;

/** For one read that goes on from `state`. */
export function startCounting(state: SessionState, elsewhere: CountedElsewhere = () => false): Counting {
  const here = new Set(countedKeys(state.counted));
  return {
    note(current, id) {
      const key = keyOf(id);
      if (here.has(key)) return "here";
      if (elsewhere(current, key)) return "elsewhere";
      here.add(key);
      current.counted += key;
      return "new";
    },
  };
}
