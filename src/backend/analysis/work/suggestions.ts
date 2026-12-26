// The suggestions in the database: what there is of them, and what the user made of each. A suggestion's state is that of its last step that was not
// taken back, so every step and every change of mind stays there with its date.

import type { DatabaseSync } from "node:sqlite";

import type { AcceptParams, ForAgent, Proof, RefuseParams, Strength, Suggestion, SuggestionState, SuggestionStep, SuggestionTold, Suggestions, SuggestionsParams } from "../../../shared/suggestions.ts";
import type { Aim } from "../../../shared/analysis-starting.ts";
import { SUGGESTION_STATES } from "../../../shared/suggestions.ts";
import { inTransaction, type AnalysisDatabase } from "../database.ts";
import { parsed, row, rows, run as execute, text } from "../runs/rows.ts";
import { RunError } from "../runs/runs.ts";
import { textForAgent } from "./for-agent.ts";
import { groupBy } from "./group-by.ts";

const LIST_MAX = 200;

/** One as an agent hands it in, checked. */
export interface Suggested {
  title: string;
  text: string;
  why: string;
  project: string | null;
  strength: Strength;
  proof: Proof[];
  unlike: { id: number; because: string }[];
}

export function keepSuggestion(db: DatabaseSync, { title, text: rule, why, project, strength, proof, unlike }: Suggested, optimisedFor: Aim, work: number, now: Date): number {
  return execute(
    db,
    "INSERT INTO suggestions (title, text, why, project, strength, optimised_for, proof, unlike, work, made_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    title, rule, why, project, strength, optimisedFor, JSON.stringify(proof), JSON.stringify(unlike), work, now.toISOString(),
  ).id;
}

type Row = Record<string, unknown>;
const stepOf = (r: Row): SuggestionStep => ({ state: r.state as SuggestionStep["state"], at: String(r.at), text: text(r.text), reason: text(r.reason), inDocs: r.in_docs === 1, takenBackAt: text(r.taken_back_at) });

/** `added`: the proof of the runs after the one that made it. */
const wholeOf = (r: Row, steps: SuggestionStep[], added: readonly Row[]): Suggestion => {
  const live = steps.filter(({ takenBackAt }) => takenBackAt === null);
  const last = live.at(-1);
  const proof = [r, ...added].flatMap((one) => parsed<Proof[]>(one.proof) ?? []);
  return {
    id: Number(r.id),
    title: String(r.title),
    text: String(r.text),
    ownText: live.findLast(({ state }) => state === "accepted")?.text ?? null,
    project: text(r.project),
    strength: r.strength as Strength,
    optimisedFor: r.optimised_for as Aim,
    state: r.state as SuggestionState,
    madeAt: String(r.made_at),
    since: last?.at ?? String(r.made_at),
    refused: last?.state === "refused" ? { reason: last.reason, inDocs: last.inDocs } : null,
    sessions: [...new Set(proof.map(({ session }) => session))],
    why: String(r.why),
    proof,
    unlike: parsed<Suggestion["unlike"]>(r.unlike) ?? [],
    steps,
    run: r.run === null ? null : Number(r.run),
    skill: text(r.skill),
  };
};

/** Every suggestion, the oldest first. */
export function allSuggestions(db: DatabaseSync): Suggestion[] {
  const steps = groupBy(rows(db, "SELECT * FROM suggestion_steps ORDER BY id"), (r) => Number(r.suggestion));
  const added = groupBy(rows(db, "SELECT * FROM sightings WHERE suggestion IS NOT NULL ORDER BY id"), (r) => Number(r.suggestion));
  return rows(db, "SELECT s.*, w.run, w.skill FROM suggestions s LEFT JOIN work w ON w.id = s.work ORDER BY s.id").map((r) => wholeOf(r, (steps.get(Number(r.id)) ?? []).map(stepOf), added.get(Number(r.id)) ?? []));
}
export function suggestionIn(db: DatabaseSync, id: number): Suggestion {
  const found = row(db, "SELECT s.*, w.run, w.skill FROM suggestions s LEFT JOIN work w ON w.id = s.work WHERE s.id = ?", id);
  if (found === undefined) throw new RunError("unknown", `There is no suggestion ${id}`);
  return wholeOf(found, rows(db, "SELECT * FROM suggestion_steps WHERE suggestion = ? ORDER BY id", id).map(stepOf), rows(db, "SELECT * FROM sightings WHERE suggestion = ? ORDER BY id", id));
}

/** One as a list has it. */
export function toldOf({ id, title, text: rule, ownText, project, strength, optimisedFor, state, madeAt, since, refused, sessions }: Suggestion): SuggestionTold {
  return { id, title, text: rule, ownText, project, strength, optimisedFor, state, madeAt, since, refused, sessions };
}
/** Those with a proof from a session. */
export const suggestionsOf = (db: DatabaseSync, session: string): SuggestionTold[] => allSuggestions(db).filter(({ sessions }) => sessions.includes(session)).map(toldOf);

