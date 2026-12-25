// The prepared text of a session: its entries in the order they came, in a form an agent reads. What was said is there whole; what was done
// is one line (`tools.ts`). Each entry names its line in the transcript, its time and its author.
//
// The same transcript gives the same text. When a session went on, the text of the part analysed before (`from`) comes out as it did then,
// in pieces of its own marked as read, and what is new follows. One thing may differ: a secret that is only recognised in the new part is hidden in the old one too.

import type { Entry, MessagePart, Piece, Stream } from "../../shared/analysis.ts";
import { partsText } from "./message-parts.ts";
import { piecesOf, type Block } from "./pieces.ts";
import type { ReadEvent, Reading, ToolCall } from "./reading.ts";
import { cut, toolsLine } from "./tools.ts";

/** How much of a failure is told: its first words say what failed. */
const FAILURE_SHOWN = 200;
const NOTICE_SHOWN = 300;
const NAME_SHOWN = 160;

const isCall = (event: ReadEvent): event is ToolCall => event.kind === "call";

/** The entries of a session up to its line `through`; `from`: what comes up to there was read before, and no line of tools goes across it. */
export function entriesOf({ events, secrets, copiedThrough }: Reading, from: number, through: number): Entry[] {
  const { hide } = secrets;
  const read = Math.max(from, copiedThrough);
  const entries: Entry[] = [];
  let calls: ToolCall[] = [];
  const flush = (): void => {
    const [first] = calls;
    const last = calls.at(-1);
    if (first === undefined || last === undefined) return;
    // A result in the part after `read` was not known when this one was prepared.
    const until = last.line <= read ? read : through;
    const ends = calls.flatMap(({ result, background }) => (result === null || background || result.line > until || result.at === null ? [] : [Date.parse(result.at)]));
    const tookMs = first.at === null || ends.length === 0 ? null : Math.max(...ends) - Date.parse(first.at);
    entries.push({
      kind: "tools",
      author: "agent",
      line: first.line,
      through: last.line,
      at: first.at,
      text: toolsLine(calls.map((call) => call.use), hide),
      ...(tookMs === null || tookMs < 0 ? {} : { tookMs }),
      ...(last.line <= read ? { read: true as const } : {}),
    });
    calls = [];
  };
  for (const event of events) {
    if (event.line > through) break;
    if (isCall(event)) {
      if (event.silent) continue;
      if (calls.length > 0 && (calls[0] as ToolCall).line <= read && event.line > read) flush();
      calls.push(event);
      continue;
    }
    flush();
    const { name, parts, ...said } = event;
    const text = event.kind === "failure" ? cut(hide(event.text), FAILURE_SHOWN) : event.kind === "system" ? cut(hide(event.text), NOTICE_SHOWN) : event.kind === "refusal" ? cut(hide(event.text), NAME_SHOWN) : hide(event.text);
    const hiddenParts = parts?.map((part) => ({ ...part, text: hide(part.text) }));
    entries.push({
      ...said,
      text: event.kind === "message" && hiddenParts !== undefined ? partsText(hiddenParts) : text,
      ...(name === undefined ? {} : { name: cut(hide(name), NAME_SHOWN) }),
      ...(hiddenParts === undefined ? {} : { parts: hiddenParts }),
      ...(event.line <= read ? { read: true as const } : {}),
    });
  }
  flush();
  return entries;
}

/** Whether a stream reads an entry. */
function isFor(stream: Stream, { kind }: Entry): boolean {
  if (stream !== "language") return true;
  return kind === "message" || kind === "reply" || kind === "remark" || kind === "refusal";
}

const VIA: Record<NonNullable<Entry["via"]>, string> = {
  prompt: "",
  "mid-turn": " (while the agent worked)",
  dialog: " (answers the dialog)",
  comment: " (comments on an artifact)",
  command: " (runs a command)",
  shell: " (runs in the shell)",
  suggestion: " (takes a suggested message)",
};

/** Further lines stand one space in, so that nothing in a text can pass for an entry of its own. */
const indented = (text: string): string => text.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/\n/g, "\n ");

function partText({ as, text, like }: MessagePart): string {
  const labels = [...(as === "typed" ? [] : [as]), ...(like === undefined ? [] : [like.how === "same" ? `as said at L${like.line}` : `like L${like.line}, changed`])];
  return labels.length === 0 ? text : `[${labels.join("; ")}] ${text}`;
}

