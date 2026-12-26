// The `pomade-agents` command (ARCHITECTURE §7, docs/contracts/command.md "Command"): what it prints and how it exits for
// the arguments it is given. It reads no file itself — every answer comes from the app's backend
// through Pomade's broker, so the command, the UI and other apps see one truth. Sub-commands are a
// table (`SUB_COMMANDS`); each parses its own options and fails with a `Failure`, which becomes one
// line on stderr and its exit status.

import type { JsonValue } from "pomade-kit/protocol";

import { SESSIONS_GET_METHOD, SESSIONS_OF_TAB_METHOD, isSessionsGetResult, isSessionsOfTabResult, type Session } from "../shared/sessions.ts";
import { ANALYSIS_FACTS_METHOD, ANALYSIS_TEXT_METHOD, STREAMS, isPreparedText, isSessionFacts, isStream, type PreparedTextParams, type Stream } from "../shared/analysis.ts";
import { runsCommand, RUNS_COMMANDS } from "./analysis-runs.ts";
import { ANALYSIS_TIMEOUT_MS, COMMAND, EXIT, Failure, RECORDS_FOLDER, call, connected, unexpected, unknownSession, usageFailure, type CommandDeps, type Connected } from "./calls.ts";
import { graphCommand } from "./graph.ts";
import { factsText, linesOf, preparedText, type Lines } from "./analysis-text.ts";
import { sessionText } from "./session-text.ts";

export const SHOW_USAGE = `Usage: ${COMMAND} show [--session <id>] [--json]

Print a session: its name, status and note, live state, agent, project, start folder, times,
messages, tokens and ~$ cost, transcript.

  --session <id>  the session with this id (the provider's session id); without it, the
                  session of the agent tab this terminal runs in
  --json          the session as one JSON document, the shape the app's sessions.get answers
  --help          print this help

Exit status: 0 printed · 1 failed · 2 usage · 3 Pomade not running · 4 the app's backend not
answering · 5 not in a Pomade terminal and no --session · 6 the tab has no session ·
7 no such session.
`;

export const USAGE = `Usage: ${COMMAND} <command> [options]

Agent sessions as the Agents app keeps them, for agents and scripts.

Commands:
  show [--session <id>] [--json]   print a session — by default, the one of the agent tab
                                   this terminal runs in
  analysis facts|text --session <id>
                                   print what the app counted in a session, or its text
                                   prepared for reading
  analysis start|next|work|hand-in|…
                                   analyze sessions: get pieces of work, hand in what was
                                   found, see what came of it ("analysis start --help")
  graph lately|search|show         look through the knowledge graph

Run "${COMMAND} <command> --help" for a command's options. The session records themselves are
files in <workspace>/${RECORDS_FOLDER}/; the pomade-agents-sessions skill describes them.
`;

export const ANALYSIS_USAGE = `Usage: ${COMMAND} analysis facts --session <id> [--json]
       ${COMMAND} analysis text --session <id> [--stream <stream>] [--from <line>]
                                        [--piece <n>] [--lines <a>-<b>] [--json]

Print what the app makes of a session by rules, without AI, from its copy of the transcript.

  facts  tokens and ~$ cost, time, turns, tools, test runs, sub-agents, compactions, what was
         loaded into the context, the user's words
  text   the conversation: what was said whole, what was done in one line, each entry with its
         line in the transcript, its time (UTC) and its author; known secrets are hidden

  --session <id>     the session with this id (the provider's session id)
  --stream <stream>  text: which entries — knowledge (all, the default), language (what the
                     user and the agent said to each other) or work (all, with times to the
                     second)
  --from <line>      text: the last line read before; what comes up to it is marked as read,
                     and what is new begins a piece of its own
  --piece <n>        text: only this piece; a long session comes in several
  --lines <a>-<b>    text: only the entries that begin on these lines of the transcript
  --json             one JSON document, the shape the app's analysis.facts or analysis.text
                     answers
  --help             print this help

Analysing sessions with agents: "${COMMAND} analysis start --help".

Exit status: as "${COMMAND} show".
`;

interface ShowOptions {
  session: string | null;
  json: boolean;
  help: boolean;
}

