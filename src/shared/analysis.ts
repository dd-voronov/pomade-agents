// The analysis of sessions as the backend, the command and other apps know it (docs/contracts/analysis.md "Analysis"): the
// prepared text of a session, cut into pieces, and its technical facts. Both are made by rules, without a model, from the
// app's copy of the session.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import type { SessionProvider, TokenTotals } from "./sessions.ts";
import type { Spent } from "./usage-by-day.ts";

/** Answers `SessionFacts` of the session `{ id }` names. */
export const ANALYSIS_FACTS_METHOD = "analysis.facts";

/** Answers `PreparedText` for `PreparedTextParams`. */
export const ANALYSIS_TEXT_METHOD = "analysis.text";

/** What an entry of the prepared text is:
 *
 *  - `message`: the user wrote, answered a dialog, ran a command (`via`), or an app wrote in their place (`author`);
 *  - `reply`: the agent's text that ends a turn, or that asks the user; `remark`: its text between tools;
 *  - `tools`: tools the agent used one after another, in one line;
 *  - `refusal`, `interruption`: the user said no to a tool, or stopped the agent; `failure`: a tool or a request failed;
 *  - `report`: what a sub-agent gave back; `session`: a message of another session, or of a sub-agent at work;
 *  - `system`: Claude Code or Codex says something;
 *  - `compaction`: the context was made shorter here; `clear`: it was emptied. */
export type EntryKind = "message" | "reply" | "remark" | "tools" | "refusal" | "interruption" | "failure" | "report" | "session" | "system" | "compaction" | "clear";

export type EntryAuthor = "user" | "agent" | "sub-agent" | "session" | "app" | "system";

/** How a `message` came: typed at the prompt, typed while the agent worked, an answer to a dialog, a comment on an
 *  artifact, a slash command, a shell command, a suggestion of Claude Code's the user took. */
export type MessageVia = "prompt" | "mid-turn" | "dialog" | "comment" | "command" | "shell" | "suggestion";

/** Whether a part of a message says what the agent, a sub-agent or another session had said before: word for word
 *  (`same`), or with changes. `line` is that text's place. */
export type Likeness = { line: number; how: "same" | "changed" };

/** A part of a message: `typed` by its author; `pasted`; `chosen` from what a dialog, a suggestion or a command offered. */
export type MessagePart = { as: "typed" | "pasted" | "chosen"; text: string; like?: Likeness };

export type Entry = {
  kind: EntryKind;
  author: EntryAuthor;
  /** Who exactly: a sub-agent, a session, a Runner job, an app. */
  name?: string;
  /** Its line in the transcript, from 1, and the last one it takes in. */
  line: number;
  through: number;
  /** ISO 8601; `null`: no time is known. */
  at: string | null;
  /** Whole. For `tools`, one line of what was done; for a `failure`, the beginning of what was said of it; for a `refusal`, what was refused;
   *  for a `compaction`, the errors and fixes the agent's summary tells of, or all of a summary of a conversation that is not in this transcript. */
  text: string;
  /** Of a `message`: what `text` is made of. Of a `refusal`: what the user said to it. */
  parts?: MessagePart[];
  via?: MessageVia;
  /** Why the author is not certain. */
  unsure?: string;
  /** Of `tools`: from the first call to the last result. */
  tookMs?: number;
  /** It was analysed before (`PreparedTextParams.from`), or is a copy of another session's. */
  read?: true;
};

/** Which entries a stream reads: `knowledge` all of them; `language` what the user and the agent said to each other;
 *  `work` all of them, with times to the second and how long things took. */
export type Stream = "knowledge" | "language" | "work";

export const STREAMS: readonly Stream[] = ["knowledge", "language", "work"];

export const isStream = (v: unknown): v is Stream => (STREAMS as readonly unknown[]).includes(v);

export type PreparedTextParams = {
  id: string;
  /** Absent: `knowledge`. */
  stream?: Stream;
  /** The last line analysed before (`PreparedText.through` of then): what comes up to it is marked as read, and a new piece begins after it. */
  from?: number;
};

/** A part of a session that is read at one go. */
export type Piece = {
  /** From 1. */
  number: number;
  /** All of it was analysed before. */
  read: boolean;
  /** The lines of the transcript it covers. */
  from: number;
  through: number;
  /** How many tokens the text takes, estimated. */
  tokens: number;
  /** What ends it: the session's end or what was read before (`end`), a compaction or `/clear` (`context`), or, only when a stretch without
   *  either is too long, the beginning of a turn (`turn`), a place between two entries (`entry`) or one inside a text (`text`). */
  cut: "end" | "context" | "turn" | "entry" | "text";
  text: string;
};

export type PreparedText = {
  id: string;
  provider: SessionProvider;
  stream: Stream;
  /** Which rules made the text: another number may give another text for the same transcript. */
  rules: number;
  /** The transcript's whole lines: where the next analysis goes on from. */
  through: number;
  /** When the copy it was made from was written. */
  copiedAt: string;
  pieces: Piece[];
};

/** One turn: from what set the agent to work to its last record before the next. */
export type TurnFacts = {
  /** Its place in the transcript. */
  line: number;
  at: string | null;
  /** Who set the agent to work: a message of the user's (or of an app in their place), or something else, such as a finished background task. */
  by: "user" | "event";
  /** From its start to its last record, the time it waited for the user's answer to a dialog left out. */
  workedMs: number;
  /** From the end of the turn before. */
  waitedMs: number;
  tools: number;
  tokens: TokenTotals;
  costUsd: number | null;
};