/** Only one way to say each length: `45 s`, `12 min`, `3 h 5 min`. */
function lasting(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h${minutes % 60 === 0 ? "" : ` ${minutes % 60} min`}`;
}

/** Whose it is and what it says. */
function saying(entry: Entry, stream: Stream): string {
  const { kind, author, name = "?", text, parts = [], via = "prompt", unsure } = entry;
  const typed = parts.map(partText).join("\n");
  switch (kind) {
    case "message": {
      const doubt = unsure === undefined ? "" : ` (not certain: ${unsure})`;
      if (author === "user") return `USER${VIA[via]}${doubt}: ${typed}`;
      // The user's language is not in it.
      if (stream === "language") return `APP ${name}${doubt}: (a text of an app, ${text.length} characters)`;
      return `APP ${name}${VIA[via]}${doubt}: ${typed}`;
    }
    case "reply":
      return `AGENT${entry.name === "dialog" ? " (asks in a dialog)" : entry.name === "plan" ? " (its plan)" : ""}: ${text}`;
    case "remark":
      return `AGENT (while working): ${text}`;
    case "tools":
      return `AGENT did: ${text}`;
    case "refusal":
      return `USER refused: ${text}${typed === "" ? "" : `\nand said: ${typed}`}`;
    case "interruption":
      return "USER stopped the agent";
    case "failure":
      return `FAILED${entry.name === undefined ? "" : ` ${name}`}: ${text}`;
    case "report":
      return `SUB-AGENT "${name}" reports: ${text}`;
    case "session":
      return `${author === "sub-agent" ? "SUB-AGENT" : "SESSION"} "${name}": ${text}`;
    case "system":
      return `SYSTEM: ${text}`;
    case "compaction":
      if (entry.name === "earlier") return `CONTEXT of an earlier conversation, in the agent's words: ${text}`;
      return `CONTEXT COMPACTED${text === "" ? "" : `; errors and fixes so far, in the agent's words:\n${text}`}`;
    case "clear":
      return "CONTEXT CLEARED by the user";
  }
}

/** What sets the agent to work when it had ended its turn. */
const opensTurn = ({ kind, via }: Entry): boolean => kind === "message" && via !== "mid-turn" && via !== "dialog" && via !== "comment";

function blockOf(entry: Entry, stream: Stream, before: string | null): Block {
  const { at, line, through } = entry;
  const time = at === null ? "" : ` ${new Date(at).toISOString().slice(11, stream === "work" ? 19 : 16)}`;
  const details: string[] = [];
  if (stream === "work") {
    const waited = at === null || before === null ? 0 : Date.parse(at) - Date.parse(before);
    if (entry.kind === "message" && waited >= 1000) details.push(`after ${lasting(waited)}`);
    if (entry.tookMs !== undefined && entry.tookMs >= 1000) details.push(`took ${lasting(entry.tookMs)}`);
  }
  return {
    line,
    through,
    day: at === null ? null : new Date(at).toISOString().slice(0, 10),
    text: `L${line}${time}${details.length === 0 ? "" : ` [${details.join(", ")}]`} ${indented(saying(entry, stream))}`,
    opensStretch: entry.kind === "compaction" || entry.kind === "clear",
    opensTurn: opensTurn(entry),
  };
}

/** The pieces `stream` reads of a session of `lines` lines; `from` as in `PreparedTextParams`. */
export function prepare(reading: Reading, lines: number, stream: Stream, from = 0): Piece[] {
  const read = Math.max(from, reading.copiedThrough);
  const old: Block[] = [];
  const fresh: Block[] = [];
  let before: string | null = null;
  /** A context that ended where the stream reads nothing. */
  let opens = false;
  for (const entry of entriesOf(reading, from, lines)) {
    const block = blockOf(entry, stream, before);
    before = entry.at ?? before;
    opens ||= block.opensStretch;
    if (!isFor(stream, entry)) continue;
    (entry.read === true ? old : fresh).push({ ...block, opensStretch: opens });
    opens = false;
  }
  const pieces = [
    ...piecesOf(old, 1, read).map((piece) => ({ ...piece, read: true })),
    ...piecesOf(fresh, read + 1, lines).map((piece) => ({ ...piece, read: false })),
  ];
  return pieces.map((piece, i) => ({ number: i + 1, ...piece }));
}
