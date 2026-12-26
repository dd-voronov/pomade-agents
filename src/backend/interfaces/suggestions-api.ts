// The methods of the suggestions (docs/contracts/analysis.md "Suggestions"): params are checked here, what they mean is `analysis/work/`'s.

import type { ApiHandler } from "pomade-kit/sdk";

import {
  NOTES_METHOD,
  NOTE_STATES,
  SUGGESTIONS_FOR_AGENT_METHOD,
  SUGGESTIONS_METHOD,
  SUGGESTION_ACCEPT_METHOD,
  SUGGESTION_APPLY_METHOD,
  SUGGESTION_METHOD,
  SUGGESTION_REFUSE_METHOD,
  SUGGESTION_STATES,
  SUGGESTION_TAKE_BACK_METHOD,
  type NoteState,
  type NotesParams,
  type RefuseParams,
  type SuggestionState,
  type SuggestionsParams,
} from "../../shared/suggestions.ts";
import type { AnalysisService } from "../analysis/runs/service.ts";
import { LIST_MAX, NOTE_MAX, answering, paramsOf, textOf, wholeOf, wrong } from "./analysis-api.ts";

function projectOf(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value === "") throw wrong('"project" must be the id of a project, or null for everywhere');
  return value;
}

function statesOf<T extends string>({ states }: Record<string, unknown>, all: readonly T[]): { states?: T[] } {
  if (states === undefined) return {};
  if (!Array.isArray(states) || !states.every((state) => (all as readonly unknown[]).includes(state))) throw wrong(`"states" must be a list of ${all.join(", ")}`);
  return { states: states as T[] };
}

function notesParams(raw: unknown): NotesParams {
  const params = paramsOf(raw ?? {});
  return { ...statesOf<NoteState>(params, NOTE_STATES), ...(params.project === undefined ? {} : { project: projectOf(params.project) }), ...(params.limit === undefined ? {} : { limit: wholeOf(params, "limit", LIST_MAX) }) };
}

function listParams(raw: unknown): SuggestionsParams {
  const params = paramsOf(raw ?? {});
  return {
    ...statesOf<SuggestionState>(params, SUGGESTION_STATES),
    ...(params.project === undefined ? {} : { project: projectOf(params.project) }),
    ...(params.session === undefined ? {} : { session: textOf(params, "session") }),
    ...(params.limit === undefined ? {} : { limit: wholeOf(params, "limit", LIST_MAX) }),
  };
}

function refuseParams(raw: unknown): RefuseParams {
  const params = paramsOf(raw);
  if (params.inDocs !== undefined && typeof params.inDocs !== "boolean") throw wrong('"inDocs" must be true or false');
  return { id: wholeOf(params, "id"), ...(params.reason === undefined ? {} : { reason: textOf(params, "reason", NOTE_MAX) }), ...(params.inDocs === undefined ? {} : { inDocs: params.inDocs }) };
}

/** `service`: `null` when no workspace is open. */
export function suggestionHandlers(service: AnalysisService | null): Record<string, ApiHandler> {
  const answer = answering(service);
  const idOf = (raw: unknown): number => wholeOf(paramsOf(raw), "id");
  return {
    [SUGGESTIONS_METHOD]: answer((from, raw) => from.suggestions(listParams(raw))),
    [SUGGESTION_METHOD]: answer((from, raw) => from.suggestion(idOf(raw))),
    [SUGGESTION_ACCEPT_METHOD]: answer((from, raw) => {
      const params = paramsOf(raw);
      return from.accept({ id: idOf(raw), ...(params.text === undefined ? {} : { text: textOf(params, "text", NOTE_MAX) }) });
    }),
    [SUGGESTION_REFUSE_METHOD]: answer((from, raw) => from.refuse(refuseParams(raw))),
    [SUGGESTION_APPLY_METHOD]: answer((from, raw) => from.apply(idOf(raw))),
    [SUGGESTION_TAKE_BACK_METHOD]: answer((from, raw) => from.takeBack(idOf(raw))),
    [SUGGESTIONS_FOR_AGENT_METHOD]: answer((from, raw) => {
      const params = paramsOf(raw);
      if (params.project === undefined) throw wrong('"project" must be the id of a project, or null for everywhere');
      return from.forAgent(projectOf(params.project));
    }),
    [NOTES_METHOD]: answer((from, raw) => from.notes(notesParams(raw))),
  };
}
