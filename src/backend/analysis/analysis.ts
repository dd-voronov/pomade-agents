// What the app answers of a session for its analysis: the prepared text and the facts, both from the app's copy of it (docs/modules/analysis/).
//
// Facts are kept in the database, so a session that did not change is counted once. A database that cannot be used stops nothing here: the
// facts are then counted for each answer.

import { createHash } from "node:crypto";

import type { Entry, Piece, PreparedText, PreparedTextParams, SessionFacts, Stream } from "../../shared/analysis.ts";
import type { Spent } from "../../shared/usage-by-day.ts";
import { DamagedCopyError } from "../copies/copy-file.ts";
import type { TranscriptCopy } from "../copies/copy-store.ts";
import { oneAtATime } from "../core/one-at-a-time.ts";
import { authorshipOf, type StartedBy } from "./authorship.ts";
import { readCopied, readSubAgents, searchSubAgents, type AnalysisCopies, type CopiedSession } from "./copied-session.ts";
import type { AnalysisDatabase } from "./database.ts";
import { factsOf, wordsIn } from "./facts.ts";
import { factsStore } from "./facts-store.ts";
import { entriesOf, prepare } from "./prepared.ts";
import { shareSpent } from "./runs/shares.ts";
import { spentOf, wholeUsage } from "../stores/timeline.ts";
import { mainModel } from "../stores/usage.ts";

/** Which rules make the text. Raise it when the same transcript gives another text. */
export const TEXT_RULES = 1;

/** What facts are counted from, as one mark: the copy's files and how the session was started. Another mark means counting again. */
export const sourceOf = ({ files }: Pick<TranscriptCopy, "files">, startedBy: StartedBy): string =>
  createHash("sha256")
    .update(JSON.stringify([files.map(({ path, sha256 }) => [path, sha256]), startedBy]))
    .digest("hex");

/** A session that cannot be analysed, or not as asked; the message says why, for the user. */
export class AnalysisError extends Error {
  readonly code: "no-copy" | "bad-from";
  constructor(code: AnalysisError["code"], text: string) {
    super(text);
    this.code = code;
  }
}

export interface Analysis {
  facts(id: string): Promise<SessionFacts>;
  text(params: PreparedTextParams): Promise<PreparedText>;
  unread(params: UnreadParams): Promise<Unread>;
  /** What was said in a session up to its line `through`: by the user, or an app in their place, and by the agents. */
  said(id: string, through: number): Promise<Entry[]>;
  /** What the sub-agents of a session spent on works, and on which model, by the works' ids. `sizes`: of the works it gave out. What one spent on several
   *  is shared out by them. */
  spentOnWork(id: string, sizes: ReadonlyMap<number, number>): Promise<Map<number, WorkSpent>>;
}

export interface WorkSpent {
  spent: Spent;
  /** The one that did the most of it; `null`: the transcript names none. */
  model: string | null;
}

export interface UnreadParams {
  id: string;
  stream: Stream;
  /** The last line read before. */
  from: number;
  /** The text as it was when the transcript had this many lines; absent: as it is. */
  through?: number;
}

/** What a stream has not read of a session. */
export interface Unread {
  rules: number;
  through: number;
  pieces: Piece[];
  /** Words the user typed, pasted or chose there. */
  userWords: number;
}

/** An agent names the work it does in each of its calls. */
const WORK_CALL = /\banalysis (?:work|hand-in|fail)\b[^\n]{0,400}?--(?:id|work)[= ](\d+)\b/g;

export interface AnalysisOptions {
  copies: AnalysisCopies;
  database: AnalysisDatabase;
  /** How a session was started, as far as the app knows. */
  startedBy: (id: string) => StartedBy;
  now: () => Date;
  log: (line: string) => void;
}

