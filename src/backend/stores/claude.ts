// One Claude Code transcript record into the session state. A transcript is JSONL; the records that
// matter here:
//
// - every record with a `timestamp` widens the session's time span; the first `cwd` and the first
//   non-empty `gitBranch` are the start folder and branch;
// - `assistant`: `message.model`, the record's `effort`, `message.usage` and the text blocks. One
//   API message is written as several records (one per content block) that repeat the same
//   `message.id`, mostly in a row, and a message may be written again further on, so usage counts once
//   per id, at the first record's time. With older models the first records hold only a part of the
//   output tokens: what a later record has more is added there. `<synthetic>` records (API errors Claude
//   Code writes itself) are no turn;
// - `user`: the user's messages (`prompts.ts`), and what starts a turn: such a message at once, a
//   finished background task or another agent's word once the agent answers it. So a resume, a local command
//   or `/exit` starts none;
// - `attachment`: a message the user sent while the agent worked counts as one of theirs;
// - `cost-state`: Claude Code's own total of what the session cost (`recorded.ts`).
//
// Each record's `entrypoint` says how Claude Code ran: by a script (`claude -p`) or by a person.
//
// Every other record type (snapshots, titles, modes, queue operations, …) only counts for time.
//
// A record with `forkedFrom` is copied from the session this one is a fork of: that session spent it.
//
// A sub-agent's transcript (`state.excluded`) has the same records, each marked `isSidechain`. Only its
// usage is read, less what its session or another sub-agent of it counts.

import { keyOf, startCounting, type Counting } from "./counted.ts";
import { tierFor } from "./prices.ts";
import { claudeAsks, claudePrompt, isQueuedMessage } from "./prompts.ts";
import { noteTotal, recordedUsd } from "./recorded.ts";
import { noteMessage, noteSpent, noteTime, noteTurn, timedText, type OpenMessage, type SessionState } from "./session-state.ts";
import { spend, wholeUsage } from "./timeline.ts";
import { KINDS, zeroTokens, type Tokens } from "./usage.ts";

type Shape = Record<string, unknown>;

const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/** The `entrypoint` of a record written by `claude -p`. */
const SCRIPT_ENTRYPOINT = "sdk-cli";

const SYNTHETIC_MODEL = "<synthetic>";

/** The whole prompt: every input-side token, cached or not. */
const promptOf = (t: Tokens): number => t.input + t.cacheRead + t.cacheWrite + t.cacheWriteLong;

function usageTokens(usage: Shape): Tokens {
  const write = count(usage.cache_creation_input_tokens);
  const split = usage.cache_creation;
  const writeLong = isObject(split) ? count(split.ephemeral_1h_input_tokens) : 0;
  return {
    input: count(usage.input_tokens),
    output: count(usage.output_tokens),
    cacheRead: count(usage.cache_read_input_tokens),
    cacheWrite: Math.max(0, write - writeLong),
    cacheWriteLong: writeLong,
  };
}

/** How many messages a state holds open. A message's records may stand between another one's; a message
 *  that comes again after so many others is a copy, with nothing new. */
const OPEN_MESSAGES = 4;

/** Count a message's usage at its first record, and what a later one has more at the same time. */
function countMessage(state: SessionState, record: Shape, model: string, id: string | null, tokens: Tokens, fast: boolean, counting: Counting): void {
  const copied = isObject(record.forkedFrom);
  const tier = tierFor(model, promptOf(tokens), fast);
  if (id === null) {
    if (!copied) noteSpent(state, record.timestamp, model, tier, tokens);
    return;
  }
  const where = counting.note(state, id);
  if (copied || where === "elsewhere") return;
  const key = keyOf(id);
  if (where === "new") {
    const quarter = noteSpent(state, record.timestamp, model, tier, tokens);
    state.open = [...(state.open ?? []), [key, quarter, model, tier, ...KINDS.map((kind) => tokens[kind])] satisfies OpenMessage].slice(-OPEN_MESSAGES);
    return;
  }
  const message = state.open?.find(([open]) => open === key);
  if (message === undefined) return;
  const [, quarter, countedModel, countedTier, ...counted] = message;
  const more = zeroTokens();
  for (const [i, kind] of KINDS.entries()) more[kind] = Math.max(0, tokens[kind] - (counted[i] ?? 0));
  spend(state.timeline, quarter, countedModel, countedTier, more);
  message.splice(4, KINDS.length, ...KINDS.map((kind, i) => (counted[i] ?? 0) + more[kind]));
}

function applyAssistant(state: SessionState, record: Shape, message: Shape, counting: Counting): void {
  const model = typeof message.model === "string" ? message.model : null;
  if (model === null || model === SYNTHETIC_MODEL || record.isApiErrorMessage === true) return;
  if (!state.excluded) {
    if (state.opening && !isObject(record.forkedFrom)) noteTurn(state, record.timestamp);
    state.model = model;
    state.effort = typeof record.effort === "string" ? record.effort : null;
  }

  const usage = message.usage;
  if (isObject(usage)) {
    const tokens = usageTokens(usage);
    countMessage(state, record, model, typeof message.id === "string" ? message.id : null, tokens, usage.speed === "fast", counting);
    if (!state.excluded) state.context = { used: promptOf(tokens), model, window: null };
  }

  if (state.excluded || !Array.isArray(message.content)) return;
  for (const block of message.content) {
    if (isObject(block) && block.type === "text" && typeof block.text === "string" && block.text.trim() !== "") {
      state.lastAnswer = timedText(block.text, record.timestamp);
    }
  }
}

export function applyClaudeRecord(state: SessionState, record: unknown, counting: Counting = startCounting(state)): void {
  if (!isObject(record)) return;
  noteTime(state, record.timestamp);
  const message = record.message;
  if (state.excluded) {
    if (record.type === "assistant" && isObject(message)) applyAssistant(state, record, message, counting);
    return;
  }
  if (isObject(record.forkedFrom)) state.fork = true;
  else if (record.entrypoint === SCRIPT_ENTRYPOINT) state.scripted = true;
  else if (typeof record.entrypoint === "string") state.attended = true;
  if (state.cwd === null && typeof record.cwd === "string" && record.cwd !== "") state.cwd = record.cwd;
  if (state.branch === null && typeof record.gitBranch === "string" && record.gitBranch !== "") state.branch = record.gitBranch;
  if (record.isSidechain === true) return;

  if (record.type === "assistant" && isObject(message)) {
    applyAssistant(state, record, message, counting);
  } else if (record.type === "user") {
    const prompt = claudePrompt(record);
    if (prompt !== null) noteMessage(state, prompt, record.timestamp);
    if (isObject(record.forkedFrom)) return;
    const asks = claudeAsks(record);
    if (asks === "user") {
      state.prompts += 1;
      noteTurn(state, record.timestamp);
    } else if (asks === "other") state.opening = true;
  } else if (record.type === "attachment") {
    if (!isObject(record.forkedFrom) && isQueuedMessage(record)) state.prompts += 1;
  } else if (record.type === "cost-state") {
    const usd = recordedUsd(record);
    if (usd !== null) noteTotal(state, record.sessionId, usd, wholeUsage(state.timeline));
  }
}
