// Once more: what was read is read again from its beginning, when the user asks for it.
//
// Nothing of the readings before is touched. Pieces are numbered on over all readings, so a row that says after which number a reading begins
// tells them apart, and the graph takes the finds of each for finds of their own: what it holds already is a repeat, in another graph it is new.

import type { DatabaseSync } from "node:sqlite";

import type { Stream } from "../../../shared/analysis.ts";
import type { AskParams, Asked, SourceRef } from "../../../shared/analysis-runs.ts";
import type { ReadingTold } from "../../../shared/analysis-starting.ts";
import { inTransaction, type AnalysisDatabase } from "../database.ts";
import { NO_FAILURE, progressIn, row, rows, run, setProgress, text } from "./rows.ts";
import type { StreamDef } from "./streams.ts";

/** Of the pieces `p`: those of the last reading that has any. */
export const IN_LAST_READING = `p.number > coalesce((
  SELECT max(r.after_piece) FROM rereads r WHERE r.source_kind = p.source_kind AND r.source_id = p.source_id AND r.stream = p.stream
    AND r.after_piece < (SELECT max(q.number) FROM pieces q WHERE q.source_kind = p.source_kind AND q.source_id = p.source_id AND q.stream = p.stream)), 0)`;

/** Which reading the piece `p` belongs to: `ReadingTold.number`. */
export const READING = `(1 + (SELECT count(*) FROM rereads r WHERE r.source_kind = p.source_kind AND r.source_id = p.source_id AND r.stream = p.stream AND r.after_piece < p.number))`;

/** The reading whose finds hold now: the last one of which a piece is done, else the last one that has a piece. While a source is read once more, what
 *  was found before stands until there is something new. `null`: nothing was cut into pieces yet. */
export function readingShown(db: DatabaseSync, { kind, id }: SourceRef, stream: Stream): number | null {
  const found = row(db, `SELECT ${READING} AS reading FROM pieces p WHERE p.source_kind = ? AND p.source_id = ? AND p.stream = ? ORDER BY p.step IS NULL DESC, p.number DESC LIMIT 1`, kind, id, stream);
  return found === undefined ? null : Number(found.reading);
}

/** The pieces of sessions whose finds no longer hold in a graph, for the session was read once more since. A reading that wrote only into other
 *  graphs says nothing of this one: the one before it holds here. */
export function pastPieces(db: DatabaseSync, folder: string, stream: Stream): Set<number> {
  const past = new Set<number>();
  for (const { id } of rows(db, "SELECT DISTINCT source_id AS id FROM rereads WHERE source_kind = 'session' AND stream = ?", stream)) {
    const source: SourceRef = { kind: "session", id: String(id) };
    const pieces = rows(db, `SELECT p.id, ${READING} AS reading FROM pieces p WHERE p.source_kind = ? AND p.source_id = ? AND p.stream = ?`, source.kind, source.id, stream);
    const wrote = rows(db, `SELECT DISTINCT ${READING} AS reading, f.graph FROM finds f JOIN pieces p ON p.id = f.piece WHERE p.source_kind = ? AND p.source_id = ? AND p.stream = ? AND f.graph IS NOT NULL`, source.kind, source.id, stream);
    const isElsewhere = (reading: number): boolean => {
      const graphs = wrote.filter((one) => one.reading === reading).map(({ graph }) => graph);
      return graphs.length > 0 && !graphs.includes(folder);
    };
    let holds = readingShown(db, source, stream) ?? 0;
    while (holds > 0 && isElsewhere(holds)) holds -= 1;
    for (const { id: piece, reading } of pieces) if (reading !== holds) past.add(Number(piece));
  }
  return past;
}

/** After which piece the last reading of a source begins; 0: it is the first. */
export const lastReadingAfter = (db: DatabaseSync, { kind, id }: SourceRef, stream: Stream): number =>
  Number(row(db, "SELECT coalesce(max(after_piece), 0) AS n FROM rereads WHERE source_kind = ? AND source_id = ? AND stream = ?", kind, id, stream)?.n);

/** Why it cannot be read once more now. */
function notNow(db: DatabaseSync, source: SourceRef, stream: Stream): string | null {
  const progress = progressIn(db, source, stream);
  if (progress === null || (progress.readAt === null && progress.state !== "open")) return "it was not read yet";
  const stuck = row(db, "SELECT 1 FROM pieces WHERE source_kind = ? AND source_id = ? AND stream = ? AND step IS NOT NULL AND failed = 1 LIMIT 1", source.kind, source.id, stream) !== undefined;
  if (progress.failed || stuck) return "it failed: try that again first";
  if (progress.state === "open") return "it is not read to its end yet";
  return null;
}

