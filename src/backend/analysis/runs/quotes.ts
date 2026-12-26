// Where in the text of a piece a quote stands. The app looks for itself: what an agent says of a line or a day may be wrong, and a quote
// that is not in the text was made up.

export interface Place {
  /** The line in the transcript. */
  line: number;
  /** When it was said, ISO 8601 to the minute; `null`: the text has no time there. */
  at: string | null;
}

interface Said extends Place {
  text: string;
}

const ENTRY_RE = /^L(\d+)(?: (\d{2}:\d{2})(?::\d{2})?)?(?= )/;
const DAY_RE = /^== (\d{4}-\d{2}-\d{2}) \(UTC\) ==$/;

/** For comparing: case, spaces and the shapes of quotation marks and dashes make no difference. */
export const plain = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[“”„«»]/g, '"')
    .replace(/[‘’`]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

function entriesIn(text: string): Said[] {
  const entries: Said[] = [];
  let day: string | null = null;
  for (const line of text.split("\n")) {
    const [, date] = DAY_RE.exec(line) ?? [];
    const [head, number, time] = ENTRY_RE.exec(line) ?? [];
    if (date !== undefined) day = date;
    else if (number !== undefined) entries.push({ line: Number(number), at: day === null || time === undefined ? null : `${day}T${time}Z`, text: line.slice(head?.length) });
    else {
      const last = entries.at(-1);
      if (last !== undefined) last.text += `\n${line}`;
    }
  }
  return entries.map((entry) => ({ ...entry, text: plain(entry.text) }));
}

/** What stands between the `…` of a quote, plain. */
export const quoteParts = (quote: string): string[] => plain(quote.replace(/^\s*["“„«]|["”»]\s*$/g, "")).split(/\s*(?:\[?(?:…|\.{3})\]?)\s*/).filter((part) => part !== "");

/** Letters of scripts that part their words, and digits. */
const LETTER_RE = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}]/u;
/** Whether `at` is inside a word: `he go` is not in `she goes`. */
const cutsWord = (said: string, at: number): boolean => at > 0 && at < said.length && LETTER_RE.test(said.charAt(at - 1)) && LETTER_RE.test(said.charAt(at));

/** Where in the plain text `said` the parts of a quote begin to stand in their order; -1: they do not. */
export function placeIn(said: string, parts: readonly string[]): number {
  let from = 0;
  let first = -1;
  for (const part of parts) {
    let at = said.indexOf(part, from);
    while (at !== -1 && (cutsWord(said, at) || cutsWord(said, at + part.length))) at = said.indexOf(part, at + 1);
    if (at === -1) return -1;
    if (first === -1) first = at;
    from = at + part.length;
  }
  return first;
}

/** Finds quotes in `text`. What a quote leaves out it marks with `…` or `...`; its parts stand in one entry, in their order. `near`: the line the
 *  agent named, preferred when the words stand there too. */
export function quoteFinder(text: string): (quote: string, near?: number) => Place | null {
  const entries = entriesIn(text);
  return (quote, near) => {
    const parts = quoteParts(quote);
    if (parts.length === 0) return null;
    const holds = ({ text: said }: Said): boolean => placeIn(said, parts) !== -1;
    const found = entries.find((entry) => entry.line === near && holds(entry)) ?? entries.find(holds);
    return found === undefined ? null : { line: found.line, at: found.at };
  };
}
