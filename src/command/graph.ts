// `pomade-agents graph lately | search | show`: the knowledge graph looked through from a terminal (docs/contracts/knowledge-graph.md "Looking through the knowledge
// graph"). Each prints the method's answer as one JSON document.

import { parseArgs, type ParseArgsOptionsConfig } from "node:util";

import type { JsonValue } from "pomade-kit/protocol";

import { GRAPH_LATELY_METHOD, GRAPH_NODE_METHOD, GRAPH_SEARCH_METHOD } from "../shared/graph-page.ts";
import { ANALYSIS_TIMEOUT_MS, COMMAND, EXIT, call, connected, usageFailure, type CommandDeps } from "./calls.ts";

export const GRAPH_USAGE = `Usage: ${COMMAND} graph <command> [options]

Look through the knowledge graph: what was learned in sessions, and what it is about.

  lately [--by session|project | --group <group>] [--orphans] [--limit <n>]
         [--after <mark>]
                      what was added or changed last, one list or in groups; --group: only
                      the entries of a group that "--by project" named
  search [<words>] [--topic <id>] [--session <id>] [--session-name <part>]
         [--outcome new|repeat|replaces|contradicts] [--project <id>] [--type <type>]…
         [--from <day>] [--to <day>] [--replaced] [--disputed] [--orphans]
         [--limit <n>] [--after <mark>]
                      by words, those of its reason and of what was refused too, by a topic's id
                      or name, or by the id of an entry; replaced ones and those marked as wrong
                      only when asked for; --session: only what comes from that session, what it
                      repeated too; --session-name: from any with this in its name; --outcome:
                      what became of the finds, of these sessions when one is named
  show <id> [--limit <n>]
                      an entry or a topic with its neighbours, at most <n> of each kind

--orphans: only entries and topics that are linked to nothing; the session of an entry does
not count. Days are YYYY-MM-DD. --after takes "next" of the answer before. Each command prints JSON.

Exit status: as "${COMMAND} show".
`;

const HELP = "graph ";
const TEXT = { type: "string" } as const;
const FLAG = { type: "boolean" } as const;

/** What each command is called with, and the options it takes; `limit` is a number. */
const COMMANDS: Readonly<Record<string, { method: string; argument: { key: string; needed: boolean } | null; options: ParseArgsOptionsConfig }>> = {
  lately: { method: GRAPH_LATELY_METHOD, argument: null, options: { by: TEXT, group: TEXT, orphans: FLAG, limit: TEXT, after: TEXT } },
  search: {
    method: GRAPH_SEARCH_METHOD,
    argument: { key: "text", needed: false },
    options: { topic: TEXT, session: TEXT, "session-name": TEXT, outcome: TEXT, project: TEXT, type: { type: "string", multiple: true }, from: TEXT, to: TEXT, replaced: FLAG, disputed: FLAG, orphans: FLAG, limit: TEXT, after: TEXT },
  },
  show: { method: GRAPH_NODE_METHOD, argument: { key: "id", needed: true }, options: { limit: TEXT } },
};

export async function graphCommand([what = "", ...args]: readonly string[], deps: CommandDeps): Promise<number> {
  if ([what, ...args].some((arg) => arg === "--help" || arg === "-h")) {
    deps.out(GRAPH_USAGE);
    return EXIT.ok;
  }
  const command = Object.hasOwn(COMMANDS, what) ? COMMANDS[what] : undefined;
  if (command === undefined) throw usageFailure(`graph needs one of ${Object.keys(COMMANDS).join(", ")}${what === "" ? "" : ` (got "${what}")`}`, HELP);
  const { method, argument, options } = command;
  let parsed;
  try {
    parsed = parseArgs({ args: [...args], options, allowPositionals: argument !== null });
  } catch (err) {
    throw usageFailure((err instanceof Error ? err.message : String(err)).split("\n")[0]?.replace(/\.$/, "") ?? "", HELP);
  }
  const { limit, type, "session-name": sessionName, ...values } = parsed.values;
  const words = parsed.positionals.join(" ");
  if (argument?.needed === true && parsed.positionals.length !== 1) throw usageFailure(`graph ${what} needs one ${argument.key}`, HELP);
  if (limit !== undefined && !/^[1-9]\d{0,4}$/.test(String(limit))) throw usageFailure("--limit needs a number from 1", HELP);
  const params = {
    ...(argument === null || words === "" ? {} : { [argument.key]: words }),
    ...values,
    ...(sessionName === undefined ? {} : { sessionName }),
    ...(type === undefined ? {} : { types: type }),
    ...(limit === undefined ? {} : { limit: Number(limit) }),
  } as JsonValue;
  const link = await connected(deps);
  try {
    deps.out(`${JSON.stringify(await call(link, method, params, undefined, ANALYSIS_TIMEOUT_MS), null, 2)}\n`);
    return EXIT.ok;
  } finally {
    link.close();
  }
}
