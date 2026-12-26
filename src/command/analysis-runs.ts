// `pomade-agents analysis start | next | work | hand-in | …`: how agents get the work of the analysis and hand in what they found, and how to see
// and correct what came of it (docs/contracts/analysis.md "Analysis runs"). Each prints one JSON document; texts to read and results go
// through files or standard input, so no agent has to carry them in a command line.

import { join, resolve } from "node:path";

import type { JsonValue } from "pomade-kit/protocol";

import { STREAMS } from "../shared/analysis.ts";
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
  NEXT_WAIT_MAX_MS,
  RUN_LIMIT_MAX,
  SOURCE_STATES,
  type HandInAnswer,
  type JobAnswer,
  type NextAnswer,
  type NextPrinted,
  type WorkAnswer,
} from "../shared/analysis-runs.ts";
import { AGENT_MODELS, MODEL_STEPS } from "../shared/analysis-models.ts";
import { AIMS, AIM_OPTION } from "../shared/analysis-starting.ts";
import { NOTE_STATES, SUGGESTION_STATES } from "../shared/suggestions.ts";
import { HELP, SOURCE_OPTIONS, agentsIn, asking, limitIn, needed, parse, print, printed, settingsIn, sourcesIn, streamsIn, type Doing, type Options } from "./analysis-options.ts";
import { STEPS_FOLDER, pathInside } from "./steps-folder.ts";
import { STARTING_COMMANDS } from "./analysis-starting.ts";
import { SUGGESTION_COMMANDS } from "./analysis-suggestions.ts";
import { ANALYSIS_ADD_DOCUMENT_METHOD, ANALYSIS_DOCUMENTS_METHOD, ANALYSIS_LANGUAGE_METHOD, ANALYSIS_SET_DOCUMENT_METHOD, LANGUAGE_TYPES, type AddDocumentResult } from "../shared/language.ts";
import { ANALYSIS_TIMEOUT_MS, COMMAND, EXIT, Failure, call, connected, usageFailure, type CommandDeps, type Connected } from "./calls.ts";

/** How long `next` waits unless it is told: Claude Code stops a command after two minutes unless told otherwise. */
const NEXT_WAIT_S = 100;
const NEXT_WAIT_MAX_S = 570;

