// The runs of the analysis as the backend, the command and the UI know them (docs/contracts/analysis.md "Analysis runs"): how agents get their
// work and hand in what came of it, and what there is to see of it.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import type { JsonValue } from "pomade-kit/protocol";

import type { SessionFacts, Stream } from "./analysis.ts";
import type { AgentModel, StepModels } from "./analysis-models.ts";
import type { NextRuns, ReadingTold } from "./analysis-starting.ts";
import type { DraftChange, LanguageType } from "./language.ts";
import type { SessionsChanged } from "./sessions.ts";
import type { SuggestionTold } from "./suggestions.ts";
import type { Spent } from "./usage-by-day.ts";

// ── For the agents, through the command ──
export const ANALYSIS_START_METHOD = "analysis.start";
export const ANALYSIS_NEXT_METHOD = "analysis.next";
export const ANALYSIS_WORK_METHOD = "analysis.work";
export const ANALYSIS_HAND_IN_METHOD = "analysis.handIn";
export const ANALYSIS_FAIL_METHOD = "analysis.fail";
export const ANALYSIS_END_METHOD = "analysis.end";
// ── For the user ──
export const ANALYSIS_ASK_METHOD = "analysis.ask";
export const ANALYSIS_RETRY_METHOD = "analysis.retry";
export const ANALYSIS_LIST_METHOD = "analysis.list";
export const ANALYSIS_RESULTS_METHOD = "analysis.results";
export const ANALYSIS_GLANCE_METHOD = "analysis.glance";
export const ANALYSIS_MARK_METHOD = "analysis.mark";
export const ANALYSIS_CONTRADICTIONS_METHOD = "analysis.contradictions";
export const ANALYSIS_SETTLE_METHOD = "analysis.settle";
export const ANALYSIS_JOB_METHOD = "analysis.job";

/** Published by the backend, unqualified, whenever what these methods answer changed; payload `AnalysisChanged`. */
export const ANALYSIS_CHANGED_EVENT = "analysis.changed";
export type AnalysisChanged = SessionsChanged;

/** What is read: a session; a document of the user's, by its name in the documents' folder; a project over all its sessions. */
export type SourceKind = "session" | "document" | "project";
export const SOURCE_KINDS: readonly SourceKind[] = ["session", "document", "project"];
export type SourceRef = { kind: SourceKind; id: string };

export const RUN_LIMIT = 10;
/** The greatest number that can be given, so that a slip of the hand does not start hundreds; who wants more says `ALL_THAT_WAIT`. */
export const RUN_LIMIT_MAX = 100;
export const ALL_THAT_WAIT = "all";
/** How many sources a run takes at most: a number from 1 to `RUN_LIMIT_MAX`, or `all` that wait when it begins. */
export type RunLimit = number | typeof ALL_THAT_WAIT;
export const isRunLimit = (v: unknown): v is RunLimit => v === ALL_THAT_WAIT || (typeof v === "number" && Number.isSafeInteger(v) && v >= 1 && v <= RUN_LIMIT_MAX);
export const RUN_LIMIT_SAID = `a whole number from 1 to ${RUN_LIMIT_MAX}, or ${ALL_THAT_WAIT}`;

export type StartRunParams = {
  /** How many sources it takes at most; absent: as many as the settings say, or as are named when those are more; `RUN_LIMIT_MAX` for a stream
   *  that runs apart. */
  limit?: RunLimit;
  /** Only these, whether they are due or not; absent: what is due. */
  sources?: SourceRef[];
  /** Absent: every stream that does not want a run of its own. */
  streams?: Stream[];
  /** For the steps: what each stream takes is its own (`optimiseFor` of the stream `work`). */
  options?: Record<string, string>;
  /** For this run, in place of what the settings say: the model of steps, and how many agents work at a time. */
  models?: Partial<StepModels>;
  agents?: number;
  /** The session of the agent that leads the run, or the Pomade tab it is in. */
  session?: string;
  tabId?: string;
};
export type RunStarted = { run: number; streams: Stream[]; limit: RunLimit; /** Sources that wait for it. */ waiting: number; /** The streams that cannot run now, when none was named. */ left: { stream: Stream; why: string }[]; /** What its steps are told: as given, and what the settings add. */ options: Record<string, string>; /** As in `AnalysisList`. */ skillNotes: string[] };

export type RunParams = { run: number };

