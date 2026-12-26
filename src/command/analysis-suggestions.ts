// `pomade-agents analysis suggestions | accept | refuse | …`: the suggestions for how to work and what the user makes of them
// (docs/contracts/analysis.md "Suggestions"). None of them puts a suggestion into effect.

import {
  NOTES_METHOD,
  NOTE_STATES,
  SUGGESTIONS_FOR_AGENT_METHOD,
  SUGGESTIONS_METHOD,
  SUGGESTION_ACCEPT_METHOD,
  SUGGESTION_APPLY_METHOD,
  SUGGESTION_METHOD,
  SUGGESTION_REFUSE_METHOD,
  SUGGESTION_STATES,
  SUGGESTION_TAKE_BACK_METHOD,
  type ForAgent,
} from "../shared/suggestions.ts";
import { HELP, needed, parse, printed, type Doing, type Options } from "./analysis-options.ts";
import { EXIT, usageFailure, type CommandDeps } from "./calls.ts";

/** The project named, `null` for everywhere; `undefined`: neither. */
function projectIn(what: string, options: Options): string | null | undefined {
  const project = options.one("--project");
  if (project !== undefined && options.has("--everywhere")) throw usageFailure(`analysis ${what} takes one of --project and --everywhere`, HELP);
  return options.has("--everywhere") ? null : project;
}

function statesIn(options: Options, all: readonly string[]): string[] {
  const states = options.all("--state");
  if (!states.every((state) => all.includes(state))) throw usageFailure(`--state is one of ${all.join(", ")}`, HELP);
  return states;
}

/** A command that takes only the number of a suggestion. */
const byId =
  (what: string, method: string) =>
  (args: readonly string[]): Doing =>
    printed(method, { id: needed(parse(what, args, ["--id"]).number("--id"), what, "--id <n>") });

export const SUGGESTION_COMMANDS: Readonly<Record<string, (args: readonly string[], deps: CommandDeps) => Doing>> = {
  suggestions(args) {
    const options = parse("suggestions", args, ["--project", "--session", "--limit"], ["--state"], ["--everywhere"]);
    const states = statesIn(options, SUGGESTION_STATES);
    const project = projectIn("suggestions", options);
    const session = options.one("--session");
    const limit = options.number("--limit", 5000);
    return printed(SUGGESTIONS_METHOD, { ...(states.length === 0 ? {} : { states }), ...(project === undefined ? {} : { project }), ...(session === undefined ? {} : { session }), ...(limit === undefined ? {} : { limit }) });
  },
  notes(args) {
    const options = parse("notes", args, ["--project", "--limit"], ["--state"], ["--everywhere"]);
    const states = statesIn(options, NOTE_STATES);
    const project = projectIn("notes", options);
    const limit = options.number("--limit", 5000);
    return printed(NOTES_METHOD, { ...(states.length === 0 ? {} : { states }), ...(project === undefined ? {} : { project }), ...(limit === undefined ? {} : { limit }) });
  },
  suggestion: byId("suggestion", SUGGESTION_METHOD),
  accept(args) {
    const options = parse("accept", args, ["--id", "--text"]);
    const text = options.one("--text");
    return printed(SUGGESTION_ACCEPT_METHOD, { id: needed(options.number("--id"), "accept", "--id <n>"), ...(text === undefined ? {} : { text }) });
  },
  refuse(args) {
    const options = parse("refuse", args, ["--id", "--reason"], [], ["--in-docs"]);
    const id = needed(options.number("--id"), "refuse", "--id <n>");
    const reason = options.one("--reason");
    if (reason === undefined && !options.has("--in-docs")) throw usageFailure("analysis refuse needs --reason <text> or --in-docs", HELP);
    return printed(SUGGESTION_REFUSE_METHOD, { id, ...(reason === undefined ? {} : { reason }), ...(options.has("--in-docs") ? { inDocs: true } : {}) });
  },
  apply: byId("apply", SUGGESTION_APPLY_METHOD),
  "take-back": byId("take-back", SUGGESTION_TAKE_BACK_METHOD),
  "to-apply"(args) {
    const project = needed(projectIn("to-apply", parse("to-apply", args, ["--project"], [], ["--everywhere"])), "to-apply", "--project <id> or --everywhere");
    return async (ask, deps) => {
      const { text } = await ask<ForAgent>(SUGGESTIONS_FOR_AGENT_METHOD, { project });
      deps.out(text === "" ? `No accepted suggestion waits to be applied ${project === null ? "everywhere" : `in ${project}`}.\n` : text);
      return EXIT.ok;
    };
  },
};