export const RUNS_USAGE = `Usage: ${COMMAND} analysis <command> [options]

Analyze sessions with agents: the app gives the work and keeps what comes of it.

A run, by the agent that leads it:
  start [--limit <n>|all] [--stream <stream>]… [--session <id>]… [--document <name>]…
        [--project <id>]… [--set <key>=<value>]… [--model [<step>=]<model>]…
        [--agents <n>]
                      begin a run over what is due, at most as many sources as "analysis
                      schedule" says or --limit (up to ${RUN_LIMIT_MAX}, or all that wait now), or
                      over the sources that are named, due or not; --set tells its steps
                      something, as the skill of a stream says; --model and --agents hold
                      for this run in place of the settings.
                      "How we work" runs apart, over up to ${RUN_LIMIT_MAX} projects with sessions that
                      became Done since its last run: start --stream work [--project <id>]…
                      [--set ${AIM_OPTION}=${AIMS.join("|")}], else as "analysis schedule" says
  next --run <n> [--wait <seconds>]
                      all that can be given out now: each assignment is for one fresh agent,
                      with the works it does, its model and what to tell it. When there is
                      none, wait until there is, ${NEXT_WAIT_S} seconds unless --wait says otherwise.
                      "then" says what to do: do the assignments and ask again; wait: look
                      whether an agent broke off, and ask again; end the run
  end --run <n>       end the run; it tells what came of it

A piece of work, by the agent that does it:
  work --id <n> [--out <folder>]
                      what the step needs. With --out it goes into files there: work.json
                      and the texts to read; else all of it is printed. The folder is one
                      inside ${STEPS_FOLDER}
  hand-in --work <n> [--file <path>] [--skill <version>]
                      hand in the result, JSON from the file or standard input. It is
                      checked: with exit status 8 nothing was kept, and every problem is
                      told; mend it and hand it in again. The file is one inside
                      ${STEPS_FOLDER}
  fail --work <n>… --reason <text>
                      give works up; each is tried again in the next two runs. One that was
                      handed in stays so

Starting a run:
  run [--for sessions|work] [--limit <n>|all] [--session <id>]… [--again] [--aim <aim>]
      [--agent <id>]
                      start an agent that leads a run now, with no tab: over what waits,
                      or over the ones that are named (--document and --project as with
                      start). "Open" in the app shows it
  leads               the agents that lead runs now, and how the last ones ended
  stop --lead <id>    end such an agent, as "leads" names it. What it handed in stays, and
                      the next run takes the rest
  schedule [--for sessions|work] [--on | --off] [--limit <n>|all] [--aim ${AIMS.join("|")}]
           [--every 30m|2h[@9:00-19:00] | --daily <times> | --weekly <days>@<times> |
            --monthly <days>@<times>] [--only weekdays|weekends]
           [--model <step>=<model>]… [--agents <n>]
                      when Runner starts a run by itself; with options, set it: --limit is
                      how many sessions and documents a run takes, --aim what "how we
                      work" (--for work) optimizes for. Times and days are lists:
                      --daily 9:00,21:00, --weekly mon,thu@9:00, --monthly 1,last@9:00 or
                      first-mon@9:00; --only goes with --every and --daily.
                      --model: what an agent runs on, for every run. Steps: ${MODEL_STEPS.slice(0, 3).join(", ")},
                      ${MODEL_STEPS.slice(3).join(", ")}; models: ${AGENT_MODELS.join(", ")}. --agents: how many
                      sub-agents a run has at a time
  job [--write]       the Runner job that analyzes what is due; --write puts it into Runner's
                      folder of jobs, switched off

What came of it:
  list [--state <state>]… [--limit <n>]
                      what is ${SOURCE_STATES.join(", ")},
                      with totals and the last run
  results --session <id> | --document <name> | --project <id>
                      all that came of one
  ask --session <id>…    analyze these in the next run, due or not (--stream, --document and
                      --project as with start)
  again --session <id>…  read these once more from their beginning in the next run; what came
                      of them before stays
  retry --session <id>…  try again what failed
  mark --find <n> | --language-find <n> | --signal <id> [--note <text>] [--undo]
                      mark a find as wrong; one in the knowledge graph is disputed there
  contradictions      the pairs in the knowledge graph that contradict each other
  settle --holds <signal> --gives <signal>
                      which of two holds; the other one is replaced by it
  settle --both <signal> --both <signal> [--undo]
                      both hold, and the pair is no longer listed; --undo lists it again

The user's language:
  language [--type <type>]… [--from <day>] [--to <day>] [--project <id>] [--situation <words>]
        [--habit <habit>] [--language <en>] [--kind session|document]
        [--session <id> | --document <name>] [--reading <n>] [--wrong] [--limit <n>]
                      what was found in how the user writes, and how many of their own words were
                      read in those days (YYYY-MM-DD, UTC); --wrong: also what they marked as
                      wrong. Types: ${LANGUAGE_TYPES.slice(0, 4).join(", ")},
                      ${LANGUAGE_TYPES.slice(4).join(", ")}.
                      With one session or document, or --reading, also its readings with their
                      dates and models; --reading: the finds of that one, not of the last
  documents           the texts of the user's own that are read for it, and their folder
  add-document --file <path> [--for <text>] [--situation <text>]
                      copy a text there; for whom it was written and in what situation
  about-document --document <name> [--for <text>] [--situation <text>]
                      change what is said about one

Suggestions for how to work, which the stream work makes; none of this puts one into effect:
  suggestions [--state <state>]… [--project <id> | --everywhere] [--session <id>] [--limit <n>]
                      what was suggested, how many sessions wait to be looked at, the last run.
                      States: ${SUGGESTION_STATES.join(", ")}
  notes [--state <state>]… [--project <id> | --everywhere] [--limit <n>]
                      weak signs that were not worth a suggestion, with their proof; the next
                      runs get the open ones. States: ${NOTE_STATES.join(", ")}
  suggestion --id <n>    one with its proof and all that became of it
  accept --id <n> [--text <text>]
                      accept it, perhaps in your own wording
  refuse --id <n> [--reason <text>] [--in-docs]
                      refuse it: why, or that the documents say it already
  apply --id <n>      an accepted one is in effect now, in whatever form
  take-back --id <n>  undo the last of these steps
  to-apply --project <id> | --everywhere
                      the accepted ones with their proof, as one text for an agent that
                      helps to put them into effect

Streams: ${STREAMS.join(", ")}. Each command prints JSON, but for job and to-apply.

Exit status: as "${COMMAND} show", and: 8 the result is not right, nothing was kept · 9 the
work was given to another agent meanwhile, leave it.
`;