export interface SuggestionStore {
  list(params: SuggestionsParams): Pick<Suggestions, "suggestions" | "totals">;
  get(id: number): Suggestion;
  accept(params: AcceptParams): Suggestion;
  refuse(params: RefuseParams): Suggestion;
  apply(id: number): Suggestion;
  /** Undo the last step. */
  takeBack(id: number): Suggestion;
  forAgent(project: string | null): ForAgent;
}

export interface SuggestionStoreOptions {
  database: AnalysisDatabase;
  /** What to call a project. */
  projectName: (id: string) => string;
  /** The project of a session; `null`: the session is not known any more. */
  projectOf: (session: string) => string | null;
  /** What to call a session. */
  sessionName: (id: string) => string | null;
  changed: () => void;
  now: () => Date;
}

export function suggestionStore({ database, projectName, projectOf, sessionName, changed, now }: SuggestionStoreOptions): SuggestionStore {
  /** Take one a step on: `make` gives the step, `null` when it is there already. */
  const step = (id: number, make: (now: Suggestion) => Pick<SuggestionStep, "state"> & Partial<SuggestionStep> | null): Suggestion => {
    const [after, made] = database.use((db) =>
      inTransaction(db, () => {
        const found = suggestionIn(db, id);
        const next = make(found);
        if (next === null) return [found, false] as const;
        execute(db, "INSERT INTO suggestion_steps (suggestion, state, text, reason, in_docs, at) VALUES (?, ?, ?, ?, ?, ?)", id, next.state, next.text ?? null, next.reason ?? null, Number(next.inDocs ?? false), now().toISOString());
        execute(db, "UPDATE suggestions SET state = ? WHERE id = ?", next.state, id);
        return [suggestionIn(db, id), true] as const;
      }),
    );
    if (made) changed();
    return after;
  };
  const from = ({ id, state }: Suggestion, allowed: readonly SuggestionState[], what: string): void => {
    if (!allowed.includes(state)) throw new RunError("not-now", `Suggestion ${id} is ${state}, so it cannot be ${what}${state === "new" ? "" : "; take that back first"}`);
  };

  const foundIn = ({ sessions, project }: Suggestion): string[] => {
    const known = sessions.map(projectOf).filter((id) => id !== null);
    return [...new Set(known.length === 0 && project !== null ? [project] : known)].map(projectName);
  };

  return {
    list({ states, project, session, limit = LIST_MAX }) {
      const all = database.use(allSuggestions).filter((one) => (project === undefined || one.project === project) && (session === undefined || one.sessions.includes(session)));
      const totals = Object.fromEntries(SUGGESTION_STATES.map((state) => [state, all.filter((one) => one.state === state).length])) as Suggestions["totals"];
      return { suggestions: all.filter(({ state }) => states === undefined || states.includes(state)).reverse().slice(0, limit).map(toldOf), totals };
    },
    get: (id) => database.use((db) => suggestionIn(db, id)),
    accept: ({ id, text: own }) =>
      step(id, (found) => {
        from(found, ["new", "accepted"], "accepted");
        const wording = own === undefined || own === found.text ? null : own;
        if (found.state === "accepted" && (own === undefined || wording === found.ownText)) return null;
        return { state: "accepted", text: wording };
      }),
    refuse: ({ id, reason = null, inDocs = false }) =>
      step(id, (found) => {
        from(found, ["new", "accepted", "refused"], "refused");
        if (found.refused?.reason === reason && found.refused.inDocs === inDocs) return null;
        return { state: "refused", reason, inDocs };
      }),
    apply: (id) =>
      step(id, (found) => {
        from(found, ["accepted", "applied"], "applied");
        return found.state === "applied" ? null : { state: "applied" };
      }),
    takeBack(id) {
      const after = database.use((db) =>
        inTransaction(db, () => {
          const last = row(db, "SELECT id FROM suggestion_steps WHERE suggestion = ? AND taken_back_at IS NULL ORDER BY id DESC LIMIT 1", suggestionIn(db, id).id);
          if (last === undefined) throw new RunError("not-now", `Suggestion ${id} is new: there is nothing to take back`);
          execute(db, "UPDATE suggestion_steps SET taken_back_at = ? WHERE id = ?", now().toISOString(), Number(last.id));
          execute(db, "UPDATE suggestions SET state = coalesce((SELECT state FROM suggestion_steps WHERE suggestion = ?1 AND taken_back_at IS NULL ORDER BY id DESC LIMIT 1), 'new') WHERE id = ?1", id);
          return suggestionIn(db, id);
        }),
      );
      changed();
      return after;
    },
    forAgent(project) {
      const all = database.use(allSuggestions).filter((one) => one.project === project && one.state === "accepted");
      return { project, ids: all.map(({ id }) => id), text: textForAgent(all, { sessionName, foundIn }) };
    },
  };
}
