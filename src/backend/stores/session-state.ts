// What the parsers accumulate while reading one transcript, line by line, and the summary built
// from it. The state is plain JSON: the parse index stores it with the byte offset it reached, so
// a grown transcript is parsed from there on (`parser.ts`).

import type { SessionProvider, SessionSummary, TimedText } from "../../shared/sessions.ts";
import { isCounted } from "./counted.ts";
import { resolveModel, type PriceTier } from "./prices.ts";
import { goesOn, isTotals, type RecordedTotal } from "./recorded.ts";
import { isTimelineKey, keyAt, noteActive, spend, spentOf, sumOf, wholeUsage, type Dollars, type Timeline } from "./timeline.ts";
import { KINDS, mergeUsage, type Tokens } from "./usage.ts";

/** Longest message text a summary keeps; longer texts end in "…". */
export const MESSAGE_MAX_CHARS = 4000;

export interface SessionState {
  /** The session id the transcript names (Codex `session_meta`); `null` until read, or for Claude (the file name is the id). */
  id: string | null;
  /** True for a sub-agent's transcript: not a session of its own. Its state holds what it spent and when,
   *  and what the parser needs to go on; the fields that describe a session stay empty. */
  excluded: boolean;
  /** Codex: the thread that started this sub-agent; `null`: not a sub-agent's, or it names none. */
  parent: string | null;
  cwd: string | null;
  branch: string | null;
  startedAt: string | null;
  lastActiveAt: string | null;
  model: string | null;
  effort: string | null;
  /** When it was active, and what it spent then; a sub-agent's: only when it spent. */
  timeline: Timeline;
  /** The latest turn's input-side tokens, its model, and the window the transcript recorded (Codex). */
  context: { used: number; model: string | null; window: number | null } | null;
  firstMessage: TimedText | null;
  lastMessage: TimedText | null;
  lastAnswer: TimedText | null;
  /** The user's messages (`SessionSummary.prompts`). */
  prompts: number;
  /** When the latest turn started. */
  turnAt: string | null;
  /** Claude: something else than the user's message asked the agent to go on; the answer starts the turn. */
  opening: boolean;
  /** Claude: records written by a script's run, and by any other way to run Claude Code. */
  scripted: boolean;
  attended: boolean;
  malformed: number;
  /** The usage records counted in `timeline` (`counted.ts`). */
  counted: string;
  /** Claude: the messages counted last, the latest at the end: more of their records may come. */
  open: OpenMessage[] | null;
  /** Claude: the totals Claude Code recorded (`recorded.ts`). */
  totals: RecordedTotal[] | null;
  /** Claude: the transcript starts with a copy of another session's. */
  fork: boolean;
  /** Codex: the last cumulative token counts seen, to take each turn's share as a difference. */
  codexTotals: CodexTotals | null;
  /** Codex: the rollout records `user_message` events, the messages' source from then on. */
  codexUserEvents: boolean;
  /** Codex: the account's own limits as the rollout last recorded them. */
  codexLimits: CodexLimits | null;
}

/** A message some of whose records may be to come: its key in `counted`, where it is counted, and the
 *  tokens counted, in the order of `KINDS`. The parse index holds some for every transcript, so it is a short list. */
export type OpenMessage = [key: string, quarter: string, model: string, tier: PriceTier, ...tokens: number[]];

/** One `rate_limits` record: `primary` and `secondary` as Codex wrote them. */
export interface CodexLimits {
  /** When it was recorded (ISO 8601). */
  at: string;
  plan: string | null;
  primary: unknown;
  secondary: unknown;
}

export interface CodexTotals {
  input: number;
  cached: number;
  cacheWrite: number;
  output: number;
}

