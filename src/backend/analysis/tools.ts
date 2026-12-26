// Tools in one line: what an agent did, by the names Claude Code and Codex give their tools. The text keeps that a
// thing was done and what it was for, never what it returned.

import { basename } from "node:path";

type Shape = Record<string, unknown>;

const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const textOf = (v: unknown): string => (typeof v === "string" ? v : "");

/** What a tool did: `group` holds the uses that are told together, `what` one thing it was done to or for. */
export interface ToolUse {
  group: "read" | "edit" | "run" | "agent" | "send" | "skill" | "other";
  /** For `other`: how the line calls it. */
  label: string;
  what: string[];
  /** The command it ran, when it ran one. */
  command?: string;
}

/** A command is kept to this length: enough for its one line, and to tell a test run. */
const COMMAND_MAX = 4000;
/** How much of a command stands for one without a description. */
const COMMAND_SHOWN = 80;

/** On one line. */
export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
export const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

const run = (command: string, description = ""): ToolUse => {
  const kept = command.slice(0, COMMAND_MAX);
  return { group: "run", label: "ran", what: [oneLine(description) || oneLine(kept)], command: kept };
};
const other = (label: string, ...what: string[]): ToolUse => ({ group: "other", label, what: what.map(oneLine).filter((text) => text !== "") });

/** `mcp__server__do_this` → `do_this`. */
const shortName = (name: string): string => name.split("__").at(-1) ?? name;

/** A Claude Code tool and its input. */
export function claudeUse(name: string, given: unknown): ToolUse {
  const input = isObject(given) ? given : {};
  const file = basename(textOf(input.file_path) || textOf(input.notebook_path));
  switch (name) {
    case "Read":
    case "NotebookRead":
      return { group: "read", label: "read", what: [file] };
    case "Edit":
    case "Write":
    case "MultiEdit":
    case "NotebookEdit":
      return { group: "edit", label: "edited", what: [file] };
    case "Bash":
      return run(textOf(input.command), textOf(input.description));
    case "Agent":
    case "Task":
      return { group: "agent", label: "started sub-agent", what: [oneLine(textOf(input.description))] };
    case "SendMessage": {
      const summary = oneLine(textOf(input.summary));
      return { group: "send", label: "messaged", what: [`${textOf(input.to) || textOf(input.recipient) || "?"}${summary === "" ? "" : ` "${summary}"`}`] };
    }
    case "Skill":
      return { group: "skill", label: "skill", what: [textOf(input.skill)] };
    case "Grep":
    case "Glob":
      return other(name, textOf(input.pattern));
    case "WebSearch":
      return other(name, textOf(input.query));
    case "WebFetch":
      return other(name, textOf(input.url));
    default:
      return other(shortName(name));
  }
}

