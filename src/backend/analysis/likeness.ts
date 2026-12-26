// Tells that a text of the user's says again what an agent said before: a draft that comes back, taken as it was or changed, or a
// quote. The paste stays in the text whole; only its label says so, since the changes the user made are what is of interest.
//
// Texts are compared by the runs of words they share, which survives a cut, an added sentence and another line break.

import type { Likeness } from "../../shared/analysis.ts";

export const RUN = 5;
/** A shorter text may share its words with anything. */
const MIN_WORDS = 12;
/** The part of its runs a text must share to be told as another's. */
const LIKE = 0.5;

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export function* runsOf(text: string): Generator<string> {
  const words = wordsOf(text);
  for (let i = 0; i + RUN <= words.length; i += 1) yield words.slice(i, i + RUN).join(" ");
}

export interface SaidBefore {
  /** An agent, a sub-agent or another session said `text` at `line`. */
  add(text: string, line: number): void;
  /** Whether `text` says that again; `undefined`: no. */
  like(text: string): Likeness | undefined;
}

export function createSaidBefore(): SaidBefore {
  /** Run of words → the last line that has it. */
  const lines = new Map<string, number>();
  return {
    add(text, line) {
      for (const run of runsOf(text)) lines.set(run, line);
    },
    like(text) {
      let runs = 0;
      let shared = 0;
      const byLine = new Map<number, number>();
      for (const run of runsOf(text)) {
        runs += 1;
        const line = lines.get(run);
        if (line === undefined) continue;
        shared += 1;
        byLine.set(line, (byLine.get(line) ?? 0) + 1);
      }
      if (runs + RUN - 1 < MIN_WORDS || shared / runs < LIKE) return undefined;
      const [most] = [...byLine].sort(([lineA, a], [lineB, b]) => b - a || lineB - lineA);
      return most === undefined ? undefined : { line: most[0], how: shared === runs ? "same" : "changed" };
    },
  };
}
