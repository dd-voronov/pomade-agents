// `pomade-agents analysis start | next | work | hand-in | …`: how agents get the work of the analysis and hand in what they found, and how to see
// and correct what came of it (docs/CONTRACTS.md "Analysis runs"). Each prints one JSON document; texts to read and results go
// through files or standard input, so no agent has to carry them in a command line.

import { resolve } from "node:path";

import type { JsonValue } from "pomade-kit/protocol";

import { STREAMS, isStream, type Stream } from "../shared/analysis.ts";
import {
  ANALYSIS_ASK_METHOD,
  ANALYSIS_CONTRADICTIONS_METHOD,
  ANALYSIS_END_METHOD,
  ANALYSIS_FAIL_METHOD,
  ANALYSIS_HAND_IN_METHOD,
  ANALYSIS_JOB_METHOD,
  ANALYSIS_LIST_METHOD,
  ANALYSIS_MARK_METHOD,
  ANALYSIS_NEXT_METHOD,
  ANALYSIS_RESULTS_METHOD,
  ANALYSIS_RETRY_METHOD,
  ANALYSIS_SETTLE_METHOD,
  ANALYSIS_START_METHOD,
  ANALYSIS_WORK_METHOD,
  RUN_LIMIT,
  RUN_LIMIT_MAX,
  SOURCE_STATES,
  type HandInAnswer,
  type JobAnswer,
  type NextAnswer,
  type SourceRef,
  type WorkAnswer,
} from "../shared/analysis-runs.ts";
import { ANALYSIS_ADD_DOCUMENT_METHOD, ANALYSIS_DOCUMENTS_METHOD, ANALYSIS_LANGUAGE_METHOD, ANALYSIS_SET_DOCUMENT_METHOD, LANGUAGE_TYPES, type AddDocumentResult } from "../shared/language.ts";
import { ANALYSIS_TIMEOUT_MS, COMMAND, EXIT, Failure, call, connected, usageFailure, type CommandDeps, type Connected } from "./calls.ts";

export const RUNS_USAGE = `Usage: ${COMMAND} analysis <command> [options]

Analyse sessions with agents: the app gives the work and keeps what comes of it.

A run, by the agent that leads it:
  start [--limit <n>] [--stream <stream>]… [--session <id>]… [--document <name>]…
        [--project <id>]… [--set <key>=<value>]…
                      begin a run over what is due, at most ${RUN_LIMIT} sources (up to ${RUN_LIMIT_MAX}), or
                      over the sources that are named, due or not; --set tells its steps
                      something, as the skill of a stream says
  next --run <n>      the next piece of work, for a fresh agent; "then" says what to do:
                      do it, wait until a work is handed in, or end the run
  end --run <n>       end the run

A piece of work, by the agent that does it:
  work --id <n> [--out <folder>]
                      what the step needs. With --out it goes into files there: work.json
                      and the texts to read; else all of it is printed
  hand-in --work <n> [--file <path>] [--skill <version>]
                      hand in the result, JSON from the file or standard input. It is
                      checked: with exit status 8 nothing was kept, and every problem is
                      told; mend it and hand it in again
  fail --work <n> --reason <text>
                      give it up; it is tried again in the next two runs

What came of it:
  list [--state <state>]… [--limit <n>]
                      what is ${SOURCE_STATES.join(", ")},
                      with totals and the last run
  results --session <id> | --document <name> | --project <id>
                      all that came of one
  ask --session <id>…    analyse these in the next run, due or not (--stream, --document and
                      --project as with start)
  retry --session <id>…  try again what failed
  mark --find <n> | --language-find <n> | --signal <id> [--note <text>] [--undo]
                      mark a find as wrong; one in the knowledge graph is disputed there
  contradictions      the pairs in the knowledge graph that contradict each other
  settle --holds <signal> --gives <signal>
                      which of two holds; the other one is replaced by it
  settle --both <signal> --both <signal> [--undo]
                      both hold, and the pair is no longer listed; --undo lists it again
  job [--write]       the Runner job that analyses what is due; --write puts it into Runner's
                      folder of jobs, switched off

The user's language:
  language [--type <type>]… [--from <day>] [--to <day>] [--project <id>] [--situation <words>]
        [--habit <habit>] [--language <en>] [--kind session|document]
        [--session <id> | --document <name>] [--wrong] [--limit <n>]
                      what was found in how the user writes, and how many of their own words were
                      read in those days (YYYY-MM-DD, UTC); --wrong: also what they marked as
                      wrong. Types: ${LANGUAGE_TYPES.slice(0, 4).join(", ")},
                      ${LANGUAGE_TYPES.slice(4).join(", ")}
  documents           the texts of the user's own that are read for it, and their folder
  add-document --file <path> [--for <text>] [--situation <text>]
                      copy a text there; for whom it was written and in what situation
  about-document --document <name> [--for <text>] [--situation <text>]
                      change what is said about one

Streams: ${STREAMS.join(", ")}. Each command prints JSON, but for job.

Exit status: as "${COMMAND} show", and: 8 the result is not right, nothing was kept · 9 the
work was given to another agent meanwhile, leave it.
`;