/** The state a transcript starts from; `subAgent`: its place says it is a sub-agent's. */
export function newSessionState(subAgent = false): SessionState {
  return {
    id: null,
    excluded: subAgent,
    parent: null,
    cwd: null,
    branch: null,
    startedAt: null,
    lastActiveAt: null,
    model: null,
    effort: null,
    timeline: {},
    context: null,
    firstMessage: null,
    lastMessage: null,
    lastAnswer: null,
    prompts: 0,
    turnAt: null,
    opening: false,
    scripted: false,
    attended: false,
    malformed: 0,
    counted: "",
    open: null,
    totals: null,
    fork: false,
    codexTotals: null,
    codexUserEvents: false,
    codexLimits: null,
  };
}

const isStringOrNull = (v: unknown): boolean => v === null || typeof v === "string";
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isTimedTextOrNull = (v: unknown): boolean => v === null || (isPlainObject(v) && typeof v.text === "string" && isStringOrNull(v.at));

function isUsage(v: unknown): boolean {
  return (
    isPlainObject(v) &&
    Object.values(v).every(
      (byTier) => isPlainObject(byTier) && Object.values(byTier).every((t) => isPlainObject(t) && Object.values(t).every(isNumber)),
    )
  );
}

function isTimeline(v: unknown): boolean {
  return isPlainObject(v) && Object.entries(v).every(([key, usage]) => isTimelineKey(key) && isUsage(usage));
}

function isOpenMessage(v: unknown): boolean {
  if (!Array.isArray(v) || v.length !== 4 + KINDS.length) return false;
  const [key, quarter, model, tier, ...tokens] = v as unknown[];
  return typeof key === "string" && typeof quarter === "string" && isTimelineKey(quarter) && typeof model === "string" && typeof tier === "string" && tokens.every(isNumber);
}

/** True for a state as this parser version writes it (one read back from the parse index). */
export function isSessionState(value: unknown): value is SessionState {
  if (!isPlainObject(value)) return false;
  const v = value;
  const ctx = v.context;
  const totals = v.codexTotals;
  const limits = v.codexLimits;
  return (
    isStringOrNull(v.id) &&
    typeof v.excluded === "boolean" &&
    isStringOrNull(v.parent) &&
    isStringOrNull(v.cwd) &&
    isStringOrNull(v.branch) &&
    isStringOrNull(v.startedAt) &&
    isStringOrNull(v.lastActiveAt) &&
    isStringOrNull(v.model) &&
    isStringOrNull(v.effort) &&
    isTimeline(v.timeline) &&
    (ctx === null || (isPlainObject(ctx) && isNumber(ctx.used) && isStringOrNull(ctx.model) && (ctx.window === null || isNumber(ctx.window)))) &&
    isTimedTextOrNull(v.firstMessage) &&
    isTimedTextOrNull(v.lastMessage) &&
    isTimedTextOrNull(v.lastAnswer) &&
    isNumber(v.prompts) &&
    isStringOrNull(v.turnAt) &&
    typeof v.opening === "boolean" &&
    typeof v.scripted === "boolean" &&
    typeof v.attended === "boolean" &&
    isNumber(v.malformed) &&
    isCounted(v.counted) &&
    (v.open === null || (Array.isArray(v.open) && v.open.every(isOpenMessage))) &&
    isTotals(v.totals) &&
    typeof v.fork === "boolean" &&
    (totals === null || (isPlainObject(totals) && Object.values(totals).every(isNumber))) &&
    typeof v.codexUserEvents === "boolean" &&
    (limits === null || (isPlainObject(limits) && typeof limits.at === "string" && isStringOrNull(limits.plan)))
  );
}

/** Widen the session's time span to include a record's `timestamp`, and note it was active then. A
 *  sub-agent's transcript only keeps its latest time: its session's activity is its own. */
export function noteTime(state: SessionState, timestamp: unknown): void {
  if (typeof timestamp !== "string") return;
  const t = Date.parse(timestamp);
  if (Number.isNaN(t)) return;
  if (!state.excluded) {
    noteActive(state.timeline, t);
    goesOn(state, t);
    if (state.startedAt === null || t < Date.parse(state.startedAt)) state.startedAt = timestamp;
  }
  if (state.lastActiveAt === null || t > Date.parse(state.lastActiveAt)) state.lastActiveAt = timestamp;
}