/** What happened in a quarter of an hour: the days of any time zone are sums of whole ones. */
export type ActivityFacts = {
  /** When it begins; `null`: what no time is known for. */
  at: string | null;
  /** As in `SessionFacts.time`. */
  workedMs: number;
  subAgentsMs: number;
  /** As in `SessionFacts.user`. */
  messages: number;
  words: number;
  /** The tools called then, by the session's agent and its sub-agents; `ms`: until their results, whenever those came. */
  tools: { name: string; calls: number; failed: number; ms: number }[];
};

export type ToolFacts = {
  name: string;
  calls: number;
  failed: number;
  /** From the calls to their results, waits for a permission included. */
  ms: number;
  /** What their results brought into the context, in estimated tokens. */
  tokens: number;
};

export type TestRunFacts = {
  line: number;
  at: string | null;
  /** The command, one line. */
  what: string;
  /** `null`: its end is not in the transcript. */
  ms: number | null;
  /** The tool said so: a pipe that ends well hides a failure. */
  failed: boolean;
  background: boolean;
};

export type SubAgentFacts = {
  id: string;
  /** What it was called when it was started. */
  name: string | null;
  /** The beginning of its task, in one line, secrets hidden; `null`: not known, as with Codex, which encrypts it. */
  task: string | null;
  models: string[];
  startedAt: string | null;
  endedAt: string | null;
  /** When it worked: the time it waited to be set to work again is left out. */
  workedMs: number;
  /** The tools it called, and how many of the calls failed. */
  tools: number;
  toolsFailed: number;
  /** `ms`: how long tests ran; those that ran at once count once. */
  tests: { runs: number; failed: number; ms: number };
  /** It ended with an error in place of a report. */
  failed: boolean;
} & Spent;

/** Something that was put into the context: `tokens` estimated, over all the times it was. */
export type LoadedFacts = {
  what: "instructions" | "memory" | "skill" | "skill list" | "tool list" | "file" | "other";
  name: string;
  times: number;
  tokens: number;
};

export type CompactionFacts = {
  line: number;
  at: string | null;
  /** The user asked for it; `null`: the transcript does not say. */
  byHand: boolean | null;
  tokensBefore: number | null;
  tokensAfter: number | null;
};

export type SessionFacts = {
  id: string;
  provider: SessionProvider;
  /** Which rules counted. */
  rules: number;
  /** The copy it was counted from: a transcript with another hash has other facts. */
  transcript: { sha256: string; lines: number; copiedAt: string };
  startedAt: string | null;
  endedAt: string | null;
  /** `workedMs`, `waitedForUserMs` and `waitedForEventsMs` are over the turns: a wait counts for who ended it. `subAgentsMs`: only sub-agents worked,
   *  the session's agent having ended its turn. `dialogMs`: the agent waited for the answer to a dialog. `testsMs`: tests ran, the sub-agents'
   *  too, those that ran at once counted once. `toolsMs`: the agent stood still for tools, tests, sub-agents and dialogs not among them. */
  time: { spanMs: number; workedMs: number; subAgentsMs: number; waitedForUserMs: number; waitedForEventsMs: number; dialogMs: number; testsMs: number; toolsMs: number };
  /** The sub-agents' included, as in the session's summary. */
  tokens: TokenTotals;
  costUsd: number | null;
  /** By the model it ran on, the sub-agents' included. */
  models: ({ model: string } & Spent)[];
  turns: TurnFacts[];
  /** The quarters of an hour in which something happened, earliest first, `at: null` last. */
  activity: ActivityFacts[];
  /** Those of the session's own agent. */
  tools: ToolFacts[];
  testRuns: TestRunFacts[];
  subAgents: SubAgentFacts[];
  compactions: CompactionFacts[];
  clears: number;
  refusals: number;
  interruptions: number;
  failures: number;
  loaded: LoadedFacts[];
  /** What the user wrote: `words` they typed themselves, wherever; texts of an app and those that may be one's are not counted. */
  user: { messages: number; words: number; pastedWords: number; answers: number; comments: number };
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNumbers = (v: Record<string, unknown>, keys: readonly string[]): boolean => keys.every((key) => typeof v[key] === "number");

/** True for a well-formed `analysis.text` answer. */
export function isPreparedText(v: unknown): v is PreparedText {
  return (
    isObject(v) &&
    typeof v.id === "string" &&
    isStream(v.stream) &&
    isNumbers(v, ["rules", "through"]) &&
    Array.isArray(v.pieces) &&
    v.pieces.every((p) => isObject(p) && isNumbers(p, ["number", "from", "through", "tokens"]) && typeof p.read === "boolean" && typeof p.cut === "string" && typeof p.text === "string")
  );
}

const FACT_LISTS = ["models", "turns", "activity", "tools", "testRuns", "subAgents", "compactions", "loaded"] as const;

/** True for a well-formed `analysis.facts` answer. */
export function isSessionFacts(v: unknown): v is SessionFacts {
  return (
    isObject(v) &&
    typeof v.id === "string" &&
    isNumbers(v, ["rules", "clears", "refusals", "interruptions", "failures"]) &&
    isObject(v.transcript) &&
    typeof v.transcript.sha256 === "string" &&
    isObject(v.time) &&
    isObject(v.tokens) &&
    isObject(v.user) &&
    FACT_LISTS.every((key) => Array.isArray(v[key]) && (v[key] as unknown[]).every(isObject))
  );
}
