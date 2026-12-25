// Cuts the prepared text into pieces an agent reads at one go.
//
// A compaction and `/clear` are the places to cut: past them the agent itself went on from less. What lies between two is a stretch; short
// stretches are joined. Only a stretch that is too long by itself is cut elsewhere, where it does the least harm: before
// a turn, else between two entries, else inside a text at the end of a paragraph. Such a cut is said in the piece's text and in `Piece.cut`.
//
// Tokens are estimated from the text's length; the estimate was up to 12% too low for a session. So a piece stops well under the limit.

import type { Piece } from "../../shared/analysis.ts";

const CHARS_PER_TOKEN = 2.5;
/** What a piece aims at. */
const TARGET = 70_000;
/** No piece is over this by the estimate, so none is over 100,000 when it is 12% too low. */
export const PIECE_MAX = 88_000;

export const textTokens = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);

/** An entry as text. */
export interface Block {
  line: number;
  through: number;
  /** The day it was said, which a piece names once. */
  day: string | null;
  text: string;
  /** A compaction or `/clear`: a stretch begins here. */
  opensStretch: boolean;
  /** Something that sets the agent to work: a turn begins here. */
  opensTurn: boolean;
  /** The text goes on from the block before. */
  goesOn?: true;
}

type Cut = Piece["cut"];
export type PieceText = Pick<Piece, "tokens" | "cut" | "text"> & { from: number; through: number };

const CUT_SAID: Partial<Record<Cut, string>> = {
  turn: "-- cut here, before a turn: this part of the session is too long for one piece --",
  entry: "-- cut here, inside a turn: this part of the session is too long for one piece --",
  text: "-- cut here, inside a text: it is too long for one piece --",
};
/** Room for the lines a piece has beside its entries: the days and the cut. */
const ROOM = 1000;

const tokensOf = (blocks: readonly Block[]): number => blocks.reduce((sum, block) => sum + textTokens(block.text) + 1, 0);

/** A text longer than a piece, in parts. */
function split(block: Block): Block[] {
  const max = (PIECE_MAX - ROOM) * CHARS_PER_TOKEN;
  const parts: Block[] = [];
  const part = (text: string): Block => (parts.length === 0 ? { ...block, text } : { ...block, text, opensStretch: false, opensTurn: false, goesOn: true });
  let rest = block.text;
  while (rest.length > max) {
    const least = max / 2;
    const at = [rest.lastIndexOf("\n \n", max), rest.lastIndexOf("\n", max), rest.lastIndexOf(" ", max)].find((place) => place > least) ?? max;
    parts.push(part(rest.slice(0, at)));
    rest = `L${block.line} (goes on)\n ${rest.slice(at).replace(/^\s+/, "")}`;
  }
  return [...parts, part(rest)];
}

/** A stretch that is too long, in parts. */
function cutStretch(stretch: readonly Block[]): { blocks: Block[]; cut: Cut }[] {
  const blocks = stretch.flatMap(split);
  const parts: { blocks: Block[]; cut: Cut }[] = [];
  let from = 0;
  while (tokensOf(blocks.slice(from)) > PIECE_MAX - ROOM) {
    let tokens = 0;
    let fits = from;
    /** The turn whose beginning is the nearest to the target. */
    let turn = { at: -1, off: TARGET / 2 };
    for (let at = from; at < blocks.length; at += 1) {
      const block = blocks[at] as Block;
      if (at > from && block.opensTurn && Math.abs(tokens - TARGET) < turn.off) turn = { at, off: Math.abs(tokens - TARGET) };
      tokens += textTokens(block.text) + 1;
      if (tokens > PIECE_MAX - ROOM) break;
      fits = at + 1;
    }
    const to = turn.at === -1 ? Math.max(fits, from + 1) : turn.at;
    const cut: Cut = turn.at !== -1 ? "turn" : blocks[to]?.goesOn === true ? "text" : "entry";
    parts.push({ blocks: blocks.slice(from, to), cut });
    from = to;
  }
  return [...parts, { blocks: blocks.slice(from), cut: "context" }];
}

function textOf(blocks: readonly Block[], cut: Cut): string {
  const lines: string[] = [];
  let day: string | null = null;
  for (const block of blocks) {
    if (block.day !== null && block.day !== day) lines.push(`== ${block.day} (UTC) ==`);
    day = block.day ?? day;
    lines.push(block.text);
  }
  const said = CUT_SAID[cut];
  if (said !== undefined) lines.push(said);
  return `${lines.join("\n")}\n`;
}

/** The pieces of the entries in `blocks`, which begin at line `from` and end at `through`. */
export function piecesOf(blocks: readonly Block[], from: number, through: number): PieceText[] {
  const stretches: Block[][] = [];
  for (const block of blocks) {
    if (stretches.length === 0 || block.opensStretch) stretches.push([]);
    stretches.at(-1)?.push(block);
  }
  const parts: { blocks: Block[]; cut: Cut }[] = [];
  for (const stretch of stretches) {
    const last = parts.at(-1);
    const tokens = tokensOf(stretch);
    const joined = last === undefined ? Infinity : tokensOf(last.blocks) + tokens;
    // Joined when that brings it nearer to the target, and it fits.
    if (last !== undefined && last.cut === "context" && joined <= PIECE_MAX - ROOM && joined - TARGET < TARGET - tokensOf(last.blocks)) last.blocks.push(...stretch);
    else parts.push(...(tokens > PIECE_MAX - ROOM ? cutStretch(stretch) : [{ blocks: [...stretch], cut: "context" as const }]));
  }
  let begins = from;
  return parts.map(({ blocks: own, cut: asCut }, i) => {
    const next = parts[i + 1]?.blocks[0];
    const cut = next === undefined ? "end" : asCut;
    const text = textOf(own, cut);
    const piece = { from: begins, through: next === undefined ? through : Math.max(begins, cut === "text" ? next.line : next.line - 1), cut, tokens: textTokens(text), text };
    begins = next?.line ?? through;
    return piece;
  });
}
