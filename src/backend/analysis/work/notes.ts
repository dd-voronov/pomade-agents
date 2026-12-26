// The notes in the database: weak signs an agent of the stream `work` saw and did not suggest. Each time one is seen is a row of its own, with its
// proof, so what one run took for chance another can see come back. A note a suggestion was made of is closed, and points to it.

import type { DatabaseSync } from "node:sqlite";

import type { AddedProof } from "../../../shared/analysis-runs.ts";
import { NOTE_STATES, type Note, type Notes, type NotesParams, type Proof, type Strength } from "../../../shared/suggestions.ts";
import type { AnalysisDatabase } from "../database.ts";
import { parsed, row, rows, run as execute, text } from "../runs/rows.ts";
import { groupBy } from "./group-by.ts";

const LIST_MAX = 200;
/** One nobody saw again for so long was chance, or is over. */
export const STALE_DAYS = 90;
const DAY_MS = 24 * 60 * 60_000;

/** One as an agent hands it in, checked. */
export interface Noted {
  text: string;
  project: string | null;
  about: number | null;
  proof: Proof[];
}

export interface Seen {
  proof: Proof[];
  work: number;
  now: Date;
}

export function keepNote(db: DatabaseSync, { text: sign, project, about, proof }: Noted, { work, now }: Omit<Seen, "proof">): void {
  const { id } = execute(db, "INSERT INTO notes (text, project, about, work, made_at) VALUES (?, ?, ?, ?, ?)", sign, project, about, work, now.toISOString());
  seenAgain(db, { note: id }, { proof, work, now });
}

/** More proof of a note, or of a suggestion, whose `strength` it may raise. */
export function seenAgain(db: DatabaseSync, of: { note: number } | { suggestion: number; strength: Strength | null }, { proof, work, now }: Seen): void {
  const at = now.toISOString();
  if ("note" in of) return void execute(db, "INSERT INTO sightings (note, proof, work, seen_at) VALUES (?, ?, ?, ?)", of.note, JSON.stringify(proof), work, at);
  const before = of.strength === null ? null : text(row(db, "SELECT strength FROM suggestions WHERE id = ?", of.suggestion)?.strength);
  execute(db, "INSERT INTO sightings (suggestion, proof, strength_before, work, seen_at) VALUES (?, ?, ?, ?, ?)", of.suggestion, JSON.stringify(proof), before, work, at);
  if (of.strength !== null) execute(db, "UPDATE suggestions SET strength = ? WHERE id = ?", of.strength, of.suggestion);
}

/** A suggestion was made of a note. */
export const closeNote = (db: DatabaseSync, note: number, suggestion: number): void => void execute(db, "UPDATE notes SET suggestion = ? WHERE id = ?", suggestion, note);

/** Every note, those seen in the most sessions first, then the last seen. */
export function allNotes(db: DatabaseSync, now: Date): Note[] {
  const stale = new Date(now.getTime() - STALE_DAYS * DAY_MS).toISOString();
  const seen = groupBy(rows(db, "SELECT * FROM sightings WHERE note IS NOT NULL ORDER BY id"), (r) => Number(r.note));
  return rows(db, "SELECT * FROM notes ORDER BY id")
    .map((r): Note => {
      const its = seen.get(Number(r.id)) ?? [];
      const proof = its.flatMap((one) => parsed<Proof[]>(one.proof) ?? []);
      const seenAt = String(its.at(-1)?.seen_at ?? r.made_at);
      return {
        id: Number(r.id),
        text: String(r.text),
        project: text(r.project),
        state: r.suggestion !== null ? "suggested" : seenAt < stale ? "stale" : "open",
        about: r.about === null ? null : Number(r.about),
        suggestion: r.suggestion === null ? null : Number(r.suggestion),
        madeAt: String(r.made_at),
        seenAt,
        times: its.length,
        sessions: [...new Set(proof.map(({ session }) => session))],
        proof,
      };
    })
    .sort((a, b) => b.sessions.length - a.sessions.length || b.times - a.times || (a.seenAt < b.seenAt ? 1 : a.seenAt > b.seenAt ? -1 : b.id - a.id));
}

export function notesTold(database: AnalysisDatabase, { states = NOTE_STATES, project, limit = LIST_MAX }: NotesParams, now: Date): Notes {
  return { notes: database.use((db) => allNotes(db, now)).filter((one) => states.includes(one.state) && (project === undefined || one.project === project)).slice(0, limit) };
}

/** How many notes that are not a suggestion yet have a proof from each session. */
export function notesBySession(db: DatabaseSync): Map<string, number> {
  const found = rows(db, "SELECT json_extract(p.value, '$.session') AS session, count(DISTINCT s.note) AS n FROM sightings s JOIN notes n ON n.id = s.note, json_each(s.proof) p WHERE n.suggestion IS NULL GROUP BY 1");
  return new Map(found.map(({ session, n }) => [String(session), Number(n)]));
}

/** What a run left beside its suggestions. */
export function notedBy(db: DatabaseSync, run: number): { notes: number; added: AddedProof } {
  const count = (sql: string): number => Number(row(db, sql, run)?.n);
  return {
    notes: count("SELECT count(*) AS n FROM notes n JOIN work w ON w.id = n.work WHERE w.run = ?"),
    added: {
      suggestions: count("SELECT count(DISTINCT s.suggestion) AS n FROM sightings s JOIN work w ON w.id = s.work WHERE w.run = ?"),
      notes: count("SELECT count(DISTINCT s.note) AS n FROM sightings s JOIN work w ON w.id = s.work JOIN notes n ON n.id = s.note WHERE w.run = ? AND n.work <> s.work"),
    },
  };
}
