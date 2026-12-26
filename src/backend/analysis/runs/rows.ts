// The rows of the analysis database that say how far everything is: progress, pieces, runs and works (`schema.ts`). Statements only; what they
// mean together is `runs.ts`'s.

import type { DatabaseSync, SQLInputValue } from "node:sqlite";

import type { Stream } from "../../../shared/analysis.ts";
import type { StepModels } from "../../../shared/analysis-models.ts";
import type { LanguageFind, Mark, SourceKind, SourceRef, StreamName } from "../../../shared/analysis-runs.ts";
import type { DraftChange, LanguageType } from "../../../shared/language.ts";
import type { PieceRow } from "./streams.ts";

type Row = Record<string, unknown>;
export const rows = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]): Row[] => db.prepare(sql).all(...params) as Row[];
export const row = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]): Row | undefined => db.prepare(sql).get(...params) as Row | undefined;
export const run = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]): { changes: number; id: number } => {
  const { changes, lastInsertRowid } = db.prepare(sql).run(...params);
  return { changes: Number(changes), id: Number(lastInsertRowid) };
};
export const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
export const parsed = <T>(value: unknown): T | null => (typeof value === "string" ? (JSON.parse(value) as T) : null);

export type WorkState = "given" | "writing" | "done" | "failed" | "stopped";

export interface WorkRow {
  id: number;
  piece: number;
  step: string;
  run: number;
  state: WorkState;
  givenAt: string;
  result: string | null;
  /** The first of the works its agent was given together. */
  batch: number;
}

export interface RunRow {
  id: number;
  session: string | null;
  streams: Stream[];
  options: Record<string, string>;
  only: SourceRef[] | null;
  /** `null`: all of `only`. */
  most: number | null;
  /** What it was started with in place of the settings. */
  agents: number | null;
  models: Partial<StepModels>;
  startedAt: string;
  heardAt: string;
  endedAt: string | null;
}

export type ProgressState = "unopened" | "open" | "read" | "skipped";

export interface ProgressRow {
  source: SourceRef;
  stream: StreamName;
  readThrough: number;
  version: string | null;
  state: ProgressState;
  reason: string | null;
  readAt: string | null;
  askedAt: string | null;
  attempts: number;
  failedRun: number | null;
  failure: string | null;
  failed: boolean;
  updatedAt: string;
}

export const sourceKey = ({ kind, id }: SourceRef): string => `${kind} ${id}`;

export const pieceOf = (r: Row): PieceRow => ({
  id: Number(r.id),
  source: { kind: r.source_kind as SourceKind, id: String(r.source_id) },
  stream: r.stream as Stream,
  number: Number(r.number),
  part: Number(r.part),
  parts: Number(r.parts),
  readFrom: Number(r.read_from),
  readThrough: Number(r.read_through),
  rules: Number(r.rules),
  version: String(r.version),
  from: Number(r.line_from),
  through: Number(r.line_through),
  tokens: Number(r.tokens),
  step: text(r.step),
  graphRun: r.graph_run === null ? null : Number(r.graph_run),
  attempts: Number(r.attempts),
  failure: text(r.failure),
  failed: r.failed === 1,
});

export const workOf = (r: Row): WorkRow => ({ id: Number(r.id), piece: Number(r.piece), step: String(r.step), run: Number(r.run), state: r.state as WorkState, givenAt: String(r.given_at), result: text(r.result), batch: Number(r.batch) });

export const runOf = (r: Row): RunRow => ({
  id: Number(r.id),
  session: text(r.session),
  streams: parsed<Stream[]>(r.streams) ?? [],
  options: parsed<Record<string, string>>(r.options) ?? {},
  only: parsed<SourceRef[]>(r.only_sources),
  most: r.most === null ? null : Number(r.most),
  agents: r.agents === null ? null : Number(r.agents),
  models: parsed<Partial<StepModels>>(r.models) ?? {},
  startedAt: String(r.started_at),
  heardAt: String(r.heard_at),
  endedAt: text(r.ended_at),
});

export const progressOf = (r: Row): ProgressRow => ({
  source: { kind: r.source_kind as SourceKind, id: String(r.source_id) },
  stream: r.stream as StreamName,
  readThrough: Number(r.read_through),
  version: text(r.version),
  state: r.state as ProgressState,
  reason: text(r.reason),
  readAt: text(r.read_at),
  askedAt: text(r.asked_at),
  attempts: Number(r.attempts),
  failedRun: r.failed_run === null ? null : Number(r.failed_run),
  failure: text(r.failure),
  failed: r.failed === 1,
  updatedAt: String(r.updated_at),
});

export const markOf = (note: unknown, markedAt: unknown): Mark | null => (markedAt === null ? null : { note: text(note), markedAt: String(markedAt) });

/** A row of `language_finds` with its `reading` (`again.ts`) and its mark's `note` and `marked_at`. */
export const languageFindOf = (r: Row): LanguageFind => ({
  id: Number(r.id),
  reading: Number(r.reading),
  type: r.type as LanguageType,
  language: String(r.language),
  line: r.line === null ? null : Number(r.line),
  saidAt: text(r.said_at),
  quote: String(r.quote),
  context: text(r.context),
  finding: String(r.finding),
  situation: text(r.situation),
  habit: text(r.habit),
  times: 1 + (parsed<unknown[]>(r.also)?.length ?? 0),
  draft: r.draft === null ? null : { text: String(r.draft), change: r.draft_change as DraftChange },
  mark: markOf(r.note, r.marked_at),
});

export const progressIn = (db: DatabaseSync, source: SourceRef, stream: StreamName): ProgressRow | null => {
  const found = row(db, "SELECT * FROM progress WHERE source_kind = ? AND source_id = ? AND stream = ?", source.kind, source.id, stream);
  return found === undefined ? null : progressOf(found);
};

type ProgressChange = Partial<Record<"read_through" | "version" | "state" | "reason" | "read_at" | "asked_at" | "attempts" | "failed_run" | "failure" | "failed", SQLInputValue>>;

/** Change a stream's progress with a source, made when there is none. */
export function setProgress(db: DatabaseSync, { kind, id }: SourceRef, stream: StreamName, change: ProgressChange, now: Date): void {
  const at = now.toISOString();
  run(db, "INSERT OR IGNORE INTO progress (source_kind, source_id, stream, updated_at) VALUES (?, ?, ?, ?)", kind, id, stream, at);
  const columns = Object.entries({ ...change, updated_at: at });
  run(db, `UPDATE progress SET ${columns.map(([name]) => `${name} = ?`).join(", ")} WHERE source_kind = ? AND source_id = ? AND stream = ?`, ...columns.map(([, value]) => value as SQLInputValue), kind, id, stream);
}
export const NO_FAILURE = { attempts: 0, failed_run: null, failure: null, failed: 0 } as const;