/** Entries that are somebody's words. */
const SAID: ReadonlySet<Entry["kind"]> = new Set(["message", "refusal", "reply", "remark", "report", "session"] as const);

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function createAnalysis({ copies, database, startedBy, now, log }: AnalysisOptions): Analysis {
  const store = factsStore(database);
  /** What was said of the database last: the same is not logged for every session. */
  let said = "";
  const kept = <T>(work: () => T): T | null => {
    try {
      const result = work();
      said = "";
      return result;
    } catch (err) {
      const line = `analysis: the database cannot be used, and facts are counted each time: ${message(err)}`;
      if (line !== said) log(line);
      said = line;
      return null;
    }
  };

  const noCopy = (id: string): AnalysisError => new AnalysisError("no-copy", `There is no copy of session ${id} yet, and the analysis reads only copies. The app copies a session a while after it last changed.`);

  /** Do `work` with the copy of a session. */
  const reading = async <T>(id: string, work: (copy: TranscriptCopy) => Promise<T | null>): Promise<T> => {
    try {
      const copy = await copies.get(id);
      const result = copy === null ? null : await work(copy);
      if (result === null) throw noCopy(id);
      return result;
    } catch (err) {
      if (err instanceof DamagedCopyError) throw new AnalysisError("no-copy", `The copy of session ${id} is damaged: ${err.message}`);
      throw err;
    }
  };
  const read = (copy: TranscriptCopy): Promise<CopiedSession | null> => readCopied(copies, copy, authorshipOf(startedBy(copy.id)));

  const facts = oneAtATime((id) =>
    reading(id, async (copy) => {
      const source = sourceOf(copy, startedBy(id));
      const known = kept(() => store.get(id, source));
      if (known !== null) return known;
      const session = await read(copy);
      if (session === null) return null;
      const { sha256 } = session.transcript;
      const counted = factsOf({ id, provider: copy.provider, sha256, copiedAt: copy.copiedAt }, session, await readSubAgents(copies, copy, session));
      // The copy may have been written again meanwhile: these are then not the facts of `source`.
      const after = await copies.get(id);
      if (after?.copiedAt === copy.copiedAt) kept(() => store.set(counted, source, now()));
      return counted;
    }),
  );

  return {
    facts,
    unread: ({ id, stream, from, through }) =>
      reading(id, async (copy) => {
        const session = await read(copy);
        if (session === null) return null;
        const { reading: found } = session;
        const lines = through ?? session.lines;
        if (from > session.lines || lines > session.lines) throw new AnalysisError("bad-from", `The copy of session ${id} has only ${session.lines} lines, and ${Math.max(from, lines)} were read of it before`);
        const said = entriesOf(found, from, lines).filter(({ author, read: before, kind }) => author === "user" && before !== true && (kind === "message" || kind === "refusal"));
        const userWords = said.reduce((sum, { parts = [] }) => sum + parts.reduce((words, { text }) => words + wordsIn(text), 0), 0);
        return { rules: TEXT_RULES, through: lines, pieces: prepare(found, lines, stream, from).filter((piece) => !piece.read), userWords };
      }),
    said: (id, through) =>
      reading(id, async (copy) => {
        const session = await read(copy);
        return session === null ? null : entriesOf(session.reading, 0, through).filter(({ kind }) => SAID.has(kind));
      }),
    spentOnWork: (id, sizes) =>
      reading(id, async (copy) => {
        const calls = await searchSubAgents(copies, copy, (text) => [...new Set([...text.matchAll(WORK_CALL)].map(([, work]) => Number(work)))].filter((work) => sizes.has(work)));
        const session = calls.size === 0 ? null : await read(copy);
        const spent = new Map<number, WorkSpent>();
        if (session === null) return spent;
        for (const { path, state } of await readSubAgents(copies, copy, session)) {
          const works = calls.get(path) ?? [];
          if (works.length === 0) continue;
          const usage = wholeUsage(state.timeline);
          const shares = shareSpent(spentOf(usage), works.map((work) => sizes.get(work) ?? 0));
          for (const [i, share] of shares.entries()) spent.set(works[i] ?? 0, { spent: share, model: mainModel(usage) });
        }
        return spent;
      }),
    text: ({ id, stream = "knowledge", from = 0 }) =>
      reading(id, async (copy) => {
        const session = await read(copy);
        if (session === null) return null;
        const { reading: found, lines } = session;
        if (from > lines) throw new AnalysisError("bad-from", `"from" is ${from}, but the copy of session ${id} has ${lines} lines`);
        return { id, provider: copy.provider, stream, rules: TEXT_RULES, through: lines, copiedAt: copy.copiedAt, pieces: prepare(found, lines, stream, from) };
      }),
  };
}