/** Count one turn's tokens at its record's time. A record without a usable one was written after
 *  those before it, so it counts at the latest time the transcript gave so far. Returns the key of its quarter. */
export function noteSpent(state: SessionState, timestamp: unknown, model: string, tier: PriceTier, tokens: Tokens): string {
  const own = typeof timestamp === "string" ? Date.parse(timestamp) : NaN;
  const key = keyAt(Number.isNaN(own) ? (state.lastActiveAt === null ? null : Date.parse(state.lastActiveAt)) : own);
  spend(state.timeline, key, model, tier, tokens);
  return key;
}

export function timedText(text: string, at: unknown): TimedText {
  const trimmed = text.trim();
  const capped = trimmed.length > MESSAGE_MAX_CHARS ? `${trimmed.slice(0, MESSAGE_MAX_CHARS - 1)}…` : trimmed;
  return { text: capped, at: typeof at === "string" ? at : null };
}

/** Record one of the user's messages: the first one stays first, every one becomes the last. */
export function noteMessage(state: SessionState, text: string, at: unknown): void {
  const message = timedText(text, at);
  state.firstMessage ??= message;
  state.lastMessage = message;
}

/** A turn started at a record's `timestamp`; one without a usable time, at the latest the transcript gave. */
export function noteTurn(state: SessionState, timestamp: unknown): void {
  const at = typeof timestamp === "string" && !Number.isNaN(Date.parse(timestamp)) ? timestamp : state.lastActiveAt;
  state.opening = false;
  if (at !== null && (state.turnAt === null || Date.parse(at) > Date.parse(state.turnAt))) state.turnAt = at;
}

export interface SummaryMeta {
  /** The id from the file name: Claude's whole name, Codex's trailing uuid. */
  fileId: string;
  provider: SessionProvider;
  agent: string;
  transcript: string;
  /** Read from the app's copy: the original is gone. */
  fromCopy?: boolean;
  /** The folder the user added that it is read from; absent: its agent's own. */
  addedFolder?: string | null;
}

/** The session's summary; `subAgents`: what the sub-agents it started spent; `beyond`: the money no turn accounts for. */
export function summarize(state: SessionState, meta: SummaryMeta, subAgents: Timeline = {}, beyond: Dollars = {}): SessionSummary {
  const ctx = state.context;
  const share = wholeUsage(subAgents);
  const usage = wholeUsage(state.timeline);
  mergeUsage(usage, share);
  const theirs = spentOf(share);
  const { tokens, costUsd } = spentOf(usage, sumOf(beyond));
  const window = ctx === null ? null : (ctx.window ?? (ctx.model === null ? null : (resolveModel(ctx.model)?.contextWindow ?? null)));
  return {
    id: state.id ?? meta.fileId,
    provider: meta.provider,
    agent: meta.agent,
    transcript: meta.transcript,
    fromCopy: meta.fromCopy ?? false,
    addedFolder: meta.addedFolder ?? null,
    cwd: state.cwd,
    branch: state.branch,
    startedAt: state.startedAt,
    lastActiveAt: state.lastActiveAt,
    model: state.model,
    effort: state.effort,
    tokens,
    context: ctx !== null && window !== null && window > 0 ? { used: ctx.used, window } : null,
    costUsd,
    subAgents: Object.values(theirs.tokens).every((n) => n === 0) ? null : theirs,
    firstMessage: state.firstMessage,
    lastMessage: state.lastMessage,
    lastAnswer: state.lastAnswer,
    prompts: state.prompts,
    turnAt: state.turnAt,
    unattended: state.scripted && !state.attended,
    malformedLines: state.malformed,
  };
}
