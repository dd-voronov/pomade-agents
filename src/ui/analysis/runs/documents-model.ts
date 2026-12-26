// A dropped file before it is sent, and the two sides of a language find.

import { DOCUMENT_EXTENSIONS, DOCUMENT_MAX_BYTES } from "../../../shared/language.ts";

/** A name in a sentence that has one line. */
export const short = (name: string, most = 32): string => (name.length > most ? `${name.slice(0, most - 1).trimEnd()}…` : name);

/** Why a file is not taken, in plain words; `null`: it is sent. The app looks into it once more. */
export function fileProblem({ name, size }: { name: string; size: number }): string | null {
  const dot = name.lastIndexOf(".");
  const extension = dot < 1 ? "" : name.slice(dot).toLowerCase();
  if (!DOCUMENT_EXTENSIONS.includes(extension)) return `“${short(name)}” was not added: only Word, RTF, ODT, PDF, Markdown and text files are read.`;
  if (size > DOCUMENT_MAX_BYTES) return `“${short(name)}” was not added: it is larger than ${DOCUMENT_MAX_BYTES / 1024 / 1024} MB.`;
  return size === 0 ? `“${short(name)}” was not added: it is empty.` : null;
}

export interface Part {
  text: string;
  changed: boolean;
}

/** Both texts with the words that differ marked: all between the words they begin with and those they end with. Two that share neither are not marked. */
export function changedParts(yours: string, better: string): [Part[], Part[]] {
  const [a, b] = [yours, better].map((text) => text.split(/(?<=\s)(?=\S)/)) as [string[], string[]];
  const most = Math.min(a.length, b.length);
  const same = (x: string | undefined, y: string | undefined): boolean => x?.trim() === y?.trim();
  let from = 0;
  while (from < most && same(a[from], b[from])) from += 1;
  let till = 0;
  while (till < most - from && same(a.at(-1 - till), b.at(-1 - till))) till += 1;
  if (from + till === 0) return [[{ text: yours, changed: false }], [{ text: better, changed: false }]];
  const cut = (words: string[]): Part[] => {
    const middle = words.slice(from, words.length - till).join("");
    // The space after the last changed word is not part of the mark.
    const mark = middle.trimEnd();
    return [
      { text: words.slice(0, from).join(""), changed: false },
      { text: mark, changed: true },
      { text: middle.slice(mark.length) + words.slice(words.length - till).join(""), changed: false },
    ].filter(({ text }) => text !== "");
  };
  return [cut(a), cut(b)];
}