export type PieceTold = {
  /** Its number over all the times the source was read. */
  number: number;
  /** Which one it is of those it was cut into together with. */
  part: number;
  parts: number;
  /** The lines it covers. */
  from: number;
  through: number;
  /** Estimated. */
  tokens: number;
};

/** A step of a piece. */
export type WorkTold = {
  work: number;
  stream: Stream;
  step: string;
  source: SourceRef;
  piece: PieceTold;
};

/** What one agent is given: works of one step, each handed in by itself. */
export type Assignment = {
  /** In the order in which they are to be done. */
  works: WorkTold[];
  stream: Stream;
  step: string;
  /** The skill that says how to do it. */
  skill: string;
  /** Its `SKILL.md`, absolute, for an agent that does not load skills by their names. */
  skillPath: string;
  /** What its agent runs on; `null`: nothing is set for the step. */
  model: AgentModel | null;
  /** What to tell its agent, all of it. */
  task: string;
};

export type NextParams = {
  run: number;
  /** When nothing can be given now, answer only once something changed, or after so many milliseconds. What changed is not given with that answer
   *  (`again`): one who has stopped waiting then holds nothing. */
  waitMs?: number;
};
/** The longest `NextParams.waitMs`, well under what the broker waits. */
export const NEXT_WAIT_MAX_MS = 20_000;

export type NextAnswer = {
  /** One for each agent to be started now. */
  assignments: Assignment[];
  /** The works that agents have now, those of one agent together, and since when. */
  out: { works: number[]; step: string; since: string }[];
  /** `do` the assignments and ask again; `wait`: nothing can be given until a work is handed in; ask `again` at once; `end` the run. */
  then: "do" | "wait" | "again" | "end";
};

/** What the command prints of it, for the agent that leads the run, which reads it again and again. */
export type NextPrinted = {
  then: "do" | "wait" | "end";
  /** With `do`. */
  assignments?: { works: number[]; step: string; model: AgentModel | null; task: string }[];
  /** With `wait`. */
  out?: { works: number[]; step: string; /** Since they were given. */ minutes: number }[];
};

export type WorkParams = { work: number };
export type WorkAnswer = {
  assignment: WorkTold;
  options: Record<string, string>;
  /** What the step is told; each step has its own (docs/modules/analysis/runs.md). */
  material: Record<string, JsonValue>;
  /** Texts to read, by file name. */
  files: Record<string, string>;
};

export type HandInParams = {
  work: number;
  result: JsonValue;
  /** The version of the skill it was done by. */
  skill?: string;
};
export type HandInAnswer =
  | { ok: true; /** It was handed in before, and nothing was done. */ already?: true; told: Record<string, JsonValue> }
  /** Nothing was kept; the work is still the agent's. */
  | { ok: false; problems: string[] }
  /** Nothing was kept, and the work is not the agent's any more: why. */
  | { ok: false; gone: string };

/** Of several works those that were handed in, or given up before, stay as they are. */
export type FailParams = { works: number[]; reason: string };
export type Failed = { works: { work: number; /** False: it was no agent's any more, and stays as it is. */ gaveUp: boolean; /** It is not tried again by itself. */ final: boolean }[] };

/** How many suggestions and notes of earlier runs got more proof. */
export type AddedProof = { suggestions: number; notes: number };

/** What came of a run, for its agent to tell the user. */
export type RunEnded = {
  run: number;
  /** Sources read to their end. */
  read: number;
  /** Pieces of knowledge, by what became of them. */
  knowledge: { new: number; repeat: number; replaces: number; contradicts: number };
  /** Why each contradicts a known one. */
  contradictions: string[];
  language: number;
  /** The titles of what was suggested. */
  suggestions: string[];
  /** New notes: weak signs kept for the next runs. */
  notes: number;
  added: AddedProof;
  /** What was given up or could not be read. */
  failed: { source: SourceRef; title: string | null; step: string | null; reason: string }[];
};

export type AskParams = { sources: SourceRef[]; streams?: Stream[] };
/** `why`: nothing is to be done for it, and the reason. `left`: streams that do not read it, when others do. */
export type Asked = { sources: { source: SourceRef; asked: Stream[]; why: string | null; left?: { stream: Stream; why: string }[] }[] };

export type StreamName = Stream | "facts";
export type SourceState = "waiting" | "running" | "analysed" | "failed" | "skipped";
export const SOURCE_STATES: readonly SourceState[] = ["running", "failed", "waiting", "analysed", "skipped"];

