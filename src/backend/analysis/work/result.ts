// What an agent hands in after it looked at the sessions of a project: suggestions, notes, and more proof of what earlier runs left. It is taken
// whole or not at all, and every problem is told at once.
//
// - **The proof is checked** (`proof.ts`), and `strong` is what it claims to be.
// - **Nothing comes twice:** what is there gets more proof in place of another one of its kind.
// - **What the user decided on stays as it is.** Only a new suggestion gets more proof. One that should hold already, applied or refused because the documents
//   say it, and is not followed is a note about it.

import type { DatabaseSync } from "node:sqlite";

import type { JsonValue } from "pomade-kit/protocol";

import type { Aim } from "../../../shared/analysis-starting.ts";
import { STRENGTHS, type Note, type Proof, type Strength, type Suggestion } from "../../../shared/suggestions.ts";
import { isObject } from "../graph/shape.ts";
import { rows } from "../runs/rows.ts";
import { NEAR, isSame, likeness } from "./likeness.ts";
import { closeNote, keepNote, seenAgain, type Noted } from "./notes.ts";
import { isSameProof, onlyKeys, proofReader, type ProofOptions } from "./proof.ts";
import { keepSuggestion, type Suggested } from "./suggestions.ts";

/** Few and strong: more than this at one go is no choice. */
export const SUGGESTIONS_MOST = 5;
/** A weak sign is easily seen; the likeliest are enough. */
export const NOTES_MOST = 5;
const ADDED_MOST = 10;
const MOST = { title: 100, text: 700, why: 900, because: 300, note: 300, noteProof: 5 } as const;

const RESULT_KEYS = ["suggestions", "notes", "add"];
const SUGGESTION_KEYS = ["title", "text", "why", "for", "strength", "proof", "unlike", "note"];
const NOTE_KEYS = ["text", "for", "about", "proof"];
const ADD_KEYS = ["note", "suggestion", "strength", "proof"];
const FOR = ["project", "everywhere"];

export interface ResultOptions extends ProofOptions {
  project: string;
  /** All there are, whatever became of them. */
  earlier: readonly Suggestion[];
  notes: readonly Note[];
}

export type CheckedResult =
  | { ok: false; problems: string[] }
  | { ok: true; told: Record<string, JsonValue>; keep: (db: DatabaseSync, at: { aim: Aim; work: number; now: Date }) => void };

