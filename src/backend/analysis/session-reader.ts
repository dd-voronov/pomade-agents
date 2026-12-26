// Goes once through a session's transcript in its copy. The stores' parser counts tokens and turns (`../stores/`), the provider's reader gathers
// what was said and done; both get each record as it comes, so that a transcript is unpacked and parsed only once.

import type { SessionFacts } from "../../shared/analysis.ts";
import type { SessionProvider } from "../../shared/sessions.ts";
import { startCounting } from "../stores/counted.ts";
import { APPLY } from "../stores/parser.ts";
import { endsAt } from "../stores/recorded.ts";
import { newSessionState, type SessionState } from "../stores/session-state.ts";
import { spentOf, wholeUsage } from "../stores/timeline.ts";
import type { Usage } from "../stores/usage.ts";
import { claudeReader } from "./claude-reader.ts";
import { codexReader } from "./codex-reader.ts";
import { linesOf } from "./lines.ts";
import { createGathering, type Authorship, type Reading } from "./reading.ts";

/** A turn as far as the transcript's records tell of it. */
export interface TurnRead {
  line: number;
  at: string | null;
  by: SessionFacts["turns"][number]["by"];
  /** The agent's last record in it. */
  end: string | null;
  tokens: SessionFacts["turns"][number]["tokens"];
  costUsd: number | null;
}

export interface SessionRead {
  reading: Reading;
  /** As the session store has it. */
  state: SessionState;
  turns: TurnRead[];
  /** The transcript's whole lines. */
  lines: number;
}

type Shape = Record<string, unknown>;
const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);

/** Whether the agent was at work when it was written: its own words, a tool's result, the end of a turn. */
function isWork(provider: SessionProvider, record: unknown): boolean {
  if (!isObject(record)) return false;
  if (provider === "claude-code") {
    if (record.isSidechain === true) return false;
    if (record.type === "assistant") return true;
    const content = record.type === "user" && isObject(record.message) ? record.message.content : null;
    return Array.isArray(content) && content.some((block) => isObject(block) && block.type === "tool_result");
  }
  const { payload } = record;
  if (!isObject(payload)) return false;
  if (record.type === "event_msg") return payload.type === "task_complete" || payload.type === "turn_aborted";
  return record.type === "response_item" && payload.role !== "user" && payload.role !== "developer";
}

const minus = (whole: Usage, before: Usage): Usage => {
  const left: Usage = {};
  for (const [model, byTier] of Object.entries(whole)) {
    for (const [tier, tokens] of Object.entries(byTier) as [keyof typeof byTier, NonNullable<(typeof byTier)[keyof typeof byTier]>][]) {
      const old = before[model]?.[tier];
      const share = { ...tokens };
      if (old !== undefined) for (const kind of Object.keys(share) as (keyof typeof share)[]) share[kind] -= old[kind];
      (left[model] ??= {})[tier] = share;
    }
  }
  return left;
};

/** Read a transcript that was last written at `writtenAt` (ms). */
export async function readSession(provider: SessionProvider, content: AsyncIterable<Buffer>, writtenAt: number, authorship: Authorship): Promise<SessionRead> {
  const gathering = createGathering(authorship);
  const reader = provider === "codex" ? codexReader(gathering) : claudeReader(gathering);
  const state = newSessionState();
  const counting = startCounting(state);
  const turns: (TurnRead & { before: Usage })[] = [];
  let lines = 0;
  let worked: string | null = null;

  for await (const { line, text } of linesOf(content)) {
    lines = line;
    if (text.trim() === "") continue;
    let record: unknown;
    try {
      record = JSON.parse(text);
    } catch {
      state.malformed += 1;
      continue;
    }
    // An answer to something else than the user's message begins its turn with the record that also spends.
    const before = state.opening ? wholeUsage(state.timeline) : null;
    const { prompts, turnAt, codexUserEvents } = state;
    APPLY[provider](state, record, counting);
    // From here on Codex's events tell the turns, those of the records before them too.
    if (state.codexUserEvents && !codexUserEvents) turns.length = 0;
    if (state.turnAt !== null && state.turnAt !== turnAt) {
      const last = turns.at(-1);
      if (last !== undefined) last.end = worked;
      turns.push({ line, at: state.turnAt, by: state.prompts !== prompts || turns.length === 0 ? "user" : "event", end: null, before: before ?? wholeUsage(state.timeline), ...spentOf({}) });
    }
    if (isWork(provider, record) && isObject(record) && typeof record.timestamp === "string") worked = record.timestamp;
    reader.read(record, line);
  }
  endsAt(state, writtenAt);
  const last = turns.at(-1);
  if (last !== undefined) last.end = worked;
  const whole = wholeUsage(state.timeline);
  return {
    reading: gathering.done(),
    state,
    lines,
    turns: turns.map(({ before, ...turn }, i) => ({ ...turn, ...spentOf(minus(turns[i + 1]?.before ?? whole, before)) })),
  };
}
