// Incremental JSONL parsing: a chunk of a transcript, read from the offset the last parse reached,
// becomes complete lines applied to the session state. A last line without its newline is still
// being written: it is left for the next read, so offsets always sit on a line boundary.

import type { SessionProvider } from "../../shared/sessions.ts";
import { applyClaudeRecord } from "./claude.ts";
import { applyCodexRecord } from "./codex.ts";
import { startCounting, type Counting } from "./counted.ts";
import type { SessionState } from "./session-state.ts";

const NEWLINE = 0x0a;

/** Applies one record, whichever agent wrote it. */
export const APPLY: Record<SessionProvider, (state: SessionState, record: unknown, counting: Counting) => void> = {
  "claude-code": applyClaudeRecord,
  codex: applyCodexRecord,
};

/** What a Claude Code line that carries usage holds. Most of a sub-agent's transcript is tool output,
 *  and only its usage is read, so its other lines are passed over without being parsed. */
const CLAUDE_USAGE = Buffer.from('"usage"');

/**
 * Apply every complete line of `chunk` to `state`; returns how many bytes of `chunk` were consumed
 * (up to and including its last newline). A line that is not JSON is counted in `state.malformed`
 * and skipped. `counting` serves every chunk of one read.
 */
export function applyChunk(provider: SessionProvider, state: SessionState, chunk: Buffer, counting: Counting = startCounting(state)): number {
  const apply = APPLY[provider];
  const onlyUsage = provider === "claude-code" && state.excluded;
  let start = 0;
  for (let nl = chunk.indexOf(NEWLINE, start); nl !== -1; nl = chunk.indexOf(NEWLINE, start)) {
    const from = start;
    start = nl + 1;
    if (onlyUsage && !chunk.subarray(from, nl).includes(CLAUDE_USAGE)) continue;
    const line = chunk.toString("utf8", from, nl).trim();
    if (line === "") continue;
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      state.malformed += 1;
      continue;
    }
    apply(state, record, counting);
  }
  return start;
}
