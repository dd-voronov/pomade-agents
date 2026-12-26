// A Claude Code transcript, record by record (its records: `../stores/claude.ts`). Much of what comes under the user's role is not
// the user's: tool results, reports of sub-agents, other sessions, notifications, skills' bodies, Claude Code's own words. And some
// of the user's words are elsewhere: a message sent while the agent works is an `attachment`; the answers to a dialog, the
// words of a refusal and the comments on an artifact are in the results of tools. Each goes to its author here.

import { basename } from "node:path";

import type { LoadedFacts, MessagePart } from "../../shared/analysis.ts";
import { claudePrompt, commandAsTyped, contentText, isPomadeFileContext, isQueuedMessage } from "../stores/prompts.ts";
import { messageParts } from "./message-parts.ts";
import type { Gathering, ToolCall, TranscriptReader } from "./reading.ts";
import { claudeUse, cut, oneLine } from "./tools.ts";

type Shape = Record<string, unknown>;

const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const textOf = (v: unknown): string => (typeof v === "string" ? v : "");
const objects = (v: unknown): Shape[] => (Array.isArray(v) ? v.filter(isObject) : []);

/** The text blocks of a content, a picture named in its place. */
function wholeText(content: unknown): string {
  if (typeof content === "string") return content;
  return objects(content)
    .flatMap((block) => (block.type === "text" ? [textOf(block.text)] : block.type === "image" ? ["[image]"] : []))
    .join("\n");
}

/** Every text in a value, at any depth. */
function* textsIn(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (typeof value === "object" && value !== null) for (const inner of Object.values(value)) yield* textsIn(inner);
}
const charsIn = (value: unknown): number => [...textsIn(value)].reduce((sum, text) => sum + text.length, 0);

const tag = (text: string, name: string): string => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1]?.trim() ?? "";

/** How a message that begins with a paste begins; other tags there are a client's. */
const PASTED = "<pasted_content";

const REFUSED = "The user doesn't want to proceed";
const REFUSED_SAID = "the user said:";
/** What Claude Code adds for the agent after the user's words. */
const REFUSED_NOTE_RE = /\n+Note: The user's next message may contain[\s\S]*$/;
const CLARIFY_RE = /^The user wants to clarify these questions\./;