export function parseShow(args: readonly string[]): ShowOptions {
  const options: ShowOptions = { session: null, json: false, help: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--session" || arg.startsWith("--session=")) {
      if (options.session !== null) throw usageFailure("--session is given twice", "show ");
      const value = arg === "--session" ? args[++i] : arg.slice("--session=".length);
      if (value === undefined || value === "" || value.startsWith("-")) throw usageFailure("--session needs a session id", "show ");
      options.session = value;
    } else if (arg.startsWith("-")) throw usageFailure(`unknown option ${arg}`, "show ");
    else throw usageFailure(`show takes no argument (got "${arg}")`, "show ");
  }
  return options;
}

/** Which session a command acts on: the one `--session` names, or the one bound to the calling terminal's tab. */
type Target = { id: string } | { tabId: string };

function targetOf(session: string | null, tabId: string | null): Target {
  if (session !== null) return { id: session };
  if (tabId === null) throw new Failure(EXIT.noTab, "not in a Pomade terminal (POMADE_TAB_ID is not set) — name the session with --session <id>.");
  return { tabId };
}

async function sessionOf(link: Connected, target: Target): Promise<Session> {
  if ("id" in target) {
    const answer = await call(link, SESSIONS_GET_METHOD, { id: target.id }, () => unknownSession(target.id));
    if (!isSessionsGetResult(answer)) throw unexpected(SESSIONS_GET_METHOD);
    return answer.session;
  }
  const answer = await call(link, SESSIONS_OF_TAB_METHOD, { tabId: target.tabId });
  if (!isSessionsOfTabResult(answer)) throw unexpected(SESSIONS_OF_TAB_METHOD);
  if (!answer.agentTab) throw new Failure(EXIT.noSessionInTab, "this terminal's tab runs no agent — it is not an agent tab. Run it in an agent's tab, or name the session with --session <id>.");
  if (answer.session === null) throw new Failure(EXIT.noSessionInTab, "the agent in this tab has no session yet — it starts one with its first prompt. Or name a session with --session <id>.");
  return answer.session;
}

async function show(args: readonly string[], deps: CommandDeps): Promise<number> {
  const options = parseShow(args);
  if (options.help) {
    deps.out(SHOW_USAGE);
    return EXIT.ok;
  }
  // Settled before connecting: a terminal outside Pomade fails the same with Pomade open or closed.
  const target = targetOf(options.session, deps.tabId);
  const link = await connected(deps);
  try {
    const session = await sessionOf(link, target);
    if (options.json) deps.out(`${JSON.stringify(session, null, 2)}\n`);
    else deps.out(sessionText(session, await link.projectNames()));
    return EXIT.ok;
  } finally {
    link.close();
  }
}

interface AnalysisOptions {
  what: "facts" | "text";
  session: string;
  stream: Stream | null;
  from: number | null;
  piece: number | null;
  lines: Lines | null;
  json: boolean;
}

/** `null`: only help is asked for. */
export function parseAnalysis(args: readonly string[]): AnalysisOptions | null {
  const help = "analysis ";
  if (args.includes("--help") || args.includes("-h")) return null;
  const [what, ...rest] = args;
  if (what !== "facts" && what !== "text") throw usageFailure(what === undefined || what.startsWith("-") ? `analysis needs facts, text, ${RUNS_COMMANDS.join(", ")}` : `analysis knows facts, text, ${RUNS_COMMANDS.join(", ")} (got "${what}")`, help);
  const given = new Map<string, string>();
  let json = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] ?? "";
    if (arg === "--json") {
      json = true;
      continue;
    }
    const [option = "", ...value] = arg.split("=");
    const known = option === "--session" || (what === "text" && ["--stream", "--from", "--piece", "--lines"].includes(option));
    if (!known) throw usageFailure(arg.startsWith("-") ? `unknown option ${option}` : `analysis ${what} takes no argument (got "${arg}")`, help);
    if (given.has(option)) throw usageFailure(`${option} is given twice`, help);
    const text = arg.includes("=") ? value.join("=") : (rest[++i] ?? "");
    if (text === "" || text.startsWith("-")) throw usageFailure(`${option} needs a value`, help);
    given.set(option, text);
  }
  const number = (option: string, least: number): number | null => {
    const text = given.get(option);
    if (text === undefined) return null;
    const value = Number(text);
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value < least) throw usageFailure(`${option} needs a number from ${least}`, help);
    return value;
  };
  const session = given.get("--session");
  if (session === undefined) throw usageFailure("analysis needs --session <id>", help);
  const stream = given.get("--stream") ?? null;
  if (stream !== null && !isStream(stream)) throw usageFailure(`--stream is one of ${STREAMS.join(", ")}`, help);
  const asked = given.get("--lines");
  const [, first, last] = /^(\d+)-(\d+)$/.exec(asked ?? "") ?? [];
  if (asked !== undefined && (first === undefined || Number(first) > Number(last))) throw usageFailure("--lines needs two lines of the transcript, as 120-180", help);
  return { what, session, stream, from: number("--from", 0), piece: number("--piece", 1), lines: first === undefined ? null : { from: Number(first), through: Number(last) }, json };
}

