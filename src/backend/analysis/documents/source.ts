// The user's documents as a source of the analysis. Whatever is in the folder is to be read: that it was put there is the user's word.
//
// - **A version is its words** (`folder.ts`), and it is kept in the database as it was when it was first seen. So one that changes or goes while an agent has it
//   does no harm, and one that comes back, in another kind of file or under another name, is known.
// - **A renamed file keeps its history:** when a known version stands under a new name and the old name is gone, everything of the document
//   goes over to the new name. While both are there, the new one is a copy, and is not read.
// - **A new version** is read from its beginning, but paragraphs that an earlier one had are marked as read: what is in them was found before.
// - **Once more** (`runs/again.ts`) its words of now are read whole: nothing of it is marked as read by what earlier readings had.

import type { DatabaseSync } from "node:sqlite";

import type { Entry } from "../../../shared/analysis.ts";
import type { AddDocumentResult, DocumentTold, SetDocumentParams } from "../../../shared/language.ts";
import { inTransaction, type AnalysisDatabase } from "../database.ts";
import { wordsIn } from "../facts.ts";
import { piecesOf, type Block } from "../pieces.ts";
import { lastReadingAfter } from "../runs/again.ts";
import { plain } from "../runs/quotes.ts";
import { progressIn, row, rows, run as execute } from "../runs/rows.ts";
import type { Candidate, PieceRow, SourceDef } from "../runs/streams.ts";
import { createSecrets } from "../secrets.ts";
import { nameOf, type About, type DocumentsFolder, type FoundDocument, type NewDocument } from "./folder.ts";

/** Which rules cut a document into paragraphs and pieces. */
const DOCUMENT_RULES = 1;
const STREAM = "language";
const TABLES = ["progress", "pieces", "rereads", "run_sources", "language_finds"] as const;

export interface Documents {
  source: SourceDef;
  /** The paragraphs of the version a piece was cut from, as entries of the user's. */
  said(piece: PieceRow): Promise<Entry[]>;
  /** What stands beside each document now. */
  abouts(): Promise<Map<string, About>>;
  list(): Promise<DocumentTold[]>;
  add(document: NewDocument): Promise<AddDocumentResult>;
  /** `null`: there is no such document. */
  set(params: SetDocumentParams): Promise<DocumentTold | null>;
}

interface Paragraph {
  line: number;
  through: number;
  text: string;
}

function paragraphsOf(text: string): Paragraph[] {
  const found: Paragraph[] = [];
  let open: Paragraph | null = null;
  for (const [i, line] of text.split("\n").entries()) {
    if (line.trim() === "") open = null;
    else if (open === null) found.push((open = { line: i + 1, through: i + 1, text: line }));
    else {
      open.text += `\n${line}`;
      open.through = i + 1;
    }
  }
  return found;
}

