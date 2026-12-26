// What a find in the user's language says: its type, what it is about, and their words beside the better ones, with those marked that are not in both.

import type { LanguageFind } from "../../../shared/analysis-runs.ts";
import type { LanguageType } from "../../../shared/language.ts";
import { capital, typeText } from "./format.ts";

export const languageTypeText = (type: LanguageType): string => (type === "style" ? "Your style" : typeText(type));

const DRAFT_TEXT = { better: "and you made it better", worse: "and the agent’s was better", neither: "and you made it your own" } as const;
/** What it is a case of, when it is said so, and the agent's words the user changed. */
export function aboutFind({ habit, situation, draft }: Pick<LanguageFind, "habit" | "situation" | "draft">): string[] {
  const about = [habit, situation].flatMap((part) => (part === null || part === "" ? [] : [capital(part)]));
  return [...(about.length === 0 ? [] : [about.join(" · ")]), ...(draft === null ? [] : [`The agent wrote “${draft.text}”, ${DRAFT_TEXT[draft.change]}`])];
}

export type Word = { text: string; changed: boolean };
/** Beyond this the words are not compared: the table would grow with the square. */
const WORDS_MAX = 400;
/** With less in common than this it is another sentence, and marks would only be noise. */
const ALIKE = 0.4;

function wordsMarked(words: readonly string[], same: ReadonlySet<number>): Word[] {
  const out: Word[] = [];
  words.forEach((word, i) => {
    const changed = !same.has(i);
    const last = out.at(-1);
    if (last?.changed === changed) last.text += ` ${word}`;
    // The space between a marked and a plain word is not marked.
    else if (last === undefined) out.push({ text: word, changed });
    else if (changed) {
      last.text += " ";
      out.push({ text: word, changed });
    } else out.push({ text: ` ${word}`, changed });
  });
  return out;
}

export function compared(yours: string, better: string): { yours: Word[]; better: Word[] } {
  const plain = { yours: [{ text: yours, changed: false }], better: [{ text: better, changed: false }] };
  const [a, b] = [yours, better].map((text) => text.split(/\s+/).filter((word) => word !== "")) as [string[], string[]];
  if (a.length === 0 || b.length === 0 || a.length > WORDS_MAX || b.length > WORDS_MAX) return plain;
  const wide = b.length + 1;
  const common = new Uint16Array((a.length + 1) * wide);
  const at = (i: number, j: number): number => common[i * wide + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) common[i * wide + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  if (at(0, 0) < ALIKE * Math.min(a.length, b.length)) return plain;
  const [inA, inB] = [new Set<number>(), new Set<number>()];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      inA.add(i++);
      inB.add(j++);
    } else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  // A single word that stayed amid a change reads as part of it: "big" in "say big thanks" and "a big thank you".
  const amid = (i: number, same: ReadonlySet<number>, words: readonly string[]): boolean => i > 0 && i < words.length - 1 && !same.has(i - 1) && !same.has(i + 1);
  const pairs = [...inB].map((j, n) => [[...inA][n] ?? 0, j] as const).filter(([i, j]) => !(amid(i, inA, a) && amid(j, inB, b)));
  return { yours: wordsMarked(a, new Set(pairs.map(([i]) => i))), better: wordsMarked(b, new Set(pairs.map(([, j]) => j))) };
}