const HELP = "analysis start ";

interface Options {
  one(name: string): string | undefined;
  all(name: string): string[];
  has(flag: string): boolean;
  number(name: string, max?: number): number | undefined;
}

/** `names` take a value, `many` more than once, `flags` none. */
function parse(what: string, args: readonly string[], names: readonly string[], many: readonly string[] = [], flags: readonly string[] = []): Options {
  const given = new Map<string, string[]>();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    const [option = "", ...value] = arg.split("=");
    if (flags.includes(arg)) {
      given.set(arg, [""]);
      continue;
    }
    if (!names.includes(option) && !many.includes(option)) throw usageFailure(arg.startsWith("-") ? `unknown option ${option}` : `analysis ${what} takes no argument (got "${arg}")`, HELP);
    const held = given.get(option) ?? [];
    if (held.length > 0 && !many.includes(option)) throw usageFailure(`${option} is given twice`, HELP);
    const text = value.length > 0 ? value.join("=") : (args[(i += 1)] ?? "");
    if (text === "" || (value.length === 0 && text.startsWith("--"))) throw usageFailure(`${option} needs a value`, HELP);
    given.set(option, [...held, text]);
  }
  const one = (name: string): string | undefined => given.get(name)?.[0];
  return {
    one,
    all: (name) => given.get(name) ?? [],
    has: (flag) => given.has(flag),
    number(name, max) {
      const text = one(name);
      if (text === undefined) return undefined;
      const value = Number(text);
      if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value < 1 || (max !== undefined && value > max)) throw usageFailure(`${name} needs a number from 1${max === undefined ? "" : ` to ${max}`}`, HELP);
      return value;
    },
  };
}

function needed<T>(value: T | undefined, what: string, option: string): T {
  if (value === undefined) throw usageFailure(`analysis ${what} needs ${option}`, HELP);
  return value;
}

const SOURCE_OPTIONS = ["--session", "--document", "--project"] as const;
const sourcesIn = (options: Options): SourceRef[] => SOURCE_OPTIONS.flatMap((option) => options.all(option).map((id): SourceRef => ({ kind: option.slice(2) as SourceRef["kind"], id })));
function streamsIn(options: Options): { streams?: Stream[] } {
  const streams = options.all("--stream");
  const known = streams.filter(isStream);
  if (known.length < streams.length) throw usageFailure(`--stream is one of ${STREAMS.join(", ")}`, HELP);
  return known.length === 0 ? {} : { streams: known };
}
function settingsIn(options: Options): { options?: Record<string, string> } {
  const set = options.all("--set").map((text) => {
    const at = text.indexOf("=");
    if (at < 1) throw usageFailure("--set needs <key>=<value>", HELP);
    return [text.slice(0, at), text.slice(at + 1)] as const;
  });
  return set.length === 0 ? {} : { options: Object.fromEntries(set) };
}