export async function checkedResult(result: unknown, { project, earlier, notes, ...sessions }: ResultOptions): Promise<CheckedResult> {
  const problems: string[] = [];
  const isList = (value: unknown): boolean => value === undefined || Array.isArray(value);
  if (!isObject(result) || !Array.isArray(result.suggestions) || !isList(result.notes) || !isList(result.add))
    return { ok: false, problems: ['The result is {"suggestions": [...], "notes": [...], "add": [...]}; with nothing worth it a list is empty'] };
  onlyKeys(result, RESULT_KEYS, "The result", problems);
  const listOf = (key: "suggestions" | "notes" | "add", most: number): unknown[] => {
    const all = (result[key] ?? []) as unknown[];
    if (all.length > most) problems.push(`There are ${all.length} in ${key}, and at most ${most} are taken: keep the strongest`);
    return all;
  };

  const proofOf = proofReader(sessions, problems);
  const isHere = (its: string | null): boolean => its === null || its === project;
  const open = notes.filter((one) => one.state !== "suggested" && isHere(one.project));
  /** The open note `value` names. */
  const noteOf = (value: unknown, at: string): Note | null => {
    const found = open.find(({ id }) => id === value) ?? null;
    if (found === null) problems.push(`${at} names the note ${JSON.stringify(value)}, and there is no open one of that number for this project or for everywhere`);
    return found;
  };
  const wording = (value: unknown, key: string, most: number, at: string): string => {
    if (typeof value === "string" && value.trim() !== "" && value.trim().length <= most) return value.trim();
    problems.push(`${at} needs ${key}, a text of at most ${most} characters`);
    return "";
  };
  const placeOf = (value: unknown, at: string): string | null => {
    if (typeof value !== "string" || !FOR.includes(value)) problems.push(`${at} needs for, one of ${FOR.join(", ")}`);
    return value === "everywhere" ? null : project;
  };
  /** Of the proof of something there is, only what is new counts. */
  const newProof = (proof: readonly Proof[], there: readonly Proof[], at: string): void => {
    for (const [i, one] of proof.entries()) if (there.some((other) => isSameProof(one, other))) problems.push(`${at}.proof[${i}] is there already: only what was not proven yet counts`);
  };

  const used = new Set<string>();
  const once = (what: "note" | "suggestion", id: number, at: string): void => {
    if (used.has(`${what} ${id}`)) problems.push(`${at} names ${what} ${id} once more: put all of it into one`);
    used.add(`${what} ${id}`);
  };

  const suggested: { one: Suggested; note: number | null }[] = [];
  for (const [i, value] of listOf("suggestions", SUGGESTIONS_MOST).entries()) {
    const at = `suggestions[${i}]`;
    if (!isObject(value)) {
      problems.push(`${at} is not an object`);
      continue;
    }
    onlyKeys(value, SUGGESTION_KEYS, at, problems);
    const strength = strengthIn(value.strength, at, problems);
    const one: Suggested = { title: wording(value.title, "title", MOST.title, at), text: wording(value.text, "text", MOST.text, at), why: wording(value.why, "why", MOST.why, at), project: placeOf(value.for, at), strength: strength ?? "weak", proof: [], unlike: [] };
    const before = problems.length;
    one.proof = await proofOf(value.proof, at);
    const note = value.note === undefined ? null : noteOf(value.note, at);
    if (note !== null) {
      once("note", note.id, at);
      one.proof = [...one.proof, ...note.proof.filter((other) => !one.proof.some((own) => isSameProof(own, other)))];
    }
    if (problems.length === before) problems.push(...strengthProblems(one, at));

    if (value.unlike !== undefined && !Array.isArray(value.unlike)) problems.push(`${at} has unlike: it is a list of {"id", "because"}`);
    for (const [j, given] of (Array.isArray(value.unlike) ? (value.unlike as unknown[]) : []).entries()) {
      if (isObject(given) && earlier.some(({ id }) => id === given.id) && typeof given.because === "string" && given.because.trim() !== "" && given.because.length <= MOST.because) one.unlike.push({ id: given.id as number, because: given.because.trim() });
      else problems.push(`${at}.unlike[${j}] needs id, an earlier suggestion, and because, what makes this one another, in at most ${MOST.because} characters`);
    }
    problems.push(...repeated(one, earlier, at));
    for (const [j, other] of suggested.entries()) if (isNear(one.text, other.one.text)) problems.push(`${at} says much the same as suggestions[${j}]: make one of the two`);
    suggested.push({ one, note: note?.id ?? null });
  }

  const noted: Noted[] = [];
  for (const [i, value] of listOf("notes", NOTES_MOST).entries()) {
    const at = `notes[${i}]`;
    if (!isObject(value)) {
      problems.push(`${at} is not an object`);
      continue;
    }
    onlyKeys(value, NOTE_KEYS, at, problems);
    const one: Noted = { text: wording(value.text, "text", MOST.note, at), project: placeOf(value.for, at), about: null, proof: await proofOf(value.proof, at) };
    if (one.proof.length > MOST.noteProof) problems.push(`${at} has ${one.proof.length} proofs, and at most ${MOST.noteProof} are taken`);
    if (value.about !== undefined) {
      const about = earlier.find(({ id }) => id === value.about);
      if (about !== undefined && holds(about)) one.about = about.id;
      else problems.push(`${at} has about: it is the id of an earlier suggestion that is applied, or refused as already in the docs${about === undefined ? "" : `, and ${about.id} is ${about.state}`}`);
    }
    const there = open.find((other) => (one.about !== null && other.about === one.about) || isNear(one.text, other.text));
    if (there !== undefined) problems.push(`${at} is much like note ${there.id} (${JSON.stringify(there.text)}): put its proof into add, or word it so that one can tell them apart`);
    for (const [j, other] of noted.entries()) if (isNear(one.text, other.text)) problems.push(`${at} says much the same as notes[${j}]: make one of the two`);
    const told = one.about === null ? earlier.find((other) => isHere(other.project) && likeEarlier(one.text, other) >= NEAR) : undefined;
    if (told !== undefined) problems.push(`${at} is much like suggestion ${told.id} (${JSON.stringify(earlierTold(told))}): ${insteadOf(told)}, or word it so that one can tell them apart`);
    noted.push(one);
  }

  const added: { note: number | null; suggestion: number | null; strength: Strength | null; proof: Proof[] }[] = [];
  for (const [i, value] of listOf("add", ADDED_MOST).entries()) {
    const at = `add[${i}]`;
    if (!isObject(value)) {
      problems.push(`${at} is not an object`);
      continue;
    }
    onlyKeys(value, ADD_KEYS, at, problems);
    const proof = await proofOf(value.proof, at);
    if (proof.length > MOST.noteProof) problems.push(`${at} has ${proof.length} proofs, and at most ${MOST.noteProof} are taken`);
    if ((value.note === undefined) === (value.suggestion === undefined)) {
      problems.push(`${at} names either a note or a suggestion, by its number`);
      continue;
    }
    if (value.note !== undefined) {
      if (value.strength !== undefined) problems.push(`${at} has strength, and a note has none`);
      const note = noteOf(value.note, at);
      if (note === null) continue;
      once("note", note.id, at);
      newProof(proof, note.proof, at);
      added.push({ note: note.id, suggestion: null, strength: null, proof });
      continue;
    }
    const suggestion = earlier.find(({ id, project: its }) => id === value.suggestion && isHere(its));
    if (suggestion === undefined) {
      problems.push(`${at} names the suggestion ${JSON.stringify(value.suggestion)}, and there is none of that number for this project or for everywhere`);
      continue;
    }
    once("suggestion", suggestion.id, at);
    if (suggestion.state !== "new") problems.push(`${at} names suggestion ${suggestion.id}, which is ${suggestion.state}: only a new one gets more proof${holds(suggestion) ? `. ${ABOUT_IT}` : ""}`);
    newProof(proof, suggestion.proof, at);
    const strength = value.strength === undefined ? null : strengthIn(value.strength, at, problems);
    if (strength !== null) {
      if (STRENGTHS.indexOf(strength) >= STRENGTHS.indexOf(suggestion.strength)) problems.push(`${at} has the strength ${strength}, and suggestion ${suggestion.id} is ${suggestion.strength} already: leave it out`);
      problems.push(...strengthProblems({ strength, proof: [...suggestion.proof, ...proof] }, at));
    }
    added.push({ note: null, suggestion: suggestion.id, strength, proof });
  }

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    told: { suggestions: suggested.length, notes: noted.length, added: added.length },
    keep(db, { aim, work, now }) {
      for (const { one, note } of suggested) {
        const id = keepSuggestion(db, one, aim, work, now);
        if (note !== null) closeNote(db, note, id);
      }
      for (const one of noted) keepNote(db, one, { work, now });
      // The user may have decided on one while its proof was looked at.
      const fresh = new Set(rows(db, "SELECT id FROM suggestions WHERE state = 'new'").map(({ id }) => Number(id)));
      for (const { note, suggestion, strength, proof } of added) {
        if (note !== null) seenAgain(db, { note }, { proof, work, now });
        else if (suggestion !== null && fresh.has(suggestion)) seenAgain(db, { suggestion, strength }, { proof, work, now });
      }
    },
  };
}

