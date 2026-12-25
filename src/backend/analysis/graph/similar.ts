// What of the graph is like a find: by its words and by the entities it shares. The words are searched with SQLite's FTS5, in an
// index of the signals' texts kept in the app's machine-local state. It is made from the graph and says which graph it was made
// from; one that is of another, damaged or gone is made again.
//
// - **The order** is BM25 over the words' stems, raised for each shared entity, the more the fewer signals have it.
// - **Likeness**, from 0 to 1, is a signal's BM25 beside what the find's own text would get, so that it means the same in a
//   small graph and in a large one, for a short find and for a long one. For that the finds are put into the index and taken out again.
// - **`STRONG`** is where a find must be answered: measured on a graph of some 3,800 signals, it marks 13 % of the finds that were
//   new and 60 % of the repeats. It is a reason to look, no judgement.

import { createHash } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { ENTITY_RELS, linksFrom, type Graph, type SignalNode } from "./shape.ts";

export const SIMILAR_MAX = 12;
/** Finds of the same hand-in told beside them. */
const AMONG_MAX = 3;
export const STRONG = 0.35;
/** Below it a disputed signal shares an entity or a common word, and is not worth a warning. */
const WARN = 0.1;
const ENTITY_WEIGHT = 0.15;
/** Words of a find that are searched for. */
const WORDS_MAX = 100;
/** Changes with what the index holds or how. */
const INDEX_VERSION = 1;
/** The finds' rows stand after every signal's. */
const FINDS_FROM = 1_000_000_000;

export interface Query {
  text: string;
  entities: readonly string[];
}

export interface Similar {
  id: string;
  likeness: number;
  /** The entities both name. */
  shared: string[];
}

export interface Likeness {
  /** The signal with the very same text; `null`: none. A disputed one is only in `disputed`. */
  exact: string | null;
  /** The most alike first; the exact one, when there is one, before all. None of them is disputed. */
  similar: Similar[];
  /** The disputed signals that would else be among `similar`: what the user found wrong must not come in anew unnoticed. */
  disputed: Similar[];
  /** The other queries much like this one, by their place in the list; the most alike first. */
  among: { at: number; likeness: number; exact: boolean }[];
}

export interface SimilarIndex {
  search(graph: Graph, queries: readonly Query[]): Likeness[];
  close(): void;
}