/** How far a stream is with a source. */
export type StreamState = {
  stream: StreamName;
  state: SourceState;
  /** With `running`, `failed` and what waits in the middle: the step, and the piece of how many. */
  step?: string;
  piece?: { part: number; parts: number };
  /** Why it failed or was skipped, or what it waits for. */
  reason?: string;
  /** How often it was tried without success. */
  attempts?: number;
  /** When it was last read to its end, ISO 8601. */
  readAt: string | null;
  /** What came of it so far, by the stream's own names: `{ finds: 12, kept: 8, added: 5 }`. */
  counts: Record<string, number>;
};

export type ListItem = {
  source: SourceRef;
  /** A session's name, else its first message; `null`: none. */
  title: string | null;
  /** Of a session: its project's stable id. */
  project: string | null;
  /** The first in `SOURCE_STATES` that one of its streams is in. */
  state: SourceState;
  /** The user asked for it. */
  asked: boolean;
  /** A run that goes on has done some of it and has more to give out of it: between two steps `state` is `waiting`. */
  goesOn?: true;
  /** When something last happened to it here; for one that waits, since when it is due. ISO 8601. */
  at: string | null;
  streams: StreamState[];
  /** Of a session: notes for the next runs of the stream `work` with a proof from it; absent: none. */
  notes?: number;
  /** What the agents of its steps spent, as far as that is known. */
  spent: Spent | null;
};

export type RunTold = {
  run: number;
  session: string | null;
  streams: Stream[];
  options: Record<string, string>;
  startedAt: string;
  endedAt: string | null;
  /** `closed`: its agent's session ended; `silent`: nothing was heard of it for too long. */
  endedHow: "ended" | "closed" | "silent" | null;
  /** How many of each kind of source it took. */
  sources: Record<string, number>;
  /** In how many of them a step failed; absent: in none. */
  failedSources?: number;
  steps: { done: number; failed: number; stopped: number; running: number };
  /** Of a run of the stream `work`: what came of it. */
  gave?: { suggestions: number; notes: number; added: AddedProof };
  /** What the session that led it spent meanwhile, sub-agents included, to the quarter of an hour; `null`: not known. */
  spent: Spent | null;
};

export type AnalysisListParams = { states?: SourceState[]; /** Only sources of these kinds, in the totals too, and only runs that read them; absent: all. */ kinds?: SourceKind[]; /** Absent: 200. */ limit?: number };
export type AnalysisList = {
  totals: Record<SourceState, number>;
  /** The last one started, and those that go on, the newest first. */
  lastRun: RunTold | null;
  running: RunTold[];
  /** By the schedules of the Runner jobs. */
  next: NextRuns;
  /** Running first, then failed, waiting, analysed, skipped; within each, what is next or was last. */
  items: ListItem[];
  /** Since when sessions that become Done are analysed, ISO 8601. */
  since: string;
  /** What the user should know of the app's skills in the workspace, a sentence each: one they changed stays while the app has a newer one. */
  skillNotes: string[];
};

export type Mark = { note: string | null; markedAt: string };

/** What the graph has now of a find that went into it. */
export type FindInGraph = {
  /** How often it was said in all. */
  recurrence: number;
  /** The signal's: `active`, `superseded`, `disputed`. */
  status: string;
  /** The signal it replaced or contradicts; `null`: none, or it is gone. */
  other: { id: string; text: string } | null;
  /** The two contradict each other, and the user has not said which holds. */
  open: boolean;
};

/** What stands behind a piece of knowledge, beside its text. */
export type Grounds = {
  /** The reason; `null`: none was told. */
  why: string | null;
  /** What was turned down or replaced, each with its reason if one was told. */
  refused: string[];
  /** It was said for one occasion only, and is no rule. */
  once: boolean;
};
export const toldGrounds = ({ why, refused, once }: Partial<Grounds>): Grounds => ({ why: why ?? null, refused: refused ?? [], once: once ?? false });

