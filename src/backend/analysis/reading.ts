// What a reader of transcripts (`claude-reader.ts`, `codex-reader.ts`) gathers while it goes through one, record by record: what was said, the
// tools with their results, and what was put into the context. The prepared text (`prepared.ts`) and the facts (`facts.ts`) are
// made from it.
//
// **Nothing here looks ahead.** What a record becomes depends only on it and on those before it. So the first part of a transcript that grew
// reads as it did before, and a text prepared again is the old one and what is new.

import type { CompactionFacts, Entry, LoadedFacts, MessagePart } from "../../shared/analysis.ts";
import { createSaidBefore, type SaidBefore } from "./likeness.ts";
import { partsText } from "./message-parts.ts";
import { createSecrets, type Secrets } from "./secrets.ts";
import type { ToolUse } from "./tools.ts";

/** An entry as it is read: everything but tools, which are one line only once it is known which stand together. */
export type SaidEntry = Entry & { kind: Exclude<Entry["kind"], "tools"> };

/** One tool the agent used. */
export interface ToolCall {
  kind: "call";
  /** The provider's id of it; absent: it has none. */
  id?: string;
  line: number;
  at: string | null;
  /** The tool's name, as the provider has it. */
  name: string;
  use: ToolUse;
  /** Its result; `null`: there is none yet. */
  result: { line: number; at: string | null; failed: boolean; chars: number } | null;
  /** It went on after its result, which came at once; the result is that of its end when that was told. */
  background: boolean;
  /** Not in the text: the entry its result made says it all (a dialog, a sub-agent's plan). */
  silent: boolean;
}

/** How a sub-agent was started. */
export interface AgentStart {
  /** What for, in a few words; empty: not told. */
  name: string;
  /** The call that started it, with what it was told to do; absent: the transcript does not say. */
  call?: ToolCall;
  task?: string;
}

export type ReadEvent = SaidEntry | ToolCall;

export interface Reading {
  events: ReadEvent[];
  /** Without what is a copy of another session's, as `compactions`. */
  loaded: LoadedFacts[];
  compactions: CompactionFacts[];
  /** By the sub-agent's id. */
  agents: ReadonlyMap<string, AgentStart>;
  /** The last line that is a copy of another session's: this one is a fork of it. 0: none. */
  copiedThrough: number;
  secrets: Secrets;
}

/** Who wrote a message that arrived as the user's (`authorship.ts`). */
export interface Authorship {
  /** `raw`: as the transcript has it, a paste in its tags; `first`: none came before it. */
  of(message: { text: string; raw: string; first: boolean }): Pick<Entry, "author" | "name" | "unsure">;
}

/** About what the text of an estimated token takes (`pieces.ts`), here for what is only counted. */
const LOADED_CHARS_PER_TOKEN = 2.5;
export const tokensOf = (chars: number): number => Math.round(chars / LOADED_CHARS_PER_TOKEN);

type SaidFields = Omit<SaidEntry, "line" | "through" | "at">;

/** Gathers a `Reading`; the reader says at which line and time it is (`at`). */
export function createGathering(authorship: Authorship) {
  const events: ReadEvent[] = [];
  const loaded = new Map<string, LoadedFacts & { chars: number }>();
  const compactions: CompactionFacts[] = [];
  const agents = new Map<string, AgentStart>();
  const secrets = createSecrets();
  const before: SaidBefore = createSaidBefore();
  let line = 0;
  let time: string | null = null;
  let copiedThrough = 0;
  let messages = 0;

  const said = (entry: SaidFields): void => {
    events.push({ ...entry, line, through: line, at: time });
    secrets.learn(entry.text);
    if (entry.kind === "refusal") for (const { text } of entry.parts ?? []) secrets.learn(text);
    if (entry.author === "agent" || entry.author === "sub-agent" || entry.author === "session") before.add(entry.text, line);
  };

  return {
    before,
    secrets,
    agents,
    /** Go on to the record at `next`; one without a time was written after those before it. */
    at(next: number, timestamp: unknown): void {
      line = next;
      if (typeof timestamp === "string" && !Number.isNaN(Date.parse(timestamp))) time = timestamp;
    },
    said,
    /** A message that arrived as the user's. */
    message(via: NonNullable<Entry["via"]>, parts: MessagePart[], raw?: string): void {
      const text = partsText(parts);
      if (text.trim() === "") return;
      const own = via === "prompt" || via === "mid-turn" || via === "command";
      const by = own ? authorship.of({ text, raw: raw ?? text, first: messages === 0 }) : { author: "user" as const };
      if (own) messages += 1;
      said({ kind: "message", via, text, parts, ...by });
    },
    call(name: string, use: ToolUse, silent = false): ToolCall {
      const call: ToolCall = { kind: "call", line, at: time, name, use, result: null, background: false, silent };
      events.push(call);
      return call;
    },
    /** The result of `call`, `chars` long. */
    result(call: ToolCall, failed: boolean, chars: number): void {
      call.result = { line, at: time, failed, chars };
    },
    load(what: LoadedFacts["what"], name: string, chars: number): void {
      if (chars === 0 || copiedThrough === line) return;
      const key = `${what}\0${name}`;
      const known = loaded.get(key) ?? { what, name, times: 0, tokens: 0, chars: 0 };
      known.times += 1;
      known.chars += chars;
      known.tokens = tokensOf(known.chars);
      loaded.set(key, known);
    },
    compacted(facts: Omit<CompactionFacts, "line" | "at">): void {
      if (copiedThrough !== line) compactions.push({ line, at: time, ...facts });
    },
    copied(): void {
      copiedThrough = line;
    },
    get heardBefore(): boolean {
      return events.length > 0;
    },
    done: (): Reading => ({
      events,
      loaded: [...loaded.values()].map(({ what, name, times, tokens }) => ({ what, name, times, tokens })).sort((a, b) => b.tokens - a.tokens || (a.name < b.name ? -1 : 1)),
      compactions,
      agents,
      copiedThrough,
      secrets,
    }),
  };
}

export type Gathering = ReturnType<typeof createGathering>;

/** Reads a transcript's records in their order. */
export interface TranscriptReader {
  read(record: unknown, line: number): void;
}