const jsonOf = (text: unknown): Shape => {
  try {
    const value: unknown = JSON.parse(textOf(text));
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
};

const PATCHED_RE = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm;
const patched = (patch: string): ToolUse => ({ group: "edit", label: "edited", what: [...patch.matchAll(PATCHED_RE)].map(([, path = ""]) => basename(path.trim())) });

/** A Codex tool call: a `function_call` with JSON `arguments`, or a `custom_tool_call` with a text `input`. */
export function codexUse(name: string, given: unknown): ToolUse {
  const args = jsonOf(given);
  switch (name) {
    case "exec_command":
    case "shell":
    case "shell_command":
    case "local_shell": {
      const command = args.cmd ?? args.command;
      return run(Array.isArray(command) ? command.map(String).join(" ") : textOf(command));
    }
    case "exec": {
      // A script that calls tools: its commands are strings in it.
      const script = textOf(given);
      if (script.includes("*** Begin Patch")) return patched(script.replace(/\\n/g, "\n"));
      const commands = [...script.matchAll(/["']?\bcmd["']?\s*:\s*("(?:[^"\\]|\\.)*")/g)].map(([, text = ""]) => textOf(jsonOf(`{"cmd":${text}}`).cmd));
      return commands.length === 0 ? run(script) : { ...run(commands.join("\n")), what: commands.map(oneLine) };
    }
    case "apply_patch":
      return patched(textOf(given));
    case "view_image":
      return { group: "read", label: "read", what: [basename(textOf(args.path))] };
    case "spawn_agent":
      return { group: "agent", label: "started sub-agent", what: [textOf(args.task_name) || textOf(args.agent_type)] };
    case "send_message":
    case "send_input":
    case "followup_task":
      return { group: "send", label: "messaged", what: [textOf(args.target) || textOf(args.id) || "?"] };
    default:
      return other(shortName(name), textOf(args.title) || textOf(args.query));
  }
}

/** Two of them, and how many more. */
function some(all: readonly string[], sep: string): string {
  const each = [...new Set(all.map((what) => cut(what, COMMAND_SHOWN)).filter((what) => what !== ""))];
  return each.slice(0, 2).join(sep) + (each.length > 2 ? ` (+${each.length - 2})` : "");
}

const named = (names: string): string => (names === "" ? "" : ` (${names})`);

/** Uses that stand together, in one line; `hide` takes the secrets out before anything is cut. */
export function toolsLine(uses: readonly ToolUse[], hide: (text: string) => string): string {
  const groups = new Map<string, ToolUse[]>();
  for (const use of uses) {
    const key = use.group === "other" ? `other ${use.label}` : use.group;
    groups.set(key, [...(groups.get(key) ?? []), use]);
  }
  return [...groups.values()]
    .map((same) => {
      const [{ group, label }] = same as [ToolUse, ...ToolUse[]];
      const what = same.flatMap((use) => use.what).map(hide);
      const distinct = new Set(what).size;
      switch (group) {
        case "read":
        case "edit":
          return `${label} ${distinct === 1 ? "1 file" : `${distinct} files`}${named(some(what, ", "))}`;
        case "run":
          return `ran ${same.length === 1 ? "1 command" : `${same.length} commands`}${some(what, "; ").replace(/^(?=.)/, ": ")}`;
        case "agent":
          // Whom it started matters each time: the reports come back under these names.
          return `started ${same.length === 1 ? "a sub-agent" : `${same.length} sub-agents`}: ${what.join("; ")}`;
        case "send":
          return `messaged ${some(what, ", ")}`;
        case "skill":
          return `skill ${some(what, ", ")}`;
        case "other":
          return label + (same.length > 1 ? ` ×${same.length}` : "") + named(some(what, "; "));
      }
    })
    .join("; ");
}

const TEST_RUN_RE = new RegExp(
  [
    String.raw`\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:-\S+\s+)*(?:test|t|e2e)\b`,
    String.raw`\b(?:npm|pnpm|yarn|bun)\s+run\s+(?:-\S+\s+)*[\w:-]*(?:test|e2e|spec)[\w:-]*`,
    String.raw`\b(?:vitest|jest|mocha|ava|pytest|rspec|phpunit|tox|nextest)\b(?!\.config|/|\.)`,
    String.raw`\bplaywright\s+test\b`,
    String.raw`\b(?:go|cargo|swift|deno|dotnet|mix|gradle|gradlew|mvn|bazel|make)\s+(?:\S+\s+)?test\b`,
    String.raw`\bxcodebuild\b.*\btest\b`,
    String.raw`\bnode\s+(?:-\S+\s+)*--test\b`,
    String.raw`\bpython3?\s+-m\s+(?:pytest|unittest)\b`,
  ].join("|"),
);
/** What only speaks of tests: looking through files, writing one, a commit. */
const NO_RUN_RE = /^\s*(?:cat|grep|rg|sed|head|tail|ls|find|echo|git|gh|wc|awk|less|open|mkdir|rm|cp|mv|which|pkill|ps|pgrep|kill)\b/;

/** Whether a command runs tests, by the runners it names; a script of another name that runs some is not told. */
export function isTestRun(command: string): boolean {
  // Texts given to a command (`<<'EOF' … EOF`) are not commands.
  const own = command.replace(/<<-?\s*(["']?)(\w+)\1[\s\S]*?\n\s*\2\b/g, "");
  return own.split(/&&|\|\||[;|\n]/).some((step) => !NO_RUN_RE.test(step) && TEST_RUN_RE.test(step.replace(/"[^"]*"|'[^']*'/g, (quoted) => (/\s/.test(quoted) ? '""' : quoted))));
}