/** Whether a suggestion should be followed already: it is in effect, or the user's documents say it. */
const holds = ({ state, refused }: Suggestion): boolean => state === "applied" || refused?.inDocs === true;
const ABOUT_IT = "If it was not followed, hand in a note with it in about";

/** What to do in place of a note much like a suggestion. */
function insteadOf(told: Suggestion): string {
  if (holds(told)) return "if it was not followed, name it in about";
  if (told.state === "new") return "put its proof into add";
  return told.state === "accepted" ? "leave it out, the user is about to apply it" : "leave it out, the user does not want it";
}

const isNear = (a: string, b: string): boolean => isSame(a, b) || likeness(a, b) >= NEAR;

function strengthIn(value: unknown, at: string, problems: string[]): Strength | null {
  const strength = STRENGTHS.find((one) => one === value) ?? null;
  if (strength === null) problems.push(`${at} needs strength, one of ${STRENGTHS.join(", ")}`);
  return strength;
}

/** What of a strength the app can hold to its definition. */
function strengthProblems({ strength, proof }: Pick<Suggested, "strength" | "proof">, at: string): string[] {
  if (strength !== "strong" || new Set(proof.map(({ session }) => session)).size > 1 || proof.some((one) => one.kind === "quote" && one.by === "user")) return [];
  return [`${at} is strong: that takes the user's own words, or proof from two sessions at least. It has neither, so it is fair or weak`];
}

/** How alike a text is to an earlier suggestion, by the wording the user knows it in. */
export const likeEarlier = (text: string, { text: rule, ownText }: Suggestion): number => Math.max(likeness(text, rule), ownText === null ? 0 : likeness(text, ownText));

/** An earlier suggestion for the agent; of one that can get more proof, how strong it is and which sessions prove it. */
export function earlierTold({ id, title, text, ownText, project, state, refused, strength, sessions }: Suggestion): Record<string, JsonValue> {
  return {
    id, title, text: ownText ?? text, project, state,
    ...(state === "new" ? { strength, sessions } : {}),
    ...(refused === null ? {} : { refused: refused.inDocs ? `already in the docs${refused.reason === null ? "" : `; ${refused.reason}`}` : (refused.reason ?? "the user gave no reason") }),
  };
}

/** Why a suggestion must not come in as it is: it was made before, or is so near to one that it has to be told from it. */
function repeated(one: Suggested, earlier: readonly Suggestion[], at: string): string[] {
  return earlier.flatMap((other) => {
    const told = `suggestion ${other.id} (${JSON.stringify(earlierTold(other))})`;
    const sameScope = other.project === null || other.project === one.project;
    const instead = other.state === "new" ? "put its proof into add" : holds(other) ? "leave it out, and if it was not followed, hand in a note with it in about" : "leave it out";
    if (sameScope && (isSame(one.text, other.text) || (other.ownText !== null && isSame(one.text, other.ownText)))) return [`${at} is ${told} again: ${instead}`];
    if (likeEarlier(one.text, other) < NEAR || one.unlike.some(({ id }) => id === other.id)) return [];
    return [`${at} is much like ${told}. If it says the same, ${instead}; if not, add "unlike": [{"id": ${other.id}, "because": "<what makes it another>"}]`];
  });
}