async function analysis(args: readonly string[], deps: CommandDeps): Promise<number> {
  if (RUNS_COMMANDS.includes(args[0] ?? "")) return runsCommand(args, deps);
  const options = parseAnalysis(args);
  if (options === null) {
    deps.out(ANALYSIS_USAGE);
    return EXIT.ok;
  }
  const { what, session: id, stream, from, piece, lines, json } = options;
  const link = await connected(deps);
  try {
    const ask = (method: string, params: JsonValue): Promise<unknown> => call(link, method, params, () => unknownSession(id), ANALYSIS_TIMEOUT_MS);
    if (what === "facts") {
      const facts = await ask(ANALYSIS_FACTS_METHOD, { id });
      if (!isSessionFacts(facts)) throw unexpected(ANALYSIS_FACTS_METHOD);
      deps.out(json ? `${JSON.stringify(facts, null, 2)}\n` : factsText(facts));
      return EXIT.ok;
    }
    const params: PreparedTextParams = { id, ...(stream === null ? {} : { stream }), ...(from === null ? {} : { from }) };
    const text = await ask(ANALYSIS_TEXT_METHOD, params);
    if (!isPreparedText(text)) throw unexpected(ANALYSIS_TEXT_METHOD);
    const total = text.pieces.length;
    const whole = piece === null ? text.pieces : text.pieces.filter(({ number }) => number === piece);
    if (piece !== null && whole.length === 0) throw new Failure(EXIT.failed, `the text of session ${JSON.stringify(id)} has ${total === 1 ? "1 piece" : `${total} pieces`}, so there is no piece ${piece}.`);
    const pieces = lines === null ? whole : linesOf(whole, lines);
    if (pieces.length === 0 && lines !== null) throw new Failure(EXIT.failed, `no entry of session ${JSON.stringify(id)} begins on the lines ${lines.from} to ${lines.through}; it has ${text.through} lines.`);
    deps.out(json ? `${JSON.stringify({ ...text, pieces }, null, 2)}\n` : preparedText({ ...text, pieces }, total));
    return EXIT.ok;
  } finally {
    link.close();
  }
}

/** Each sub-command: its arguments after the name → its exit status. */
const SUB_COMMANDS: Readonly<Record<string, (args: readonly string[], deps: CommandDeps) => Promise<number>>> = { show, analysis, graph: graphCommand };

export async function runCli(argv: readonly string[], deps: CommandDeps): Promise<number> {
  const [name, ...args] = argv;
  try {
    if (name === "--help" || name === "-h" || name === "help") {
      deps.out(USAGE);
      return EXIT.ok;
    }
    if (name === undefined) throw usageFailure("no command given", "");
    const sub = Object.hasOwn(SUB_COMMANDS, name) ? SUB_COMMANDS[name] : undefined;
    if (sub === undefined) throw usageFailure(name.startsWith("-") ? `unknown option ${name}` : `unknown command "${name}"`, "");
    return await sub(args, deps);
  } catch (err) {
    if (!(err instanceof Failure)) throw err;
    deps.err(`${COMMAND}: ${err.message}\n`);
    return err.exit;
  }
}
