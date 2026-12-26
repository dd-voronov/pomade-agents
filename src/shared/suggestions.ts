// Suggestions for how to work, as the backend, the command and the UI know them (docs/contracts/analysis.md "Suggestions"): what the stream `work` of
// the analysis found worth changing in how the user and the agents work, its proof, and what the user made of it. Nothing here puts one into effect.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import type { RunTold } from "./analysis-runs.ts";
import type { Aim } from "./analysis-starting.ts";

export const SUGGESTIONS_METHOD = "analysis.suggestions";
export const SUGGESTION_METHOD = "analysis.suggestion";
export const SUGGESTION_ACCEPT_METHOD = "analysis.accept";
export const SUGGESTION_REFUSE_METHOD = "analysis.refuse";
export const SUGGESTION_APPLY_METHOD = "analysis.apply";
export const SUGGESTION_TAKE_BACK_METHOD = "analysis.takeBack";
export const SUGGESTIONS_FOR_AGENT_METHOD = "analysis.forAgent";
/** Answers `Notes` for `NotesParams`. */
export const NOTES_METHOD = "analysis.notes";

/** `strong`: the user said themselves that they want it so, or two sessions or more show the same cause; `fair`: one session shows the cause and what it cost;
 *  `weak`: the signs fit, and something else could explain them too. */
export type Strength = "strong" | "fair" | "weak";
export const STRENGTHS: readonly Strength[] = ["strong", "fair", "weak"];

export type SuggestionState = "new" | "accepted" | "applied" | "refused";
export const SUGGESTION_STATES: readonly SuggestionState[] = ["new", "accepted", "applied", "refused"];

/** Words that stand in the session, or a number the app counted in it; both were checked when it was handed in. */
export type Proof =
  | { kind: "quote"; session: string; quote: string; /** Its line in the transcript. */ line: number; saidAt: string | null; by: "user" | "agent" | "other" }
  | { kind: "number"; session: string; /** Its name among the numbers of a session (docs/modules/analysis/how-we-work.md). */ number: string; value: number; /** Of this turn, test run or compaction. */ line: number | null; /** Of this sub-agent, by its id. With neither: of the whole session. */ subAgent?: string };

export type SuggestionTold = {
  id: number;
  title: string;
  /** The rule as the agent worded it. */
  text: string;
  /** The user's own wording, given when they accepted it; `null`: the agent's stands. */
  ownText: string | null;
  /** The project's stable id; `null`: everywhere. */
  project: string | null;
  strength: Strength;
  /** What the run that made it was started for. */
  optimisedFor: Aim;
  state: SuggestionState;
  madeAt: string;
  /** When it came into its state. */
  since: string;
  /** With `refused`: why; `inDocs`: the documents say it already. */
  refused: { reason: string | null; inDocs: boolean } | null;
  /** The sessions its proof is from. */
  sessions: string[];
};

/** What the user did with it. One taken back stays, with the time of that. */
export type SuggestionStep = { state: Exclude<SuggestionState, "new">; at: string; text: string | null; reason: string | null; inDocs: boolean; takenBackAt: string | null };

export type Suggestion = SuggestionTold & {
  why: string;
  /** What later runs added comes last. */
  proof: Proof[];
  /** Earlier suggestions much like it, with what makes this one another. */
  unlike: { id: number; because: string }[];
  steps: SuggestionStep[];
  /** The run that made it, and the version of the skill. */
  run: number | null;
  skill: string | null;
};

export type SuggestionsParams = {
  states?: SuggestionState[];
  /** Those of a project; `null`: those for everywhere; absent: all. */
  project?: string | null;
  /** Those with a proof from this session. */
  session?: string;
  /** Absent: 200. */
  limit?: number;
};
/** Sessions that are Done and that the knowledge stream has to read before this one looks at them. */
export type Unread = {
  sessions: number;
  /** Of these, those it gave up: they wait until the user has them tried again. */
  failed: number;
  /** Why it cannot read any now; `null`: it can. */
  why: string | null;
};

export type Suggestions = {
  /** The newest first. */
  suggestions: SuggestionTold[];
  /** Of the project and the session asked for, over all states. */
  totals: Record<SuggestionState, number>;
  /** Sessions that became Done, were read by the knowledge stream and not looked at yet, by project: what the next run would cover. `failed`: they wait until the user has the
   *  project tried again, for this reason. */
  waiting: { project: string; sessions: number; failed?: string }[];
  unread: Unread;
  /** The runs of this stream: the last one started, and one that goes on. */
  lastRun: RunTold | null;
  running: RunTold | null;
};

export type SuggestionParams = { id: number };
export type AcceptParams = { id: number; /** The user's own wording. */ text?: string };
/** Neither: refused without a reason. */
export type RefuseParams = { id: number; reason?: string; inDocs?: boolean };

export type ForAgentParams = { /** `null`: those for everywhere. */ project: string | null };
/** The accepted ones that are not applied yet, in one Markdown text; `ids` in its order. With none the text is empty. */
export type ForAgent = { project: string | null; ids: number[]; text: string };

/** `open`: the next runs get it; `stale`: nobody saw it again for long, so they do not; `suggested`: a suggestion was made of it. */
export type NoteState = "open" | "stale" | "suggested";
export const NOTE_STATES: readonly NoteState[] = ["open", "stale", "suggested"];

/** A weak sign an agent saw and did not suggest. */
export type Note = {
  id: number;
  text: string;
  /** The project's stable id; `null`: everywhere. */
  project: string | null;
  state: NoteState;
  /** The suggestion that should hold already, applied or refused as `inDocs`, and was not followed; `null`: it is about none. */
  about: number | null;
  /** What was made of it. */
  suggestion: number | null;
  madeAt: string;
  /** When it was seen last. */
  seenAt: string;
  /** How often it was seen, over all runs. */
  times: number;
  sessions: string[];
  proof: Proof[];
};

export type NotesParams = { states?: readonly NoteState[]; /** Those of a project; `null`: those for everywhere; absent: all. */ project?: string | null; /** Absent: 200. */ limit?: number };
/** Those seen in the most sessions first. */
export type Notes = { notes: Note[] };
