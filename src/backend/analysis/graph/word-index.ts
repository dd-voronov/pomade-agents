// The words of the graph's signals, for the user's search: SQLite's FTS5, in memory, brought from one graph to the next by what differs.
//
// - **Two tables.** One holds the words' stems, so that "reads" finds "reading"; one the words as they are, for the beginning of a word that is
//   being typed, which is no stem yet.
// - **The user's text is never a query.** Its words are taken out and each goes in as a quoted string, so no sign means anything.
// - **One use at a time**, each with the index of its own graph: it is filled in steps between which the backend goes on.

import { DatabaseSync } from "node:sqlite";
import { setImmediate as breathe } from "node:timers/promises";

export interface Worded {
  id: string;
  text: string;
  quote: string;
  /** The reason and what was refused. */
  why: string;
  /** The names of what it is linked to. */
  names: string;
}

type Range = [number, number];

export interface WordSearch {
  /** The signals with every word, and how well each matches; `null`: there is no word in the text. */
  find(text: string): Map<string, number> | null;
  /** How much of the words of one signal's text and reason the others share, 0 to 1; those that share none are left out. */
  alike(id: string): Map<string, number>;
  /** Where the words are in each of these. */
  matches(text: string, ids: string[]): Map<string, { text: Range[]; quote: Range[] }>;
}

export interface WordIndex {
  /** Search `signals`; `of` stands for them: the same one is not looked through again. */
  use<T>(of: object, signals: () => Iterable<Worded>, search: (words: WordSearch) => T): Promise<T>;
  close(): void;
}

const ROWS_A_STEP = 500;
/** Of a match in the text, the quote, the reason and the names. */
const WEIGHTS = "1.0, 0.5, 0.5, 0.3";
const ALIKE_WEIGHTS = "1.0, 0.0, 0.5, 0.0";
/** A word begun counts less than a whole one. */
const BEGUN = 0.5;
/** Words of a signal its likes are searched by. */
const ALIKE_WORDS = 100;
const [OPEN, CLOSE] = ["\u{E000}", "\u{E001}"];

/** The words of a text in lower case, each once, as the index takes them. */
export const wordsOf = (text: string): string[] => [...new Set(text.toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? [])];
const quoted = (word: string): string => `"${word}"`;

/** Where the marks stand in a text that came back with them. */
function rangesIn(marked: string, text: string): Range[] {
  const ranges: Range[] = [];
  let [at, from] = [0, 0];
  for (const char of marked) {
    if (char === OPEN && !text.startsWith(OPEN, at)) from = at;
    else if (char === CLOSE && !text.startsWith(CLOSE, at)) ranges.push([from, at]);
    else at += char.length;
  }
  return ranges;
}

function joined(ranges: Range[]): Range[] {
  const all: Range[] = [];
  for (const [from, to] of ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    const last = all.at(-1);
    if (last !== undefined && from <= last[1]) last[1] = Math.max(last[1], to);
    else all.push([from, to]);
  }
  return all;
}