export function documentsSource({ folder, database, now }: { folder: DocumentsFolder; database: AnalysisDatabase; now: () => Date }): Documents {
  /** The paragraphs of a version; `read`: an earlier version of the document had it, and was given to an agent in the same reading. */
  const paragraphs = (name: string, version: string): (Paragraph & { read: boolean; writtenAt: string })[] =>
    database.use((db) => {
      const own = row(db, "SELECT text, written_at FROM documents WHERE version = ?", version);
      if (own === undefined) throw new Error(`the version of ${name} that was offered is not kept`);
      const after = lastReadingAfter(db, { kind: "document", id: name }, STREAM);
      const first = row(db, "SELECT min(id) AS id FROM pieces WHERE source_kind = 'document' AND source_id = ? AND version = ? AND number > ?", name, version, after)?.id ?? null;
      const earlier = rows(db, "SELECT DISTINCT d.text FROM documents d JOIN pieces p ON p.source_kind = 'document' AND p.version = d.version WHERE p.source_id = ? AND p.number > ? AND d.version <> ? AND (? IS NULL OR p.id < ?)", name, after, version, first as number | null, first as number | null);
      const before = new Set(earlier.flatMap((r) => paragraphsOf(String(r.text)).map(({ text }) => plain(text))));
      return paragraphsOf(String(own.text)).map((one) => ({ ...one, read: before.has(plain(one.text)), writtenAt: String(own.written_at) }));
    });

  const rename = (db: DatabaseSync, from: string, to: string): void => {
    execute(db, "UPDATE documents SET name = ? WHERE name = ?", to, from);
    for (const table of TABLES) execute(db, `UPDATE ${table} SET source_id = ? WHERE source_kind = 'document' AND source_id = ?`, to, from);
  };

  interface Now extends FoundDocument {
    /** `null`: it is not to be read; `reason` says why. */
    version: string | null;
    reason: string | null;
    seenAt: string;
    /** All of this version was read. */
    done: boolean;
  }

  /** The folder now, with the database told of what is new in it. */
  const look = async (): Promise<Now[]> => {
    const found = await folder.list();
    const there = new Set(found.map(({ name }) => name));
    const holderOf = (db: DatabaseSync, version: string): string | null => {
      const held = row(db, "SELECT name FROM documents WHERE version = ?", version);
      return held === undefined ? null : String(held.name);
    };
    const isKnown = (db: DatabaseSync, name: string): boolean => row(db, "SELECT 1 FROM documents WHERE name = ? LIMIT 1", name) !== undefined;
    const change = (db: DatabaseSync): void => {
      for (const { name, read, writtenAt } of found) {
        if (!read.ok) continue;
        const holder = holderOf(db, read.version);
        if (holder === null) execute(db, "INSERT INTO documents (version, name, text, written_at, seen_at) VALUES (?, ?, ?, ?, ?)", read.version, name, createSecrets().hide(read.text), writtenAt, now().toISOString());
        else if (holder !== name && !there.has(holder) && !isKnown(db, name)) rename(db, holder, name);
      }
    };
    return database.use((db) => {
      const isNews = found.some(({ name, read }) => {
        const holder = read.ok ? holderOf(db, read.version) : name;
        return holder === null || (holder !== name && !there.has(holder) && !isKnown(db, name));
      });
      if (isNews) inTransaction(db, () => change(db));
      return found.map((one): Now => {
        if (!one.read.ok) return { ...one, version: null, reason: one.read.reason, seenAt: "", done: false };
        const { version } = one.read;
        const held = row(db, "SELECT name, seen_at FROM documents WHERE version = ?", version);
        const holder = String(held?.name);
        const seenAt = String(held?.seen_at);
        if (holder !== one.name) return { ...one, version: null, reason: there.has(holder) ? `it says the same as ${holder}` : `its words were read before, as ${holder}`, seenAt, done: false };
        const progress = progressIn(db, { kind: "document", id: one.name }, STREAM);
        const pieces = row(db, "SELECT count(*) AS n, count(step) AS open FROM pieces WHERE source_kind = 'document' AND source_id = ? AND stream = ? AND version = ?", one.name, STREAM, version);
        // It has none while it is to be read once more.
        const done = progress !== null && progress.version !== null && ((progress.version === version && progress.state === "read") || (Number(pieces?.n) > 0 && pieces?.open === 0));
        return { ...one, version, reason: null, seenAt, done };
      });
    });
  };

  const told = ({ name, about, writtenAt, read, version, reason, done }: Now): DocumentTold => ({
    name,
    state: version === null ? "not-read" : done ? "analysed" : "waiting",
    reason,
    for: about.for,
    situation: about.situation,
    aboutProblem: about.problem,
    words: read.ok ? wordsIn(read.text) : 0,
    writtenAt,
  });
  const one = async (name: string): Promise<DocumentTold | null> => {
    const found = (await look()).find((document) => document.name === nameOf(name));
    return found === undefined ? null : told(found);
  };

  return {
    source: {
      kind: "document",
      whole: true,

      async candidates() {
        return (await look())
          .flatMap(({ name, version, seenAt, done }): Candidate[] => (version === null ? [] : [{ id: name, version, readyAt: done ? null : seenAt }]))
          .sort((a, b) => ((a.readyAt ?? "") < (b.readyAt ?? "") ? -1 : 1));
      },

      async ask(id, _stream, again) {
        const found = (await look()).find(({ name }) => name === id);
        if (found === undefined) return `there is no ${id} in the documents’ folder (${folder.path})`;
        return found.version === null ? found.reason : found.done && again !== true ? "it was read, and nothing is new in it" : null;
      },

      text(id, _stream, from, { version }) {
        const all = paragraphs(id, version);
        const lines = all.at(-1)?.through ?? 0;
        if (all.every(({ read }) => read)) return Promise.resolve({ rules: DOCUMENT_RULES, through: lines, pieces: [] });
        const blocks = all
          .filter(({ through }) => through > from)
          .map(({ line, through, text, read }): Block => ({ line, through, day: null, text: `L${line} ${read ? "[read before] " : ""}${text.replaceAll("\n", "\n ")}`, opensStretch: false, opensTurn: false }));
        return Promise.resolve({ rules: DOCUMENT_RULES, through: lines, pieces: piecesOf(blocks, from + 1, lines) });
      },
    },

    said: ({ source: { id }, version }) =>
      Promise.resolve(
        paragraphs(id, version).map(({ line, through, text, read, writtenAt }): Entry => ({ kind: "message", author: "user", line, through, at: writtenAt, text, parts: [{ as: "typed", text }], ...(read ? { read: true as const } : {}) })),
      ),

    abouts: async () => new Map((await folder.list()).map(({ name, about }) => [name, about])),
    list: async () => (await look()).map(told),

    async add(document) {
      const added = await folder.add(document);
      if (!added.ok) return added;
      const is = await one(added.name);
      if (is === null) return { ok: false, reason: "It was taken out of the folder at the same moment." };
      return { ok: true, document: is, ...(added.already ? { already: true as const } : {}) };
    },
    async set({ name, ...answers }) {
      return (await folder.answer(name, answers)) ? one(name) : null;
    },
  };
}
