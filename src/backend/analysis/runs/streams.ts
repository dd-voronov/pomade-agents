// What a stream of the analysis says of itself: where its sources come from and which steps a piece of one goes through. How work is given
// out, taken in, tried again and told of (`runs.ts`, `reads.ts`) asks nothing else, so a stream or a step is added by a definition alone.

import type { DatabaseSync } from "node:sqlite";

import type { JsonValue } from "pomade-kit/protocol";

import type { Stream } from "../../../shared/analysis.ts";
import type { SourceKind, SourceRef } from "../../../shared/analysis-runs.ts";
import type { Checked } from "../graph/hand-in.ts";
import type { AnalysisDatabase } from "../database.ts";

export type Material = Record<string, JsonValue>;

/** A source as it is now. */
export interface Candidate {
  id: string;
  /** Tells this content of it from another. */
  version: string;
  /** Since when it is ready to be read, ISO 8601; `null`: it is not. */
  readyAt: string | null;
  /** Why it is not. */
  notReady?: string;
}

/** The text of a source after the line `from`, in pieces. */
export interface Text {
  /** By which rules it was made: another number may cut it elsewhere. */
  rules: number;
  /** Its last line. */
  through: number;
  pieces: { from: number; through: number; tokens: number; text: string }[];
  /** Why it is not worth an agent; absent: it is. One the user asked for is read all the same. */
  skip?: string;
}

export interface SourceDef {
  readonly kind: SourceKind;
  /** Another version of it is read from its beginning, not from the last line read. */
  readonly whole?: true;
  /** Every source there is for `stream`, ready or not, the one that waits longest first. */
  candidates(stream: Stream): Promise<Candidate[]>;
  /** Bring one up to date that the user asks for; why it cannot be read by `stream`, or `null`. `again`: that it was read is no reason. */
  ask(id: string, stream: Stream, again?: boolean): Promise<string | null>;
  /** `version`: the one that was offered (`Candidate`); `through`: as it was when that was its last line. */
  text(id: string, stream: Stream, from: number, as: { version: string; through?: number }): Promise<Text>;
}

export interface PieceRow {
  id: number;
  source: SourceRef;
  stream: Stream;
  number: number;
  part: number;
  parts: number;
  readFrom: number;
  readThrough: number;
  rules: number;
  version: string;
  from: number;
  through: number;
  tokens: number;
  step: string | null;
  graphRun: number | null;
  attempts: number;
  failure: string | null;
  failed: boolean;
}

export interface StepContext {
  work: number;
  piece: PieceRow;
  database: AnalysisDatabase;
  /** Of the run: what it was started with. */
  options: Record<string, string>;
  now: Date;
  /** The text of the piece. */
  text(): Promise<string>;
}

/** A result that is right. */
export interface Accepted {
  /** Keep it: in the one transaction that ends the step. */
  keep?: (db: DatabaseSync) => void;
  /** Nothing is left for the steps after this one. */
  over?: boolean;
  /** For the agent. */
  told?: Material;
  /** It has to be written into a place outside the database first. What is given here is kept, and `StepDef.write` does it. */
  write?: JsonValue;
}

export interface StepDef {
  step: string;
  /** The name of the skill an agent does it by. */
  skill: string;
  /** Given to one agent at a time, over all sources, and for one source piece after piece. Where steps stand before it, it is given once its agent has
   *  enough to do, or when no more can come in the run. */
  oneAtATime?: boolean;
  /** How many tokens one agent gets of it together, in several works (`packing.ts`); absent: one work. */
  most?: number;
  /** How much there is to read for a piece, estimated; absent: its text. */
  size?(context: StepContext): Promise<number>;
  /** What the agent gets: `files` are texts to read. */
  material(context: StepContext): Promise<{ material: Material; files: Record<string, string> }>;
  /** Check what it hands in, all problems at once. Changes nothing. */
  accept(context: StepContext, result: JsonValue): Promise<Checked<Accepted>>;
  /** Do the write of `Accepted.write`; done again after a kill, it leaves nothing twice. */
  write?(context: StepContext, what: JsonValue): Promise<Checked<Pick<Accepted, "keep" | "told">>>;
}

/** Numbers by source id. */
export type Counts = Map<string, Record<string, number>>;

export interface StreamDef {
  stream: Stream;
  sources: readonly SourceDef[];
  steps: readonly [StepDef, ...StepDef[]];
  /** Only in a run that names it, and no other stream. */
  alone?: boolean;
  /** What is wrong with the options a run of it is to be started with; `null`: nothing. */
  wrongOptions?(options: Readonly<Record<string, string>>): string | null;
  /** Why it cannot run now; `null`: it can. */
  blocked?(): Promise<string | null>;
  /** What came of each source of a kind. */
  counts(db: DatabaseSync, kind: SourceKind): Counts;
}
