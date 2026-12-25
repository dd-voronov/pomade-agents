// Made-up transcripts for the analysis' unit tests: records as Claude Code and Codex write them, a minute apart, and the reading of them.

import type { Entry, Stream } from "../../shared/analysis.ts";
import type { SessionProvider } from "../../shared/sessions.ts";
import { authorshipOf, type StartedBy } from "./authorship.ts";
import { entriesOf, prepare } from "./prepared.ts";
import { readSession, type SessionRead } from "./session-reader.ts";

export type Rec = Record<string, unknown>;

const START = Date.parse("2026-11-20T09:00:00.000Z");
/** The time of line `n`: a minute after the one before, unless the record has its own. */
export const minute = (n: number): string => new Date(START + n * 60_000).toISOString();

export const jsonl = (records: readonly Rec[]): string => records.map((record, i) => `${JSON.stringify({ timestamp: minute(i + 1), ...record })}\n`).join("");

export const NOBODY: StartedBy = { runnerJob: null, app: null };

// eslint-disable-next-line @typescript-eslint/require-await -- the readers take what a file gives, which is asynchronous
export async function* inChunks(text: string, size = 1000): AsyncGenerator<Buffer> {
  const all = Buffer.from(text);
  for (let at = 0; at < all.length; at += size) yield all.subarray(at, at + size);
}

export const read = (records: readonly Rec[], { provider = "claude-code", startedBy = NOBODY }: { provider?: SessionProvider; startedBy?: StartedBy } = {}): Promise<SessionRead> =>
  readSession(provider, inChunks(jsonl(records)), START, authorshipOf(startedBy));

export async function entries(records: readonly Rec[], options?: Parameters<typeof read>[1]): Promise<Entry[]> {
  const { reading, lines } = await read(records, options);
  return entriesOf(reading, 0, lines);
}

/** The text of a stream, all its pieces. */
export async function textOf(records: readonly Rec[], stream: Stream = "knowledge", options?: Parameters<typeof read>[1]): Promise<string> {
  const { reading, lines } = await read(records, options);
  return prepare(reading, lines, stream)
    .map((piece) => piece.text)
    .join("");
}

// ── Claude Code ────────────────────────────────────────────────────────────

const user = (content: unknown, more: Rec = {}): Rec => ({ type: "user", message: { role: "user", content }, ...more });
let messages = 0;

export const claude = {
  user,
  typed: (text: string, more: Rec = {}): Rec => user(text, { origin: { kind: "human" }, promptSource: "typed", entrypoint: "cli", ...more }),
  /** `then`: the agent goes on to a tool (a remark), or its turn ends here (a reply). */
  says: (text: string, then: "tool_use" | "end_turn" = "end_turn"): Rec => ({ type: "assistant", message: { id: `msg_${(messages += 1)}`, role: "assistant", model: "claude-opus-5-6", stop_reason: then, content: [{ type: "text", text }], usage: { input_tokens: 100, output_tokens: 10 } } }),
  uses: (id: string, name: string, input: Rec): Rec => ({ type: "assistant", message: { id: `msg_${(messages += 1)}`, role: "assistant", model: "claude-opus-5-6", stop_reason: "tool_use", content: [{ type: "tool_use", id, name, input }], usage: { input_tokens: 100, output_tokens: 10 } } }),
  result: (id: string, content: unknown, { error = false, result }: { error?: boolean; result?: unknown } = {}): Rec =>
    user([{ type: "tool_result", tool_use_id: id, content, ...(error ? { is_error: true } : {}) }], result === undefined ? {} : { toolUseResult: result }),
  attached: (attachment: Rec): Rec => ({ type: "attachment", attachment }),
  compacted: (summary: string, trigger = "auto"): Rec[] => [
    { type: "system", subtype: "compact_boundary", compactMetadata: { trigger, preTokens: 150_000, postTokens: 9000 } },
    user(summary, { isCompactSummary: true }),
  ],
};

// ── Codex ──────────────────────────────────────────────────────────────────

const item = (payload: Rec): Rec => ({ type: "response_item", payload });
const event = (payload: Rec): Rec => ({ type: "event_msg", payload });

export const codex = {
  item,
  event,
  /** A message of the user's as a rollout has it: twice. */
  typed: (text: string): Rec[] => [item({ type: "message", role: "user", content: [{ type: "input_text", text }] }), event({ type: "user_message", message: text })],
  says: (text: string, phase: "commentary" | "final_answer" = "final_answer"): Rec => item({ type: "message", role: "assistant", phase, content: [{ type: "output_text", text }] }),
  uses: (id: string, name: string, args: Rec): Rec => item({ type: "function_call", call_id: id, name, arguments: JSON.stringify(args) }),
  result: (id: string, output: string): Rec => item({ type: "function_call_output", call_id: id, output }),
};