/** A find of the knowledge stream. */
export type KnowledgeFind = Grounds & {
  id: number;
  piece: number;
  /** Which reading of the source it is from (`AnalysisResults.readings`). */
  reading: number;
  find: string;
  type: string;
  text: string;
  quote: string;
  line: number;
  saidAt: string | null;
  /** The review's; `null`: it is not reviewed yet. `same`: another find of the piece says it (`sameAs`). */
  decision: "keep" | "drop" | "same" | null;
  decisionReason: string | null;
  sameAs: string | null;
  verdict: "new" | "repeat" | "replaces" | "contradicts" | null;
  target: string | null;
  verdictReason: string | null;
  signal: string | null;
  /** `null`: it is in no graph, in another one than the settings name now, or the graph cannot be read. */
  graph: FindInGraph | null;
  mark: Mark | null;
};
/** A find of the language stream. */
export type LanguageFind = {
  id: number;
  /** Which reading of the source it is from (`AnalysisResults.readings`). */
  reading: number;
  type: LanguageType;
  /** Of the quote: `en`. */
  language: string;
  line: number | null;
  saidAt: string | null;
  /** The user's words. */
  quote: string;
  /** What the user wrote around them. */
  context: string | null;
  /** The better wording; of a style, the pattern. */
  finding: string;
  /** For whom, in what relation, to what purpose. */
  situation: string | null;
  /** What it is one case of: "missing article". */
  habit: string | null;
  /** How often it is in that piece, this one counted. */
  times: number;
  /** An agent's words that the user replaced or cut, and what that did to the text. */
  draft: { text: string; change: DraftChange } | null;
  mark: Mark | null;
};
/** One go at a step. */
export type StepTold = {
  work: number;
  run: number;
  stream: Stream;
  step: string;
  piece: number;
  state: "running" | "done" | "failed" | "stopped";
  startedAt: string;
  endedAt: string | null;
  failure: string | null;
  skill: string | null;
  /** The model that did it, as its agent's transcript names it; `null`: not known, as while its run goes on. */
  model: string | null;
  /** How long it took: of works one agent did together, each one's share. `null`: not known. */
  ms: number | null;
  spent: Spent | null;
};

export type ResultsParams = SourceRef;
export type AnalysisResults = {
  item: ListItem;
  /** Of a session, once they are counted. */
  facts: SessionFacts | null;
  /** How often it was read from its beginning by each stream, and by which skills. */
  readings: ReadingTold[];
  /** Of each stream the reading whose finds hold now, by its number: the last one of which a piece is done. */
  shown: Partial<Record<Stream, number>>;
  knowledge: KnowledgeFind[];
  language: LanguageFind[];
  /** Those with a proof from this session. */
  suggestions: SuggestionTold[];
  steps: StepTold[];
};

/** What there is to say of one source in a line. */
export type AnalysisGlance = {
  /** `null`: it was not read, and does not wait. */
  item: ListItem | null;
  /** What came of the reading that holds now (`AnalysisResults.shown`), pieces the review kept, and the suggestions and notes with a proof from it. */
  gave: { pieces: number; language: number; suggestions: number; notes: number };
  /** When a step of it failed last, ISO 8601. */
  failedAt: string | null;
  /** The streams that cannot run now, as in `RunStarted`. */
  left: { stream: Stream; why: string }[];
  /** As in `AnalysisList`. */
  since: string;
  /** When Runner starts the next run over sessions, ISO 8601; `null`: it is off. */
  next: string | null;
};

/** What is wrong: a find by its `id`, or a signal of the graph by its. */
export type MarkParams = { kind: "knowledge" | "language" | "signal"; id: string | number; /** False: take the mark back. */ wrong: boolean; note?: string };
/** `status`: the signal's in the graph now; `null`: no signal is concerned. */
export type Marked = { mark: Mark | null; signal: string | null; status: string | null };

export type SignalTold = {
  id: string;
  type: string;
  text: string;
  said: string | null;
  quote: string | null;
  recurrence: number;
  entities: { id: string; name: string; type: string }[];
  sessions: { id: string; name: string; date: string | null }[];
};
export type Contradictions = { pairs: [SignalTold, SignalTold][] };
/** Of a pair that contradicts each other `holds` replaces `gives`, or `both` hold and stay as they are: it is not listed any more, until `undo`. */
export type SettleParams = { holds: string; gives: string } | { both: [string, string]; undo?: boolean };
export type Settled = { /** False: it was so already. */ wrote: boolean };

export type JobParams = { /** Put it into Runner's folder of jobs. */ write?: boolean };
export type JobAnswer = {
  /** The definition, a Markdown file of Runner's. */
  text: string;
  /** Where it belongs, workspace-relative. */
  path: string;
  /** `there`: a file of that name was there and stays as it is; `no-runner`: Runner has no folder in this workspace. */
  state: "shown" | "written" | "there" | "no-runner";
};

export const isRecordOfStrings = (v: unknown): v is Record<string, string> => typeof v === "object" && v !== null && !Array.isArray(v) && Object.values(v).every((text) => typeof text === "string");