export function openWordIndex(): WordIndex {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE VIRTUAL TABLE stems USING fts5(text, quote, why, names, tokenize = 'porter unicode61');
           CREATE VIRTUAL TABLE plain USING fts5(text, quote, why, names, tokenize = 'unicode61', prefix = '1 2 3')`);
  const inserts = ["stems", "plain"].map((table) => db.prepare(`INSERT INTO ${table} (rowid, text, quote, why, names) VALUES (?, ?, ?, ?, ?)`));
  const deletes = ["stems", "plain"].map((table) => db.prepare(`DELETE FROM ${table} WHERE rowid = ?`));
  const matching = (table: string): string => `SELECT rowid AS row, -bm25(${table}, ${WEIGHTS}) AS score FROM ${table} WHERE ${table} MATCH ?`;
  const [byStem, byBeginning] = [db.prepare(matching("stems")), db.prepare(matching("plain"))];
  const byText = db.prepare(`SELECT rowid AS row, -bm25(stems, ${ALIKE_WEIGHTS}) AS score FROM stems WHERE stems MATCH '{text why} : (' || ? || ')'`);
  // The `+` keeps the rows out of FTS5's hands: it goes through a word's rows once, not once for each row asked for (and SQLite 3.51 takes
  // `rowid = ?` beside MATCH as `rowid <= ?`).
  const [markStems, markPlain] = ["stems", "plain"].map((table) => db.prepare(`SELECT rowid AS row, highlight(${table}, 0, ?, ?) AS text, highlight(${table}, 1, ?, ?) AS quote FROM ${table} WHERE ${table} MATCH ? AND +rowid IN (SELECT value FROM json_each(?))`));

  const rowOf = new Map<string, Worded & { row: number }>();
  const idOf = new Map<number, string>();
  let lastRow = 0;
  let holds: object | null = null;
  let closed = false;
  let turn: Promise<unknown> = Promise.resolve();

  const bring = async (signals: Iterable<Worded>): Promise<void> => {
    holds = null;
    const gone = new Set(rowOf.keys());
    const added: Worded[] = [];
    for (const signal of signals) {
      const held = rowOf.get(signal.id);
      if (held !== undefined && held.text === signal.text && held.quote === signal.quote && held.why === signal.why && held.names === signal.names) gone.delete(signal.id);
      else added.push(signal);
    }
    const work = [...[...gone].map((id) => (): void => {
      const row = rowOf.get(id)?.row ?? 0;
      for (const statement of deletes) statement.run(row);
      rowOf.delete(id);
      idOf.delete(row);
    }), ...added.map((signal) => (): void => {
      lastRow += 1;
      for (const statement of inserts) statement.run(lastRow, signal.text, signal.quote, signal.why, signal.names);
      rowOf.set(signal.id, { ...signal, row: lastRow });
      idOf.set(lastRow, signal.id);
    })];
    for (let at = 0; at < work.length; at += ROWS_A_STEP) {
      if (at > 0) await breathe();
      if (closed) throw new Error("The app is stopping.");
      db.exec("BEGIN");
      try {
        for (const step of work.slice(at, at + ROWS_A_STEP)) step();
      } finally {
        db.exec("COMMIT");
      }
    }
  };

  const search: WordSearch = {
    find(text) {
      const words = wordsOf(text);
      const last = words.at(-1);
      if (last === undefined) return null;
      const scores = new Map<number, number>();
      const take = (row: number, score: number): void => void scores.set(row, Math.max(scores.get(row) ?? 0, score));
      const whole = words.slice(0, -1).map(quoted).join(" AND ");
      const before = whole === "" ? null : new Map((byStem.all(whole) as { row: number; score: number }[]).map(({ row, score }) => [row, score]));
      for (const { row, score } of byBeginning.all(`${quoted(last)}*`) as { row: number; score: number }[]) {
        const rest = before === null ? 0 : before.get(row);
        if (rest !== undefined) take(row, rest + score * BEGUN);
      }
      for (const { row, score } of byStem.all(words.map(quoted).join(" AND ")) as { row: number; score: number }[]) take(row, score);
      return new Map([...scores].flatMap(([row, score]) => {
        const id = idOf.get(row);
        return id === undefined ? [] : [[id, score]];
      }));
    },
    alike(id) {
      const held = rowOf.get(id);
      const words = held === undefined ? [] : wordsOf(`${held.text}\n${held.why}`).slice(0, ALIKE_WORDS);
      if (held === undefined || words.length === 0) return new Map();
      const found = byText.all(words.map(quoted).join(" OR ")) as { row: number; score: number }[];
      const own = found.find(({ row }) => row === held.row)?.score ?? 0;
      return new Map(found.flatMap(({ row, score }) => {
        const other = idOf.get(row);
        return other === undefined || other === id || own <= 0 ? [] : [[other, Math.min(1, score / own)]];
      }));
    },
    matches(text, ids) {
      const words = wordsOf(text);
      const last = words.at(-1);
      const held = ids.flatMap((id) => rowOf.get(id) ?? []);
      if (last === undefined) return new Map();
      const rows = JSON.stringify(held.map(({ row }) => row));
      const marked = [markStems?.all(OPEN, CLOSE, OPEN, CLOSE, words.map(quoted).join(" OR "), rows), markPlain?.all(OPEN, CLOSE, OPEN, CLOSE, `${quoted(last)}*`, rows)]
        .map((found = []) => new Map((found as { row: number; text: string; quote: string }[]).map((one) => [one.row, one])));
      return new Map(held.map((one) => {
        const of = (column: "text" | "quote"): Range[] => joined(marked.flatMap((found) => rangesIn(found.get(one.row)?.[column] ?? "", one[column])));
        return [one.id, { text: of("text"), quote: of("quote") }];
      }));
    },
  };

  return {
    use(of, signals, work) {
      const done = turn.then(async () => {
        if (closed) throw new Error("The app is stopping.");
        if (holds !== of) await bring(signals());
        holds = of;
        return work(search);
      });
      turn = done.catch(() => undefined);
      return done;
    },
    close() {
      closed = true;
      db.close();
    },
  };
}