export interface AgainOptions {
  database: AnalysisDatabase;
  streams: readonly StreamDef[];
  now: () => Date;
}

export async function readAgain({ database, streams, now }: AgainOptions, { sources, streams: named }: AskParams): Promise<Asked> {
  const answer: Asked["sources"] = [];
  for (const source of sources) {
    const asked: Stream[] = [];
    const left: { stream: Stream; why: string }[] = [];
    const defs = streams.filter((def) => named === undefined || named.includes(def.stream));
    for (const def of defs) {
      const from = def.sources.find(({ kind }) => kind === source.kind);
      if (from === undefined) continue;
      const { stream } = def;
      const { kind, id } = source;
      const why =
        database.use((db) => notNow(db, source, stream)) ??
        (await from.ask(id, stream, true)) ??
        database.use((db) =>
          inTransaction(db, () => {
            // A run may have begun with it while it was looked up.
            const since = notNow(db, source, stream);
            if (since !== null) return since;
            const at = now();
            const last = Number(row(db, "SELECT coalesce(max(number), 0) AS n FROM pieces WHERE source_kind = ? AND source_id = ? AND stream = ?", kind, id, stream)?.n);
            run(db, "INSERT OR REPLACE INTO rereads (source_kind, source_id, stream, after_piece, asked_at) VALUES (?, ?, ?, ?, ?)", kind, id, stream, last, at.toISOString());
            setProgress(db, source, stream, { ...NO_FAILURE, state: "unopened", version: null, reason: null, read_through: 0, asked_at: at.toISOString() }, at);
            return null;
          }),
        );
      if (why === null) asked.push(stream);
      else left.push({ stream, why });
    }
    const why = left.length > 0 ? left.map((one) => `${one.stream}: ${one.why}`).join("; ") : `no stream reads a ${source.kind}`;
    answer.push(asked.length === 0 ? { source, asked, why } : { source, asked, why: null, ...(left.length === 0 ? {} : { left }) });
  }
  return { sources: answer };
}

/** Every reading of a source, the first one first, by stream. */
export function readingsOf(db: DatabaseSync, { kind, id }: SourceRef): ReadingTold[] {
  const pieces = rows(db, "SELECT id, stream, number, step, made_at, done_at FROM pieces WHERE source_kind = ? AND source_id = ? ORDER BY number", kind, id);
  const rereads = rows(db, "SELECT stream, after_piece, asked_at FROM rereads WHERE source_kind = ? AND source_id = ? ORDER BY after_piece", kind, id);
  const works = rows(db, "SELECT w.piece, w.step, w.skill, w.model FROM work w JOIN pieces p ON p.id = w.piece WHERE p.source_kind = ? AND p.source_id = ? AND w.state = 'done' ORDER BY w.id", kind, id);
  const graphs = rows(db, "SELECT DISTINCT f.piece, f.graph FROM finds f JOIN pieces p ON p.id = f.piece WHERE p.source_kind = ? AND p.source_id = ? AND f.graph IS NOT NULL", kind, id);
  const streams = [...new Set([...pieces, ...rereads].map(({ stream }) => stream as Stream))];
  return streams.flatMap((stream) => {
    const starts = [{ after: 0, askedAt: null as string | null }, ...rereads.filter((one) => one.stream === stream).map((one) => ({ after: Number(one.after_piece), askedAt: String(one.asked_at) }))];
    // Without a piece before it, the first reading found nothing to read.
    return starts.map(({ after, askedAt }, i): ReadingTold => {
      const before = starts[i + 1]?.after ?? Infinity;
      const its = pieces.filter((piece) => piece.stream === stream && Number(piece.number) > after && Number(piece.number) <= before);
      const ids = new Set(its.map((piece) => piece.id));
      const byStep = (what: "skill" | "model"): Record<string, string[]> => {
        const found: Record<string, string[]> = {};
        for (const { piece, step, [what]: one } of works) if (one != null && ids.has(piece) && found[String(step)]?.includes(String(one)) !== true) (found[String(step)] ??= []).push(String(one));
        return found;
      };
      const [first, last] = [its[0], its.at(-1)];
      return {
        stream,
        number: i + 1,
        askedAt,
        pieces: first === undefined || last === undefined ? null : { from: Number(first.number), through: Number(last.number) },
        begunAt: text(first?.made_at),
        endedAt: its.length === 0 || its.some(({ step }) => step !== null) ? null : (its.map((piece) => text(piece.done_at) ?? "").sort().at(-1) ?? null),
        skills: byStep("skill"),
        models: byStep("model"),
        graphs: [...new Set(graphs.filter(({ piece }) => ids.has(piece)).map(({ graph }) => String(graph)))],
      };
    });
  });
}
