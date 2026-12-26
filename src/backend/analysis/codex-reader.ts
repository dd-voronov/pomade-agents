// A Codex rollout, record by record (its records: `../stores/codex.ts`). What it cannot tell: Codex encrypts what an agent and its sub-agents
// write to each other, so of those messages only the sender is known; and nothing in a rollout marks a paste.

import type { LoadedFacts, MessagePart } from "../../shared/analysis.ts";
import { CODEX_CONTEXT_RE, codexInputPrompt, codexPrompt, isPomadeFileContext } from "../stores/prompts.ts";
import { messageParts } from "./message-parts.ts";
import type { Gathering, ToolCall, TranscriptReader } from "./reading.ts";
import { codexUse, oneLine } from "./tools.ts";

type Shape = Record<string, unknown>;

const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const textOf = (v: unknown): string => (typeof v === "string" ? v : "");
const objects = (v: unknown): Shape[] => (Array.isArray(v) ? v.filter(isObject) : []);

/** The texts of a content or an output, joined. */
export const contentOf = (v: unknown): string => (typeof v === "string" ? v : objects(v).flatMap((part) => (typeof part.text === "string" ? [part.text] : [])).join("\n"));

/** Codex asks after what still runs, or waits for it. */
export const POLLING = new Set(["wait", "wait_agent", "write_stdin", "list_agents"]);
const ASKS_USER = "request_user_input";

/** How the output of a tool that failed begins. */
export const FAILED_RE = /^(?:Exit code: [1-9]|Script failed|[\w-]+ failed: )|\bProcess exited with code [1-9]/;
const REFUSED_RE = /rejected by user|approval request aborted|patch rejected/i;

/** What Codex puts under the developer's or the user's role, by how it begins. */
function contextOf(text: string): { what: LoadedFacts["what"]; name: string } {
  const start = text.trimStart();
  const agents = /^# AGENTS\.md instructions(?: for (.+))?/.exec(start);
  if (agents !== null) return { what: "instructions", name: agents[1]?.trim() ?? "AGENTS.md" };
  if (start.startsWith("<skills_instructions")) return { what: "skill list", name: "skills" };
  const skill = /^<skill>\s*<name>([^<]*)<\/name>/.exec(start)?.[1];
  if (skill !== undefined) return { what: "skill", name: skill.trim() };
  return { what: "other", name: /^<([a-zA-Z][\w -]*)>/.exec(start)?.[1]?.replace(/_/g, " ") ?? "Codex's context" };
}

/** The same text whichever record holds it: a picture has a tag in one and none in the other. */
const same = (text: string): string => text.replace(/<\/?image\b[^>]*>/g, "").replace(/\s+/g, "");

/** A second record of a compaction comes within this many lines. */
const COMPACTION_LINES = 20;

