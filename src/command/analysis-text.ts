// `pomade-agents analysis` without `--json`: the prepared text with a line above each piece, and the facts as plain lines.

import type { Piece, PreparedText, SessionFacts } from "../shared/analysis.ts";
import { utcStamp } from "./session-text.ts";

const COUNT = new Intl.NumberFormat("en-US");
const MONEY = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const LABEL_WIDTH = 14;
/** How many of a long list the text shows; `--json` has all. */
const LISTED = 8;

function pieceLine({ number, from, through, tokens, read }: Piece, total: number): string {
  return `### piece ${number} of ${total} · lines ${from}–${through} · about ${COUNT.format(tokens)} tokens${read ? " · read before" : ""}`;
}

export interface Lines {
  from: number;
  through: number;
}

const ENTRY_RE = /^L(\d+)\b/;
const DAY_RE = /^== .* ==$/;

/** The entries that begin on these lines, whole and under their day; pieces with none are left out. */
export function linesOf(pieces: readonly Piece[], { from, through }: Lines): Piece[] {
  return pieces.flatMap((piece) => {
    const kept: string[] = [];
    let day: string | null = null;
    let inside = false;
    let [first, last] = [0, 0];
    for (const line of piece.text.split("\n")) {
      if (DAY_RE.test(line)) {
        day = line;
        inside = false;
        continue;
      }
      const [, number] = ENTRY_RE.exec(line) ?? [];
      if (number !== undefined) {
        const at = Number(number);
        inside = at >= from && at <= through;
        if (inside) {
          first ||= at;
          last = at;
          if (day !== null) kept.push(day);
          day = null;
        }
      }
      if (inside) kept.push(line);
    }
    const part = Math.round((piece.tokens * kept.join("\n").length) / Math.max(1, piece.text.length));
    return kept.length === 0 ? [] : [{ ...piece, from: first, through: last, tokens: part, text: `${kept.join("\n").trimEnd()}\n` }];
  });
}

/** `total`: how many pieces the session has, when only some are printed. */
export function preparedText({ id, provider, stream, through, copiedAt, pieces }: PreparedText, total: number): string {
  const head = `# session ${id} · ${provider} · ${stream} · up to line ${through} · copied ${utcStamp(copiedAt)}`;
  return `${[head, ...pieces.map((piece) => `${pieceLine(piece, total)}\n${piece.text.trimEnd()}`)].join("\n")}\n`;
}

function lasting(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  const minutes = Math.round(ms / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

const dollars = (usd: number | null): string => (usd === null ? "—" : `~$${MONEY.format(usd)}`);
const some = (all: readonly string[]): string => (all.length === 0 ? "none" : all.slice(0, LISTED).join(" · ") + (all.length > LISTED ? ` · and ${all.length - LISTED} more` : ""));

export function factsText(facts: SessionFacts): string {
  const { time, tokens, user, testRuns } = facts;
  const failedRuns = testRuns.filter((run) => run.failed).length;
  const rows: [string, string][] = [
    ["session", `${facts.id} · ${facts.provider}`],
    ["counted from", `${COUNT.format(facts.transcript.lines)} lines, copied ${utcStamp(facts.transcript.copiedAt)}`],
    ["from", facts.startedAt === null ? "—" : utcStamp(facts.startedAt)],
    ["to", facts.endedAt === null ? "—" : utcStamp(facts.endedAt)],
    ["agent worked", lasting(time.workedMs)],
    ["waited", `${lasting(time.waitedForUserMs)} for the user · ${lasting(time.dialogMs)} for answers to dialogs · ${lasting(time.waitedForEventsMs)} for something else`],
    ["turns", COUNT.format(facts.turns.length)],
    ["tokens", `${COUNT.format(tokens.input)} in · ${COUNT.format(tokens.output)} out · ${COUNT.format(tokens.cacheRead)} cache read · ${COUNT.format(tokens.cacheWrite)} cache write`],
    ["cost", facts.costUsd === null ? "— a model it ran is not in the price table" : `${dollars(facts.costUsd)} est.`],
    ["models", some(facts.models.map(({ model, costUsd }) => `${model} ${dollars(costUsd)}`))],
    ["sub-agents", facts.subAgents.length === 0 ? "none" : `${facts.subAgents.length}: ${some(facts.subAgents.map(({ name, id, costUsd }) => `${name ?? id} ${dollars(costUsd)}`))}`],
    ["tools", some(facts.tools.map(({ name, calls, failed }) => `${name} ${calls}${failed === 0 ? "" : ` (${failed} failed)`}`))],
    ["test runs", testRuns.length === 0 ? "none" : `${testRuns.length}, ${failedRuns} failed, ${lasting(testRuns.reduce((sum, run) => sum + (run.ms ?? 0), 0))}`],
    ["trouble", `${facts.failures} failures · ${facts.refusals} refusals · ${facts.interruptions} interruptions`],
    ["context", `compacted ${facts.compactions.length} times · cleared ${facts.clears} times`],
    ["loaded", some(facts.loaded.map(({ name, what, tokens: size }) => `${name} (${what}, ~${COUNT.format(size)} tokens)`))],
    ["user wrote", `${COUNT.format(user.words)} words in ${user.messages} messages, ${user.answers} answers and ${user.comments} comments · pasted ${COUNT.format(user.pastedWords)} words`],
  ];
  return `${rows.map(([label, value]) => `${label.padEnd(LABEL_WIDTH)}${value}`).join("\n")}\n`;
}
