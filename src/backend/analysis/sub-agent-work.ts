// When a sub-agent worked and which tools it used, from its transcript. What it spent is counted by the stores' parser, which passes over most of
// these records; this goes through all of them beside it.
//
// It works from what set it to work (its task, a later message) up to its last record before the next such one: in between it may have
// waited for hours to be asked again.

import type { SessionProvider } from "../../shared/sessions.ts";
import { FAILED_RE, contentOf } from "./codex-reader.ts";
import { lineSplitter } from "./lines.ts";
import type { Span } from "./spans.ts";
import { claudeUse, codexUse } from "./tools.ts";

/** One use of a tool. */
export interface ToolRun {
  /** The provider's id of the call: a transcript that repeats another's has the same ones. `undefined`: it has none. */
  id: string | undefined;
  name: string;
  at: string | null;
  /** When its result came; `null`: none did. */
  end: string | null;
  failed: boolean;
  /** The command it ran, when it ran one. */
  command: string | undefined;
}

export interface SubAgentWork {
  spans: Span[];
  runs: ToolRun[];
  /** The first words written to it; `null`: Codex encrypts them. */
  task: string | null;
  /** Its last record is an error of the provider's. */
  failed: boolean;
}

type Shape = Record<string, unknown>;
const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const textOf = (v: unknown): string => (typeof v === "string" ? v : "");
const objects = (v: unknown): Shape[] => (Array.isArray(v) ? v.filter(isObject) : []);

export interface WorkWatch {
  /** The next bytes of the transcript. */
  take(chunk: Buffer): void;
  done(): SubAgentWork;
}

export function watchWork(provider: SessionProvider): WorkWatch {
  const split = lineSplitter();
  const spans: [number, number][] = [];
  const runs = new Map<string, ToolRun>();
  /** It ended its turn, or none began yet. */
  let idle = true;
  let task: string | null = null;
  let failed = false;

  const works = (at: number): void => {
    const last = spans.at(-1);
    if (idle || last === undefined) spans.push([at, at]);
    else last[1] = Math.max(last[1], at);
    idle = false;
  };
  const begins = (id: string, name: string, at: string | null, command: string | undefined): void => {
    if (!runs.has(id)) runs.set(id, { id, name, at, end: null, failed: false, command });
  };
  const ends = (id: string, at: string | null, failed: boolean): void => {
    const run = runs.get(id);
    if (run?.end === null) Object.assign(run, { end: at, failed });
  };

  const claude = (record: Shape, at: string | null, ms: number): void => {
    const blocks = isObject(record.message) ? objects(record.message.content) : [];
    if (record.type === "assistant") {
      works(ms);
      failed = record.isApiErrorMessage === true;
      for (const block of blocks) if (block.type === "tool_use") begins(textOf(block.id), textOf(block.name) || "?", at, claudeUse(textOf(block.name), block.input).command);
    } else if (record.type === "user") {
      const results = blocks.filter((block) => block.type === "tool_result");
      if (results.length === 0) {
        idle = true;
        const said = isObject(record.message) && typeof record.message.content === "string" ? record.message.content : blocks.map((block) => textOf(block.text)).join("\n");
        if (said.trim() !== "") task ??= said;
      }
      failed = false;
      works(ms);
      for (const block of results) ends(textOf(block.tool_use_id), at, block.is_error === true);
    }
  };
  const codex = ({ payload }: Shape, at: string | null, ms: number): void => {
    if (!isObject(payload)) return;
    works(ms);
    if (payload.type === "error") failed = true;
    else if (payload.type === "task_started" || payload.type === "function_call" || payload.type === "custom_tool_call") failed = false;
    if (payload.type === "task_complete" || payload.type === "turn_aborted") idle = true;
    else if (payload.type === "function_call" || payload.type === "custom_tool_call") {
      const name = textOf(payload.name) || "?";
      begins(textOf(payload.call_id), name, at, codexUse(name, payload.arguments ?? payload.input).command);
    } else if (payload.type === "function_call_output" || payload.type === "custom_tool_call_output") {
      ends(textOf(payload.call_id), at, FAILED_RE.test(contentOf(payload.output).slice(0, 400)));
    }
  };

  return {
    take(chunk) {
      for (const { text } of split(chunk)) {
        if (text.trim() === "") continue;
        let record: unknown;
        try {
          record = JSON.parse(text);
        } catch {
          continue;
        }
        if (!isObject(record)) continue;
        const ms = Date.parse(textOf(record.timestamp));
        // Without a time it says nothing of when.
        if (Number.isNaN(ms)) continue;
        (provider === "codex" ? codex : claude)(record, textOf(record.timestamp), ms);
      }
    },
    done: () => ({ spans, runs: [...runs.values()], task, failed }),
  };
}

/** `content` as it is, `watch` given every chunk of it first. */
export async function* watched(content: AsyncIterable<Buffer>, watch: WorkWatch): AsyncGenerator<Buffer> {
  for await (const chunk of content) {
    watch.take(chunk);
    yield chunk;
  }
}