function aboutIn(options: Options): Record<string, string> {
  return Object.fromEntries(["for", "situation"].flatMap((name) => (options.one(`--${name}`) === undefined ? [] : [[name, options.one(`--${name}`) ?? ""]])));
}

type Ask = <T>(method: string, params: JsonValue) => Promise<T>;
/** What a command does once its options are right. */
type Doing = (ask: Ask, deps: CommandDeps) => Promise<number>;

const print = (deps: CommandDeps, value: unknown): number => {
  deps.out(`${JSON.stringify(value, null, 2)}\n`);
  return EXIT.ok;
};
/** Ask one thing and print the answer. */
const printed =
  (method: string, params: JsonValue): Doing =>
  async (ask, deps) =>
    print(deps, await ask(method, params));

/** File names as the app gives them; nothing else is written. */
const FILE_RE = /^[a-z][a-z0-9-]*\.[a-z]+$/;

async function resultOf(deps: CommandDeps, file: string | undefined): Promise<JsonValue> {
  let text: string | null;
  try {
    text = await deps.read(file ?? null);
  } catch (err) {
    throw new Failure(EXIT.failed, `${file ?? "standard input"} cannot be read: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (text === null) throw usageFailure("analysis hand-in needs --file <path>, or the result on standard input", HELP);
  try {
    return JSON.parse(text) as JsonValue;
  } catch (err) {
    throw new Failure(EXIT.refused, `the result is not JSON, and nothing was kept: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const COMMANDS: Readonly<Record<string, (args: readonly string[], deps: CommandDeps) => Doing>> = {
  start(args, deps) {
    const options = parse("start", args, ["--limit"], ["--stream", "--set", ...SOURCE_OPTIONS]);
    const limit = options.number("--limit", RUN_LIMIT_MAX);
    const sources = sourcesIn(options);
    return printed(ANALYSIS_START_METHOD, {
      ...(limit === undefined ? {} : { limit }),
      ...(sources.length === 0 ? {} : { sources }),
      ...streamsIn(options),
      ...settingsIn(options),
      ...(deps.sessionId !== null ? { session: deps.sessionId } : deps.tabId !== null ? { tabId: deps.tabId } : {}),
    });
  },
  next(args) {
    const run = needed(parse("next", args, ["--run"]).number("--run"), "next", "--run <n>");
    return async (ask, deps) => {
      for (;;) {
        const answer = await ask<NextAnswer>(ANALYSIS_NEXT_METHOD, { run });
        if (answer.then !== "again") return print(deps, answer);
      }
    };
  },
  work(args) {
    const options = parse("work", args, ["--id", "--out"]);
    const work = needed(options.number("--id"), "work", "--id <n>");
    const folder = options.one("--out");
    return async (ask, deps) => {
      const { files, ...told } = await ask<WorkAnswer>(ANALYSIS_WORK_METHOD, { work });
      if (folder === undefined) return print(deps, { ...told, files });
      const names = Object.keys(files).filter((name) => FILE_RE.test(name) && name !== "work.json");
      await deps.write(folder, { "work.json": `${JSON.stringify(told, null, 2)}\n`, ...Object.fromEntries(names.map((name) => [name, files[name] ?? ""])) });
      return print(deps, { assignment: told.assignment, folder, files: ["work.json", ...names] });
    };
  },
  "hand-in"(args) {
    const options = parse("hand-in", args, ["--work", "--file", "--skill"]);
    const work = needed(options.number("--work"), "hand-in", "--work <n>");
    const skill = options.one("--skill");
    return async (ask, deps) => {
      const answer = await ask<HandInAnswer>(ANALYSIS_HAND_IN_METHOD, { work, result: await resultOf(deps, options.one("--file")), ...(skill === undefined ? {} : { skill }) });
      if (answer.ok) return print(deps, answer);
      if ("gone" in answer) throw new Failure(EXIT.gone, answer.gone);
      deps.err(`${COMMAND}: the result is not right, and nothing was kept. Mend it and hand it in again:\n${answer.problems.map((problem) => `- ${problem}\n`).join("")}`);
      return EXIT.refused;
    };
  },
  fail(args) {
    const options = parse("fail", args, ["--work", "--reason"]);
    return printed(ANALYSIS_FAIL_METHOD, { work: needed(options.number("--work"), "fail", "--work <n>"), reason: needed(options.one("--reason"), "fail", "--reason <text>") });
  },
  end: (args) => printed(ANALYSIS_END_METHOD, { run: needed(parse("end", args, ["--run"]).number("--run"), "end", "--run <n>") }),
  ask: (args) => asking("ask", ANALYSIS_ASK_METHOD, args),
  retry: (args) => asking("retry", ANALYSIS_RETRY_METHOD, args),
  list(args) {
    const options = parse("list", args, ["--limit"], ["--state"]);
    const states = options.all("--state");
    const wrong = states.find((state) => !(SOURCE_STATES as readonly string[]).includes(state));
    if (wrong !== undefined) throw usageFailure(`--state is one of ${SOURCE_STATES.join(", ")}`, HELP);
    const limit = options.number("--limit", 5000);
    return printed(ANALYSIS_LIST_METHOD, { ...(states.length === 0 ? {} : { states }), ...(limit === undefined ? {} : { limit }) });
  },
  results(args) {
    const [source, ...more] = sourcesIn(parse("results", args, SOURCE_OPTIONS));
    if (source === undefined || more.length > 0) throw usageFailure("analysis results needs one of --session, --document and --project", HELP);
    return printed(ANALYSIS_RESULTS_METHOD, source);
  },
  mark(args) {
    const options = parse("mark", args, ["--find", "--language-find", "--signal", "--note"], [], ["--undo"]);
    const [find, language, signal] = [options.number("--find"), options.number("--language-find"), options.one("--signal")];
    const named = [find === undefined ? null : { kind: "knowledge", id: find }, language === undefined ? null : { kind: "language", id: language }, signal === undefined ? null : { kind: "signal", id: signal }].filter((one) => one !== null);
    const [target] = named;
    if (target === undefined || named.length > 1) throw usageFailure("analysis mark needs one of --find, --language-find and --signal", HELP);
    const note = options.one("--note");
    return printed(ANALYSIS_MARK_METHOD, { ...target, wrong: !options.has("--undo"), ...(note === undefined ? {} : { note }) });
  },
  contradictions(args) {
    parse("contradictions", args, []);
    return printed(ANALYSIS_CONTRADICTIONS_METHOD, {});
  },
  settle(args) {
    const options = parse("settle", args, ["--holds", "--gives"], ["--both"], ["--undo"]);
    const both = options.all("--both");
    if (both.length > 0) {
      if (both.length !== 2 || options.one("--holds") !== undefined || options.one("--gives") !== undefined) throw usageFailure("analysis settle needs --both twice, without --holds and --gives", HELP);
      return printed(ANALYSIS_SETTLE_METHOD, { both, ...(options.has("--undo") ? { undo: true } : {}) });
    }
    if (options.has("--undo")) throw usageFailure("--undo goes with --both", HELP);
    return printed(ANALYSIS_SETTLE_METHOD, { holds: needed(options.one("--holds"), "settle", "--holds <signal>"), gives: needed(options.one("--gives"), "settle", "--gives <signal>") });
  },
  language(args) {
    const options = parse("language", args, ["--from", "--to", "--project", "--situation", "--habit", "--language", "--kind", "--session", "--document", "--limit"], ["--type"], ["--wrong"]);
    const types = options.all("--type");
    if (!types.every((type) => (LANGUAGE_TYPES as readonly string[]).includes(type))) throw usageFailure(`--type is one of ${LANGUAGE_TYPES.join(", ")}`, HELP);
    for (const day of ["--from", "--to"]) if (options.one(day) !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(options.one(day) ?? "")) throw usageFailure(`${day} needs a day, YYYY-MM-DD`, HELP);
    if (options.one("--kind") !== undefined && !["session", "document"].includes(options.one("--kind") ?? "")) throw usageFailure("--kind is one of session, document", HELP);
    const [source, ...more] = (["--session", "--document"] as const).flatMap((option) => options.all(option).map((id) => ({ kind: option.slice(2), id })));
    if (more.length > 0) throw usageFailure("analysis language takes one of --session and --document", HELP);
    const limit = options.number("--limit", 5000);
    const texts = Object.fromEntries(["from", "to", "project", "situation", "habit", "language", "kind"].flatMap((name) => (options.one(`--${name}`) === undefined ? [] : [[name, options.one(`--${name}`) ?? ""]])));
    return printed(ANALYSIS_LANGUAGE_METHOD, { ...texts, ...(types.length === 0 ? {} : { types }), ...(source === undefined ? {} : { source }), ...(options.has("--wrong") ? { wrong: true } : {}), ...(limit === undefined ? {} : { limit }) });
  },
  documents(args) {
    parse("documents", args, []);
    return printed(ANALYSIS_DOCUMENTS_METHOD, {});
  },
  "add-document"(args) {
    const options = parse("add-document", args, ["--file", "--for", "--situation"]);
    const path = resolve(needed(options.one("--file"), "add-document", "--file <path>"));
    return async (ask, deps) => {
      const added = await ask<AddDocumentResult>(ANALYSIS_ADD_DOCUMENT_METHOD, { path, ...aboutIn(options) });
      if (!added.ok) throw new Failure(EXIT.failed, `nothing was added: ${added.reason}`);
      return print(deps, added);
    };
  },
  "about-document"(args) {
    const options = parse("about-document", args, ["--document", "--for", "--situation"]);
    const about = aboutIn(options);
    if (Object.keys(about).length === 0) throw usageFailure("analysis about-document needs --for <text> or --situation <text>", HELP);
    return printed(ANALYSIS_SET_DOCUMENT_METHOD, { name: needed(options.one("--document"), "about-document", "--document <name>"), ...about });
  },
  job(args) {
    const write = parse("job", args, [], [], ["--write"]).has("--write");
    return async (ask, deps) => {
      const { text, path, state } = await ask<JobAnswer>(ANALYSIS_JOB_METHOD, { write });
      if (state === "no-runner") throw new Failure(EXIT.failed, "Runner has no folder in this workspace: install Runner and open it once, then run it again.");
      if (state === "there") throw new Failure(EXIT.failed, `${path} is there already and stays as it is.`);
      deps.out(state === "written" ? `Written to ${path}, switched off. Look it through in Runner and switch it on there.\n` : text);
      return EXIT.ok;
    };
  },
};

function asking(what: string, method: string, args: readonly string[]): Doing {
  const options = parse(what, args, [], ["--stream", ...SOURCE_OPTIONS]);
  const sources = sourcesIn(options);
  if (sources.length === 0) throw usageFailure(`analysis ${what} needs --session <id>, --document <name> or --project <id>`, HELP);
  return printed(method, { sources, ...streamsIn(options) });
}

export const RUNS_COMMANDS: readonly string[] = Object.keys(COMMANDS);

export async function runsCommand([what = "", ...args]: readonly string[], deps: CommandDeps): Promise<number> {
  if (args.includes("--help") || args.includes("-h")) {
    deps.out(RUNS_USAGE);
    return EXIT.ok;
  }
  // The options are looked through before connecting.
  const doing = COMMANDS[what]?.(args, deps);
  if (doing === undefined) throw usageFailure(`unknown command "analysis ${what}"`, HELP);
  const link: Connected = await connected(deps);
  try {
    return await doing(async <T>(method: string, params: JsonValue) => (await call(link, method, params, undefined, ANALYSIS_TIMEOUT_MS)) as T, deps);
  } finally {
    link.close();
  }
}