function aboutIn(options: Options): Record<string, string> {
  return Object.fromEntries(["for", "situation"].flatMap((name) => (options.one(`--${name}`) === undefined ? [] : [[name, options.one(`--${name}`) ?? ""]])));
}

/** File names as the app gives them; nothing else is written. */
const FILE_RE = /^[a-z][a-z0-9-]*\.[a-z]+$/;

/** `path` as it is, inside the steps' folder. */
function inStepsFolder(command: string, option: string, path: string): string {
  const real = pathInside(STEPS_FOLDER, path);
  if (real === null) throw usageFailure(`analysis ${command} takes as ${option} only a path inside ${STEPS_FOLDER}/, and no link that leads out of it`, HELP);
  return real;
}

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

const toldLead = (then: NextPrinted["then"], { assignments, out }: NextAnswer): NextPrinted => ({
  then,
  ...(assignments.length === 0 ? {} : { assignments: assignments.map(({ works, step, model, task }) => ({ works: works.map(({ work }) => work), step, model, task })) }),
  ...(then !== "wait" ? {} : { out: out.map(({ works, step, since }) => ({ works, step, minutes: Math.max(0, Math.round((Date.now() - Date.parse(since)) / 60_000)) })) }),
});

const COMMANDS: Readonly<Record<string, (args: readonly string[], deps: CommandDeps) => Doing>> = {
  start(args, deps) {
    const options = parse("start", args, ["--limit", "--agents"], ["--stream", "--set", "--model", ...SOURCE_OPTIONS]);
    const sources = sourcesIn(options);
    return printed(ANALYSIS_START_METHOD, {
      ...limitIn(options),
      ...(sources.length === 0 ? {} : { sources }),
      ...streamsIn(options),
      ...settingsIn(options),
      ...agentsIn(options, MODEL_STEPS.filter((step) => step !== "lead")),
      ...(deps.sessionId !== null ? { session: deps.sessionId } : deps.tabId !== null ? { tabId: deps.tabId } : {}),
    });
  },
  next(args) {
    const options = parse("next", args, ["--run", "--wait"]);
    const run = needed(options.number("--run"), "next", "--run <n>");
    const wait = options.one("--wait") === "0" ? 0 : (options.number("--wait", NEXT_WAIT_MAX_S) ?? NEXT_WAIT_S);
    return async (ask, deps) => {
      const until = Date.now() + wait * 1000;
      for (;;) {
        const waitMs = Math.max(0, Math.min(NEXT_WAIT_MAX_MS, until - Date.now()));
        const answer = await ask<NextAnswer>(ANALYSIS_NEXT_METHOD, { run, waitMs });
        if (answer.then === "again" || (answer.then === "wait" && Date.now() < until)) continue;
        deps.out(`${JSON.stringify(toldLead(answer.then, answer))}\n`);
        return EXIT.ok;
      }
    };
  },
  work(args) {
    const options = parse("work", args, ["--id", "--out"]);
    const work = needed(options.number("--id"), "work", "--id <n>");
    const folder = options.one("--out");
    if (folder !== undefined) inStepsFolder("work", "--out", folder);
    return async (ask, deps) => {
      const { files, ...told } = await ask<WorkAnswer>(ANALYSIS_WORK_METHOD, { work });
      if (folder === undefined) return print(deps, { ...told, files });
      const names = Object.keys(files).filter((name) => FILE_RE.test(name) && name !== "work.json");
      for (const name of ["work.json", ...names]) inStepsFolder("work", "--out", join(folder, name));
      await deps.write(folder, { "work.json": `${JSON.stringify(told, null, 2)}\n`, ...Object.fromEntries(names.map((name) => [name, files[name] ?? ""])) });
      return print(deps, { assignment: told.assignment, folder, files: ["work.json", ...names] });
    };
  },
  "hand-in"(args) {
    const options = parse("hand-in", args, ["--work", "--file", "--skill"]);
    const work = needed(options.number("--work"), "hand-in", "--work <n>");
    const skill = options.one("--skill");
    const named = options.one("--file");
    const file = named === undefined ? undefined : inStepsFolder("hand-in", "--file", named);
    return async (ask, deps) => {
      const answer = await ask<HandInAnswer>(ANALYSIS_HAND_IN_METHOD, { work, result: await resultOf(deps, file), ...(skill === undefined ? {} : { skill }) });
      if (answer.ok) return print(deps, answer);
      if ("gone" in answer) throw new Failure(EXIT.gone, answer.gone);
      deps.err(`${COMMAND}: the result is not right, and nothing was kept. Mend it and hand it in again:\n${answer.problems.map((problem) => `- ${problem}\n`).join("")}`);
      return EXIT.refused;
    };
  },
  fail(args) {
    const options = parse("fail", args, ["--reason"], ["--work"]);
    const works = options.all("--work").map(Number);
    if (works.length === 0 || !works.every((work) => Number.isSafeInteger(work) && work > 0)) throw usageFailure("analysis fail needs --work <n>, once for each work", HELP);
    return printed(ANALYSIS_FAIL_METHOD, { works, reason: needed(options.one("--reason"), "fail", "--reason <text>") });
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
    const options = parse("language", args, ["--from", "--to", "--project", "--situation", "--habit", "--language", "--kind", "--session", "--document", "--reading", "--limit"], ["--type"], ["--wrong"]);
    const types = options.all("--type");
    if (!types.every((type) => (LANGUAGE_TYPES as readonly string[]).includes(type))) throw usageFailure(`--type is one of ${LANGUAGE_TYPES.join(", ")}`, HELP);
    for (const day of ["--from", "--to"]) if (options.one(day) !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(options.one(day) ?? "")) throw usageFailure(`${day} needs a day, YYYY-MM-DD`, HELP);
    if (options.one("--kind") !== undefined && !["session", "document"].includes(options.one("--kind") ?? "")) throw usageFailure("--kind is one of session, document", HELP);
    const [source, ...more] = (["--session", "--document"] as const).flatMap((option) => options.all(option).map((id) => ({ kind: option.slice(2), id })));
    if (more.length > 0) throw usageFailure("analysis language takes one of --session and --document", HELP);
    const limit = options.number("--limit", 5000);
    const reading = options.number("--reading");
    const texts = Object.fromEntries(["from", "to", "project", "situation", "habit", "language", "kind"].flatMap((name) => (options.one(`--${name}`) === undefined ? [] : [[name, options.one(`--${name}`) ?? ""]])));
    return printed(ANALYSIS_LANGUAGE_METHOD, { ...texts, ...(types.length === 0 ? {} : { types }), ...(source === undefined ? {} : { source }), ...(reading === undefined ? {} : { reading }), ...(options.has("--wrong") ? { wrong: true } : {}), ...(limit === undefined ? {} : { limit }) });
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
  ...STARTING_COMMANDS,
  ...SUGGESTION_COMMANDS,
};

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