export function codexReader(gathering: Gathering): TranscriptReader {
  const calls = new Map<string, ToolCall & { given: Shape }>();
  /** The user's messages one kind of record had and the other not yet: a rollout may have both, or one. */
  const waiting = { event: [] as string[], item: [] as string[] };
  let begun = false;
  let compactedAt = -Infinity;

  const prompted = (text: string, by: "event" | "item"): void => {
    const other = waiting[by === "event" ? "item" : "event"];
    const at = other.indexOf(same(text));
    if (at !== -1) {
      other.splice(at, 1);
      return;
    }
    waiting[by].push(same(text));
    gathering.message("prompt", messageParts(text, gathering.before));
  };

  /** What a message to or from a sub-agent says, as far as it is not encrypted. */
  const between = (payload: Shape): void => {
    const text = contentOf(payload.content);
    const says = /\nPayload:\n?([\s\S]*)$/.exec(text)?.[1]?.trim() ?? "";
    const final = /^Message Type: FINAL/m.test(text);
    gathering.said({ kind: final ? "report" : "session", author: "sub-agent", name: textOf(payload.author) || "?", text: says === "" ? "(encrypted by Codex)" : says });
  };

  const compacted = (line: number): void => {
    if (line - compactedAt > COMPACTION_LINES) {
      gathering.compacted({ byHand: null, tokensBefore: null, tokensAfter: null });
      gathering.said({ kind: "compaction", author: "agent", text: "" });
    }
    compactedAt = line;
  };

  /** A dialog's questions and the user's answers, by the questions' ids. */
  const dialog = (given: Shape, output: string): void => {
    const questions = objects(given.questions);
    let answers: Shape = {};
    try {
      const parsed: unknown = JSON.parse(output);
      if (isObject(parsed) && isObject(parsed.answers)) answers = parsed.answers;
    } catch {
      // It was not answered.
    }
    const asked = questions.map((question) => [textOf(question.question), ...objects(question.options).map((option) => `- ${textOf(option.label)}: ${textOf(option.description)}`)].join("\n"));
    if (asked.length > 0) gathering.said({ kind: "reply", author: "agent", name: "dialog", text: asked.join("\n") });
    const parts = questions.flatMap((question): MessagePart[] => {
      const answer = answers[textOf(question.id)];
      const labels = new Set(objects(question.options).map((option) => textOf(option.label)));
      const given = isObject(answer) && Array.isArray(answer.answers) ? answer.answers.map(textOf) : [];
      return given.flatMap((one) => (labels.has(one) ? [{ as: "chosen" as const, text: one }] : messageParts(one.replace(/^user_note: /, ""), gathering.before)));
    });
    gathering.message("dialog", parts);
  };

  const result = (payload: Shape): void => {
    const call = calls.get(textOf(payload.call_id));
    const text = contentOf(payload.output);
    gathering.secrets.learn(text);
    if (call === undefined) return;
    const refused = REFUSED_RE.test(text.slice(0, 400));
    const failed = !refused && FAILED_RE.test(text.slice(0, 400));
    gathering.result(call, failed, text.length);
    if (call.name === ASKS_USER) return dialog(call.given, text);
    const name = call.use.what[0] ? `${call.name}: ${call.use.what[0]}` : call.name;
    if (refused) gathering.said({ kind: "refusal", author: "user", text: name, parts: [] });
    else if (failed) gathering.said({ kind: "failure", author: "system", name, text: oneLine(text) });
  };

  const item = (payload: Shape): void => {
    switch (payload.type) {
      case "message": {
        const text = contentOf(payload.content).trim();
        if (text === "") return;
        if (payload.role === "assistant") return gathering.said({ kind: payload.phase === "commentary" ? "remark" : "reply", author: "agent", text });
        if (payload.role === "user" && !CODEX_CONTEXT_RE.test(text)) {
          const prompt = codexInputPrompt(text) ?? (isPomadeFileContext(text) ? text : null);
          if (prompt !== null) prompted(prompt, "item");
          return;
        }
        const { what, name } = contextOf(text);
        return gathering.load(what, name, text.length);
      }
      case "agent_message":
        return between(payload);
      case "function_call":
      case "custom_tool_call": {
        const name = textOf(payload.name) || "?";
        const given = payload.arguments ?? payload.input;
        let input: Shape = {};
        try {
          const parsed: unknown = JSON.parse(textOf(given));
          if (isObject(parsed)) input = parsed;
        } catch {
          // A script or a patch.
        }
        gathering.secrets.learn(typeof input.cmd === "string" ? input.cmd : textOf(given));
        // What is typed into a program that asks for a password has no name beside it that says so.
        if (typeof input.chars === "string") gathering.secrets.learn(input.chars);
        calls.set(textOf(payload.call_id), Object.assign(gathering.call(name, codexUse(name, given), POLLING.has(name) || name === ASKS_USER), { id: textOf(payload.call_id), given: input }));
        return;
      }
      case "function_call_output":
      case "custom_tool_call_output":
        return result(payload);
      case "web_search_call":
        gathering.call("web_search", { group: "other", label: "web search", what: isObject(payload.action) && textOf(payload.action.query) !== "" ? [oneLine(textOf(payload.action.query))] : [] });
        return;
      case "tool_search_call":
        gathering.call("tool_search", { group: "other", label: "tool search", what: [] });
        return;
    }
  };

  const event = (payload: Shape, line: number): void => {
    switch (payload.type) {
      case "user_message": {
        const text = textOf(payload.message);
        const prompt = codexPrompt(text) ?? (isPomadeFileContext(text.trim()) ? text.trim() : null);
        if (prompt !== null) prompted(prompt, "event");
        else if ((Array.isArray(payload.images) && payload.images.length > 0) || (Array.isArray(payload.local_images) && payload.local_images.length > 0)) prompted("[image]", "event");
        return;
      }
      case "turn_aborted":
        if (payload.reason === "interrupted") gathering.said({ kind: "interruption", author: "user", text: "" });
        return;
      case "thread_rolled_back": {
        const turns = typeof payload.num_turns === "number" ? payload.num_turns : 1;
        return gathering.said({ kind: "system", author: "system", text: `the user took back the last ${turns === 1 ? "turn" : `${turns} turns`}: the agent does not have ${turns === 1 ? "it" : "them"} any more` });
      }
      case "sub_agent_activity":
        if (typeof payload.agent_thread_id === "string" && typeof payload.agent_path === "string") gathering.agents.set(payload.agent_thread_id, { name: payload.agent_path });
        return;
      case "context_compacted":
        return compacted(line);
      case "error":
      case "stream_error":
        return gathering.said({ kind: "failure", author: "system", text: oneLine(textOf(payload.message)) });
    }
  };

  return {
    read(record, line) {
      if (!isObject(record) || !isObject(record.payload)) return;
      const { payload } = record;
      gathering.at(line, record.timestamp);
      if (record.type === "session_meta") {
        if (!begun && isObject(payload.base_instructions)) gathering.load("instructions", "Codex's own", textOf(payload.base_instructions.text).length);
        begun = true;
      } else if (record.type === "response_item") item(payload);
      else if (record.type === "event_msg") event(payload, line);
      else if (record.type === "compacted") compacted(line);
    },
  };
}