/** A text as two are compared for being the same: case, spaces, quotes and the marks that end a phrase make no difference. */
export const sameText = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[`'"“”„‘’«»*]/g, "")
    .replace(/[.,;:!?…]+(?=\s|$)/g, "")
    .replace(/\s+/g, " ")
    .trim();

interface Facts {
  signals: SignalNode[];
  /** The first signal with a text, one that is not disputed before one that is. */
  byText: Map<string, string>;
  disputed: Set<string>;
  entitiesOf: Map<string, Set<string>>;
  weightOf: (entity: string) => number;
  hash: string;
}

const known = new WeakMap<Graph, Facts>();

function factsOf(graph: Graph): Facts {
  const held = known.get(graph);
  if (held !== undefined) return held;
  const signals = [...graph.nodes.values()].filter((node) => node.class === "signal");
  const hash = createHash("sha1").update(String(INDEX_VERSION));
  const byText = new Map<string, string>();
  const entitiesOf = new Map<string, Set<string>>();
  const counts = new Map<string, number>();
  const disputed = new Set(signals.flatMap(({ id, status }) => (status === "disputed" ? [id] : [])));
  for (const { id, value } of signals) {
    hash.update(`\0${id}\0${value}`);
    const text = sameText(value);
    const other = byText.get(text);
    if (other === undefined || (disputed.has(other) && !disputed.has(id))) byText.set(text, id);
    const entities = new Set(linksFrom(graph, id).flatMap(({ rel, to }) => (ENTITY_RELS.includes(rel) ? [to] : [])));
    entitiesOf.set(id, entities);
    for (const entity of entities) counts.set(entity, (counts.get(entity) ?? 0) + 1);
  }
  const facts: Facts = { signals, byText, disputed, entitiesOf, weightOf: (entity) => Math.log(1 + signals.length / (1 + (counts.get(entity) ?? 0))), hash: hash.digest("hex") };
  known.set(graph, facts);
  return facts;
}

const wordsOf = (text: string): string[] => [...new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => word.length > 1))].slice(0, WORDS_MAX);

export function openSimilarIndex(path: string): SimilarIndex {
  let db: DatabaseSync | null = null;
  let holds = "";

  const close = (): void => {
    db?.close();
    db = null;
    holds = "";
  };

  /** The index of this very graph. */
  const indexOf = ({ signals, hash }: Facts): DatabaseSync => {
    if (db !== null && holds === hash) return db;
    if (db === null) {
      mkdirSync(dirname(path), { recursive: true });
      db = new DatabaseSync(path);
      // It can be made again at any time: nothing waits for the disk.
      db.exec("PRAGMA synchronous = OFF; CREATE TABLE IF NOT EXISTS made_from (hash TEXT)");
    }
    if (db.prepare("SELECT hash FROM made_from").get()?.hash !== hash) {
      db.exec("BEGIN; DROP TABLE IF EXISTS words; DELETE FROM made_from; CREATE VIRTUAL TABLE words USING fts5(text, tokenize = 'porter unicode61')");
      const insert = db.prepare("INSERT INTO words (rowid, text) VALUES (?, ?)");
      for (const [at, { value }] of signals.entries()) insert.run(at + 1, value);
      db.prepare("INSERT INTO made_from (hash) VALUES (?)").run(hash);
      db.exec("COMMIT");
    }
    holds = hash;
    return db;
  };

  const search = (graph: Graph, queries: readonly Query[]): Likeness[] => {
    const facts = factsOf(graph);
    const index = indexOf(facts);
    const texts = queries.map(({ text }) => sameText(text));
    index.exec("BEGIN");
    try {
      const insert = index.prepare("INSERT INTO words (rowid, text) VALUES (?, ?)");
      for (const [at, { text }] of queries.entries()) insert.run(FINDS_FROM + at, text);
      const match = index.prepare("SELECT rowid AS row, -bm25(words) AS score FROM words WHERE words MATCH ?");
      return queries.map(({ text, entities }, at): Likeness => {
        const words = wordsOf(text);
        const rows = words.length === 0 ? [] : (match.all(words.map((word) => `"${word}"`).join(" OR ")) as { row: number; score: number }[]);
        const own = rows.find(({ row }) => row === FINDS_FROM + at)?.score ?? 0;
        const likeness = (score: number): number => (own > 0 ? Math.min(1, score / own) : 0);
        const same = facts.byText.get(texts[at] ?? "") ?? null;
        const similar: (Similar & { order: number })[] = [];
        const among: Likeness["among"] = [];
        for (const { row, score } of rows) {
          if (row >= FINDS_FROM) {
            const other = row - FINDS_FROM;
            if (other !== at) among.push({ at: other, likeness: likeness(score), exact: texts[other] === texts[at] });
            continue;
          }
          const id = facts.signals[row - 1]?.id ?? "";
          const its = facts.entitiesOf.get(id);
          const shared = entities.filter((entity) => its?.has(entity));
          similar.push({ id, likeness: likeness(score), shared, order: score * (1 + ENTITY_WEIGHT * shared.reduce((sum, entity) => sum + facts.weightOf(entity), 0)) });
        }
        // A text without a word to search for is found by being the same.
        if (same !== null && !similar.some(({ id }) => id === same)) similar.push({ id: same, likeness: 1, shared: [], order: 0 });
        similar.sort((a, b) => Number(b.id === same) - Number(a.id === same) || b.order - a.order || (a.id < b.id ? -1 : 1));
        among.sort((a, b) => Number(b.exact) - Number(a.exact) || b.likeness - a.likeness || a.at - b.at);
        const told = ({ id, likeness: like, shared }: Similar): Similar => ({ id, likeness: like, shared });
        const isDisputed = ({ id }: Similar): boolean => facts.disputed.has(id);
        return {
          exact: same !== null && facts.disputed.has(same) ? null : same,
          similar: similar.filter((one) => !isDisputed(one)).slice(0, SIMILAR_MAX).map(told),
          disputed: similar.slice(0, SIMILAR_MAX).filter((one) => isDisputed(one) && one.likeness >= WARN).map(told),
          among: among.filter(({ likeness: like, exact: twin }) => twin || like >= STRONG).slice(0, AMONG_MAX),
        };
      });
    } finally {
      index.exec("ROLLBACK");
    }
  };

  return {
    search(graph, queries) {
      if (queries.length === 0) return [];
      try {
        return search(graph, queries);
      } catch {
        // Damaged, of another version of SQLite, or not to be written: made again, once.
        try {
          close();
        } catch {
          db = null;
        }
        for (const file of [path, `${path}-journal`, `${path}-wal`, `${path}-shm`]) rmSync(file, { force: true });
        return search(graph, queries);
      }
    },
    close,
  };
}