const AGENT_MESSAGE_RE = /<agent-message from="([^"]*)"[^>]*>\n?([\s\S]*?)\n?<\/agent-message>/g;
const SESSION_MESSAGE_RE = /<cross-session-message from="[^"]*"(?: from-name="([^"]*)")?[^>]*>\n?([\s\S]*?)\n?<\/cross-session-message>/g;
const REPORT_BEGINS = "The report follows:";

/** A sub-agent's report without what Claude Code puts around it. */
function reportText(text: string): string {
  let report = text;
  const begins = text.slice(0, 1500).indexOf(REPORT_BEGINS);
  if (begins !== -1) report = text.slice(begins + REPORT_BEGINS.length).replace(/^\n+/, "").replace(/^ {2}/gm, "");
  return report
    .replace(/\[harness: [^\n]*\]\n?/g, "")
    .replace(/\n?agentId: [^\n]*(?:\n\([^\n]*\))?/g, "")
    .replace(/<usage>[\s\S]*?<\/usage>/g, "")
    .trim();
}

/** A result that says where the report is, not what it says. */
const NO_REPORT_RE = /its SubagentHandback call|^Async agent launched|^This agent has not reported yet/;

/** The chapter "Errors and fixes" of a compaction's summary; `null`: it has none. */
export function errorsAndFixes(summary: string): string | null {
  const found = /\n[^\S\n]*(?:#+ *)?(?:\*\*)?4\. (?:\*\*)?Errors? and fix[^\n]*\n([\s\S]*?)(?=\n[^\S\n]*(?:#+ *)?(?:\*\*)?5\. |$)/i.exec(summary)?.[1];
  return found === undefined || found.trim() === "" ? null : found.replace(/\s+$/, "").replace(/^\n+/, "");
}

const SKILL_BODY_RE = /^Base directory for this skill: (\S.*)/;

/** What the attachments that carry something for the agent to read are. */
const ATTACHED: Readonly<Record<string, { what: LoadedFacts["what"]; name: string }>> = {
  skill_listing: { what: "skill list", name: "skills" },
  agent_listing_delta: { what: "tool list", name: "agents" },
  deferred_tools_delta: { what: "tool list", name: "tools to look up" },
  mcp_instructions_delta: { what: "tool list", name: "MCP servers" },
  edited_text_file: { what: "other", name: "files changed meanwhile" },
  session_context: { what: "other", name: "session context" },
  environment: { what: "other", name: "environment" },
  hook_additional_context: { what: "other", name: "hooks" },
  hook_success: { what: "other", name: "hooks" },
  task_reminder: { what: "other", name: "reminders" },
  critical_system_reminder: { what: "other", name: "reminders" },
};

const COMMENT_TOOL_RE = /(?:^ArtifactComments|read_comments|read_all_comments)$/;

export function claudeReader(gathering: Gathering): TranscriptReader {
  const seen = new Set<string>();
  /** Tool use id → the call. */
  const calls = new Map<string, ToolCall & { input: Shape }>();
  /** What was told already: a notification or a report comes by several ways. */
  const told = new Set<string>();

  const once = (what: string, text: string): boolean => {
    const key = `${what}\0${text.replace(/\s+/g, " ")}`;
    if (told.has(key)) return false;
    told.add(key);
    return true;
  };
  const agentName = (id: string): string => gathering.agents.get(id)?.name || id.slice(0, 8);

  const report = (raw: string, name: string): void => {
    const text = reportText(raw);
    if (text === "" || NO_REPORT_RE.test(text.slice(0, 300)) || !once("report", text)) return;
    gathering.said({ kind: "report", author: "sub-agent", name: name || "?", text });
  };

  /** What another session, or a sub-agent of this one, sent. */
  const peer = (text: string): void => {
    let known = false;
    for (const [, id = "", said = ""] of text.matchAll(AGENT_MESSAGE_RE)) {
      known = true;
      if (/hand-?back/i.test(said.slice(0, 60))) report(said, agentName(id));
      else if (once(`from ${id}`, said)) gathering.said({ kind: "session", author: "sub-agent", name: agentName(id), text: reportText(said) });
    }
    for (const [, name = "?", said = ""] of text.matchAll(SESSION_MESSAGE_RE)) {
      known = true;
      gathering.said({ kind: "session", author: "session", name, text: said.trim() });
    }
    if (!known) gathering.said({ kind: "session", author: "session", name: "?", text: text.replace(/^Another Claude session sent a message:\n/, "").trim() });
  };

  /** A background task or a sub-agent ended, or a watch has something to tell. */
  const notified = (text: string): void => {
    const summary = tag(text, "summary") || tag(text, "event");
    const status = tag(text, "status");
    const call = calls.get(tag(text, "tool-use-id"));
    const failed = status === "failed" || /\(?exit code [1-9]/.test(summary);
    if (call?.background === true && status !== "") gathering.result(call, failed, 0);
    // The report is the text's end: it may hold tags of its own.
    const result = /<result>\n?([\s\S]*)<\/result>/.exec(text)?.[1] ?? "";
    if (result !== "" && !NO_REPORT_RE.test(result.slice(0, 300))) {
      report(result, /Agent "(.*?)"/.exec(summary)?.[1] ?? agentName(tag(text, "task-id")));
      if (!failed) return;
    }
    if (summary === "" || /^Agent ".*" (?:finished|completed)/.test(summary) || !once("notice", `${tag(text, "task-id")} ${summary}`)) return;
    if (failed) gathering.said({ kind: "failure", author: "system", text: oneLine(summary) });
    else gathering.said({ kind: "system", author: "system", text: oneLine(summary) });
  };

  const prompted = (text: string, via: "prompt" | "mid-turn"): void => {
    gathering.message(via, messageParts(text, gathering.before), text);
  };

  /** A dialog's questions as the user saw them, and what they answered. */
  const dialog = (input: Shape, result: unknown, text: string, declined: boolean): void => {
    const answered = isObject(result) ? result : {};
    const questions = objects(answered.questions).length > 0 ? objects(answered.questions) : objects(input.questions);
    const numbered = (i: number): string => (questions.length > 1 ? `${i + 1}. ` : "");
    if (questions.length > 0) {
      const asked = questions.map((question, i) => {
        const options = objects(question.options).map((option) => `- ${textOf(option.label)}${textOf(option.description) === "" ? "" : `: ${textOf(option.description)}`}`);
        return [`${numbered(i)}${textOf(question.question)}`, ...options].join("\n");
      });
      gathering.said({ kind: "reply", author: "agent", name: "dialog", text: asked.join("\n") });
    }
    const answers = isObject(answered.answers) ? answered.answers : {};
    const notes = isObject(answered.annotations) ? answered.annotations : {};
    const parts: MessagePart[] = questions.flatMap((question, i): MessagePart[] => {
      const key = textOf(question.question);
      const labels = new Set(objects(question.options).map((option) => textOf(option.label)));
      const given = Array.isArray(answers[key]) ? (answers[key] as unknown[]).map(textOf) : [textOf(answers[key])];
      // Several choices come in one text, and a label may have a comma itself.
      const each = given.flatMap((answer) => (labels.has(answer) ? [answer] : answer.split(", ").every((one) => labels.has(one)) ? answer.split(", ") : [answer])).filter((answer) => answer !== "");
      const chosen = each.filter((answer) => labels.has(answer));
      const typed = each.filter((answer) => !labels.has(answer));
      const note = isObject(notes[key]) ? textOf(notes[key].notes).trim() : "";
      return [
        ...(chosen.length === 0 ? [] : [{ as: "chosen" as const, text: numbered(i) + chosen.join(", ") }]),
        ...[...typed, note].flatMap((own) => (own === "" ? [] : messageParts(own, gathering.before).map((part, at) => (at === 0 && chosen.length === 0 ? { ...part, text: numbered(i) + part.text } : part)))),
      ];
    });
    if (parts.length > 0) return gathering.message("dialog", parts);
    const at = text.indexOf(REFUSED_SAID);
    const said = at === -1 ? "" : text.slice(at + REFUSED_SAID.length).replace(REFUSED_NOTE_RE, "").trim();
    if (said !== "" && !CLARIFY_RE.test(said)) return gathering.message("dialog", messageParts(said, gathering.before));
    if (said !== "") {
      // Not answered but asked back; the answers given by then come along.
      const given = [...said.matchAll(/^- "([\s\S]*?)"\n\s*Answer: (.*)$/gm)].map(([, , answer = ""]) => answer);
      return gathering.message("dialog", [{ as: "chosen", text: ["Wants to talk about these questions first", ...given.map((answer) => `answered so far: ${answer}`)].join("; ") }]);
    }
    if (declined) gathering.said({ kind: "refusal", author: "user", text: "the dialog", parts: [] });
  };

  /** The comments a tool read: those of the artifact's owner are the user's. */
  const comments = (text: string): void => {
    let answer: unknown;
    try {
      answer = JSON.parse(text);
    } catch {
      return;
    }
    if (!isObject(answer)) return;
    const plain = (value: unknown): string => textOf(value).replace(/<\/?untrusted-comment-[0-9a-f]+>/g, "").trim();
    for (const thread of Array.isArray(answer.threads) ? objects(answer.threads) : objects([answer.thread])) {
      const on = cut(oneLine(plain(isObject(thread.anchor) ? thread.anchor.label : "")), 120);
      for (const comment of objects(thread.comments)) {
        const said = plain(comment.text);
        if (said === "" || !once(`comment ${on}`, said)) continue;
        if (comment.author_access === "owner" && comment.source !== "page") {
          gathering.message("comment", [...(on === "" ? [] : [{ as: "chosen" as const, text: on }]), ...messageParts(said, gathering.before)]);
        } else gathering.said({ kind: "session", author: "session", name: `comment by ${plain(comment.author_name) || "?"}`, text: said });
      }
    }
  };

  const toolResult = (block: Shape, result: unknown): void => {
    const call = calls.get(textOf(block.tool_use_id));
    const text = wholeText(block.content);
    gathering.secrets.learn(text);
    if (call === undefined) return;
    const failed = block.is_error === true;
    const refused = failed && text.includes(REFUSED);
    gathering.result(call, failed && !refused, text.length);
    const { name, use, input } = call;
    if (name === "AskUserQuestion") return dialog(input, result, text, refused);
    if (refused) {
      const at = text.indexOf(REFUSED_SAID);
      const said = at === -1 ? "" : text.slice(at + REFUSED_SAID.length).replace(REFUSED_NOTE_RE, "").trim();
      gathering.said({ kind: "refusal", author: "user", text: use.what[0] ? `${name}: ${use.what[0]}` : name, parts: messageParts(said, gathering.before) });
      return;
    }
    if (failed) {
      const why = oneLine(text.replace(/<\/?tool_use_error>/g, "").replace(/^PreToolUse:\S+ hook error: \[[^\]]*\]:/, "a hook said:"));
      gathering.said({ kind: "failure", author: "system", name: use.what[0] ? `${name}: ${use.what[0]}` : name, text: why });
      return;
    }
    if (isObject(result) && typeof result.backgroundTaskId === "string") Object.assign(call, { background: true, result: null });
    if (name === "Read") gathering.load("file", textOf(input.file_path), text.length);
    if (name === "Agent" || name === "Task") {
      if (isObject(result) && typeof result.agentId === "string") gathering.agents.set(result.agentId, { name: use.what[0] ?? "", call, task: textOf(input.prompt) });
      report(text, use.what[0] ?? "");
    }
    if (COMMENT_TOOL_RE.test(name)) comments(text);
  };

  const attachment = (record: Shape, attached: Shape): void => {
    const type = textOf(attached.type);
    if (type === "queued_command") {
      const text = wholeText(attached.prompt);
      const origin = isObject(attached.origin) ? attached.origin.kind : undefined;
      if (attached.commandMode === "task-notification" || origin === "task-notification") notified(text);
      else if (origin === "peer") peer(text);
      else if (isQueuedMessage(record) || text.startsWith(PASTED)) prompted(text.trim(), "mid-turn");
      return;
    }
    if (type === "instructions") {
      for (const file of objects(attached.files)) gathering.load(/mem/i.test(textOf(file.type)) ? "memory" : "instructions", textOf(file.path), charsIn(file.content));
    } else if (type === "nested_memory") gathering.load("instructions", textOf(attached.path), isObject(attached.content) ? charsIn(attached.content.content) : charsIn(attached.content));
    else if (type === "file") gathering.load("file", textOf(attached.filename), charsIn(attached.content));
    else if (type === "invoked_skills") for (const skill of objects(attached.skills)) gathering.load("skill", textOf(skill.name), charsIn(skill.content));
    else {
      const known = ATTACHED[type];
      if (known !== undefined) gathering.load(known.what, known.name, charsIn({ ...attached, type: "", names: null, digests: null, addedNames: null, readdedNames: null }));
    }
  };

  const assistant = (record: Shape, message: Shape): void => {
    if (record.isApiErrorMessage === true || message.model === "<synthetic>") {
      const text = wholeText(message.content).trim();
      if (text !== "" && text !== "No response requested.") gathering.said({ kind: "failure", author: "system", text: oneLine(text) });
      return;
    }
    const blocks = typeof message.content === "string" ? [{ type: "text", text: message.content }] : objects(message.content);
    // A message that goes on to a tool says so itself: only its last word ends the turn.
    const kind = message.stop_reason === "tool_use" ? "remark" : "reply";
    for (const block of blocks) {
      if (block.type === "text" && textOf(block.text).trim() !== "") gathering.said({ kind, author: "agent", text: textOf(block.text).trim() });
      else if (block.type === "tool_use") {
        const name = textOf(block.name) || "?";
        const input = isObject(block.input) ? block.input : {};
        for (const text of textsIn(input)) gathering.secrets.learn(text);
        const call = gathering.call(name, claudeUse(name, input), name === "AskUserQuestion" || name === "ExitPlanMode");
        calls.set(textOf(block.id), Object.assign(call, { id: textOf(block.id), input }));
        if (name === "ExitPlanMode" && textOf(input.plan).trim() !== "") gathering.said({ kind: "reply", author: "agent", name: "plan", text: textOf(input.plan).trim() });
      }
    }
  };

  const user = (record: Shape, message: Shape): void => {
    const { content } = message;
    const results = objects(content).filter((block) => block.type === "tool_result");
    if (results.length > 0) {
      for (const block of results) toolResult(block, record.toolUseResult);
      return;
    }
    const text = wholeText(content).trim();
    if (text === "") return;
    if (record.isCompactSummary === true) {
      // Of a conversation that is in this transcript, only what it alone tells is taken; a summary of one that is not is all there is of it.
      if (!gathering.heardBefore) gathering.said({ kind: "compaction", author: "agent", name: "earlier", text });
      else gathering.said({ kind: "compaction", author: "agent", text: errorsAndFixes(text) ?? "" });
      return;
    }
    const origin = isObject(record.origin) ? record.origin.kind : undefined;
    if (origin === "peer" || text.startsWith("Another Claude session sent")) return peer(text);
    if (origin === "task-notification" || text.startsWith("<task-notification")) return notified(text);
    if (origin === "auto-continuation") return gathering.said({ kind: "system", author: "system", text: oneLine(text) });
    if (record.isMeta === true) {
      const call = calls.get(textOf(record.sourceToolUseID));
      const skill = call?.name === "Skill" ? textOf(call.input.skill) : basename(SKILL_BODY_RE.exec(text)?.[1]?.trim() ?? "");
      if (skill !== "") gathering.load("skill", skill, text.length);
      return;
    }
    if (text.startsWith("[Request interrupted by user")) return gathering.said({ kind: "interruption", author: "user", text: "" });
    if (/^<command-(?:name|message)>/.test(text)) {
      const typed = commandAsTyped(text) ?? "";
      const [name = "", ...rest] = typed.split(" ");
      if (name === "/clear") return gathering.said({ kind: "clear", author: "user", text: "" });
      if (name === "" || name === "/exit" || name === "/quit") return;
      const args = rest.join(" ").trim();
      return gathering.message("command", [{ as: "chosen", text: name }, ...(args === "" ? [] : messageParts(args, gathering.before))]);
    }
    const shell = tag(text, "bash-input");
    if (shell !== "") return gathering.message("shell", [{ as: "chosen", text: oneLine(shell) }]);
    if (record.promptSource === "suggestion_accepted") return gathering.message("suggestion", [{ as: "chosen", text }]);
    if (record.promptSource === "sdk" || record.entrypoint === "sdk-cli") {
      if (!text.startsWith("<")) gathering.said({ kind: "message", via: "prompt", author: "app", name: "a script", text, parts: [{ as: "typed", text }] });
      return;
    }
    // A picture alone has no text for `claudePrompt`, and is the user's all the same.
    if (claudePrompt(record) !== null || text.startsWith(PASTED) || isPomadeFileContext(text) || (origin === "human" && contentText(content)?.trim() === "")) prompted(text, "prompt");
  };

  return {
    read(record, line) {
      if (!isObject(record) || record.isSidechain === true) return;
      if (typeof record.uuid === "string") {
        if (seen.has(record.uuid)) return;
        seen.add(record.uuid);
      }
      gathering.at(line, record.timestamp);
      if (isObject(record.forkedFrom)) gathering.copied();
      if (record.type === "assistant" && isObject(record.message)) assistant(record, record.message);
      else if (record.type === "user" && isObject(record.message)) user(record, record.message);
      else if (record.type === "attachment" && isObject(record.attachment)) attachment(record, record.attachment);
      else if (record.type === "system") {
        if (record.subtype === "compact_boundary") {
          const facts = isObject(record.compactMetadata) ? record.compactMetadata : {};
          const number = (v: unknown): number | null => (typeof v === "number" ? v : null);
          gathering.compacted({ byHand: typeof facts.trigger === "string" ? facts.trigger === "manual" : null, tokensBefore: number(facts.preTokens), tokensAfter: number(facts.postTokens) });
        } else if (record.subtype === "scheduled_task_fire") gathering.said({ kind: "system", author: "system", text: oneLine(`${textOf(record.content)}: ${textOf(record.prompt)}`) });
        else if (record.subtype === "informational" && textOf(record.content).trim() !== "") gathering.said({ kind: "system", author: "system", text: oneLine(textOf(record.content)) });
      }
    },
  };
}
