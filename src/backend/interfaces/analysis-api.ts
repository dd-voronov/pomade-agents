// The methods of the analysis' runs (docs/contracts/analysis.md "Analysis runs"): params are checked here, what they mean is `analysis/runs/`'s.

import { isAbsolute } from "node:path";

import type { JsonValue } from "pomade-kit/protocol";
import { HostError, type ApiHandler } from "pomade-kit/sdk";

import { STREAMS, isStream, type Stream } from "../../shared/analysis.ts";
import { AGENTS_SAID, STEP_MODELS_SAID, areStepModels, isAgentCount, type StepModels } from "../../shared/analysis-models.ts";
import {
  ANALYSIS_ASK_METHOD,
  ANALYSIS_CONTRADICTIONS_METHOD,
  ANALYSIS_END_METHOD,
  ANALYSIS_FAIL_METHOD,
  ANALYSIS_GLANCE_METHOD,
  ANALYSIS_HAND_IN_METHOD,
  ANALYSIS_JOB_METHOD,
  ANALYSIS_LIST_METHOD,
  ANALYSIS_MARK_METHOD,
  ANALYSIS_NEXT_METHOD,
  ANALYSIS_RESULTS_METHOD,
  ANALYSIS_RETRY_METHOD,
  ANALYSIS_SETTLE_METHOD,
  ANALYSIS_START_METHOD,
  ANALYSIS_WORK_METHOD,
  NEXT_WAIT_MAX_MS,
  RUN_LIMIT_SAID,
  SOURCE_KINDS,
  SOURCE_STATES,
  isRecordOfStrings,
  isRunLimit,
  type AskParams,
  type FailParams,
  type MarkParams,
  type NextParams,
  type RunLimit,
  type SettleParams,
  type SourceRef,
  type SourceKind,
  type SourceState,
  type StartRunParams,
} from "../../shared/analysis-runs.ts";
import {
  ANALYSIS_ADD_DOCUMENT_METHOD,
  ANALYSIS_DOCUMENTS_METHOD,
  ANALYSIS_LANGUAGE_METHOD,
  ANALYSIS_SET_DOCUMENT_METHOD,
  LANGUAGE_TYPES,
  type AddDocumentParams,
  type LanguageFindsParams,
  type LanguageType,
  type SetDocumentParams,
} from "../../shared/language.ts";
import { DatabaseOffError } from "../analysis/database.ts";
import { GraphUnusableError } from "../analysis/graph/graph.ts";
import { GraphBusyError } from "../analysis/graph/lock.ts";
import { AnalysisError } from "../analysis/analysis.ts";
import { RunError } from "../analysis/runs/runs.ts";
import type { AnalysisService } from "../analysis/runs/service.ts";

type Params = Record<string, unknown>;

export const NOTE_MAX = 2000;
export const LIST_MAX = 5000;
const CODES = { unknown: "not-found", "not-now": "not-ready", invalid: "invalid-params" } as const;

export const wrong = (problem: string): HostError => new HostError("invalid-params", problem);
export const isObject = (v: unknown): v is Params => typeof v === "object" && v !== null && !Array.isArray(v);

export function paramsOf(raw: unknown): Params {
  if (!isObject(raw)) throw wrong("params must be an object");
  return raw;
}
export function wholeOf(params: Params, key: string, max = Number.MAX_SAFE_INTEGER): number {
  const value = params[key];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > max) throw wrong(`"${key}" must be a whole number from 1${max === Number.MAX_SAFE_INTEGER ? "" : ` to ${max}`}`);
  return value;
}
export function textOf(params: Params, key: string, max = 200): string {
  const value = params[key];
  if (typeof value !== "string" || value.trim() === "" || value.length > max) throw wrong(`"${key}" must be a text of at most ${max} characters`);
  return value.trim();
}
/** How many sources a run takes, under `key`; absent: nothing. */
export function limitOf<K extends string>(params: Params, key: K): Partial<Record<K, RunLimit>> {
  const value = params[key];
  if (value === undefined) return {};
  if (!isRunLimit(value)) throw wrong(`"${key}" must be ${RUN_LIMIT_SAID}`);
  return { [key]: value } as Record<K, RunLimit>;
}
/** The models of steps and the sub-agents at a time; absent: nothing. */
export function agentsOf({ models, agents }: Params): { models?: Partial<StepModels>; agents?: number } {
  if (models !== undefined && !areStepModels(models)) throw wrong(`"models" must be ${STEP_MODELS_SAID}`);
  if (agents !== undefined && !isAgentCount(agents)) throw wrong(`"agents" must be ${AGENTS_SAID}`);
  return { ...(models === undefined ? {} : { models }), ...(agents === undefined ? {} : { agents }) };
}
function sourceOf(value: unknown): SourceRef {
  if (!isObject(value) || !(SOURCE_KINDS as readonly unknown[]).includes(value.kind) || typeof value.id !== "string" || value.id === "") throw wrong(`a source is { "kind": one of ${SOURCE_KINDS.join(", ")}, "id" }`);
  return { kind: value.kind as SourceRef["kind"], id: value.id };
}
export function sourcesOf(params: Params): SourceRef[] {
  if (!Array.isArray(params.sources) || params.sources.length === 0) throw wrong('"sources" must be a list of at least one source');
  return params.sources.map(sourceOf);
}
function streamsOf(params: Params): { streams?: Stream[] } {
  if (params.streams === undefined) return {};
  if (!Array.isArray(params.streams) || params.streams.length === 0 || !params.streams.every(isStream)) throw wrong(`"streams" must be a list of ${STREAMS.join(", ")}`);
  return { streams: params.streams };
}

function startParams(raw: unknown): StartRunParams {
  const params = paramsOf(raw);
  if (params.options !== undefined && !isRecordOfStrings(params.options)) throw wrong('"options" must be an object of texts');
  return {
    ...limitOf(params, "limit"),
    ...(params.sources === undefined ? {} : { sources: sourcesOf(params) }),
    ...streamsOf(params),
    ...agentsOf(params),
    ...(params.options === undefined ? {} : { options: params.options }),
    ...(params.session === undefined ? {} : { session: textOf(params, "session") }),
    ...(params.tabId === undefined ? {} : { tabId: textOf(params, "tabId") }),
  };
}
function nextParams(raw: unknown): NextParams {
  const params = paramsOf(raw);
  const { waitMs } = params;
  if (waitMs !== undefined && (typeof waitMs !== "number" || !(waitMs >= 0 && waitMs <= NEXT_WAIT_MAX_MS))) throw wrong(`"waitMs" must be a number from 0 to ${NEXT_WAIT_MAX_MS}`);
  return { run: wholeOf(params, "run"), ...(waitMs === undefined ? {} : { waitMs }) };
}
function failParams(raw: unknown): FailParams {
  const params = paramsOf(raw);
  const { works } = params;
  if (!Array.isArray(works) || works.length === 0) throw wrong('"works" must be a list of at least one work');
  return { works: [...new Set(works.map((work: unknown) => wholeOf({ works: work }, "works")))], reason: textOf(params, "reason", NOTE_MAX) };
}
export const askParams = (raw: unknown): AskParams => {
  const params = paramsOf(raw);
  return { sources: sourcesOf(params), ...streamsOf(params) };
};
function markParams(raw: unknown): MarkParams {
  const params = paramsOf(raw);
  const { kind, id } = params;
  if (kind !== "knowledge" && kind !== "language" && kind !== "signal") throw wrong('"kind" must be knowledge, language or signal');
  if (typeof params.wrong !== "boolean") throw wrong('"wrong" must be true or false');
  return { kind, id: kind === "signal" ? textOf({ id }, "id") : wholeOf(params, "id"), wrong: params.wrong, ...(params.note === undefined ? {} : { note: textOf(params, "note", NOTE_MAX) }) };
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function dayOf(params: Params, key: string): string {
  const value = params[key];
  if (typeof value !== "string" || !DAY_RE.test(value) || Number.isNaN(Date.parse(value))) throw wrong(`"${key}" must be a day, YYYY-MM-DD`);
  return value;
}
function languageParams(raw: unknown): LanguageFindsParams {
  const params = paramsOf(raw ?? {});
  const { types, kind } = params;
  if (types !== undefined && (!Array.isArray(types) || types.length === 0 || !types.every((type) => (LANGUAGE_TYPES as readonly unknown[]).includes(type)))) throw wrong(`"types" must be a list of ${LANGUAGE_TYPES.join(", ")}`);
  if (kind !== undefined && kind !== "session" && kind !== "document") throw wrong('"kind" must be session or document');
  if (params.wrong !== undefined && typeof params.wrong !== "boolean") throw wrong('"wrong" must be true or false');
  return {
    ...(types === undefined ? {} : { types: types as LanguageType[] }),
    ...(kind === undefined ? {} : { kind }),
    ...Object.fromEntries(["language", "habit", "situation", "project"].flatMap((key) => (params[key] === undefined ? [] : [[key, textOf(params, key)]]))),
    ...Object.fromEntries(["from", "to"].flatMap((key) => (params[key] === undefined ? [] : [[key, dayOf(params, key)]]))),
    ...(params.source === undefined ? {} : { source: sourceOf(params.source) }),
    ...(params.reading === undefined ? {} : { reading: wholeOf(params, "reading") }),
    ...(params.wrong === undefined ? {} : { wrong: params.wrong }),
    ...(params.limit === undefined ? {} : { limit: wholeOf(params, "limit", LIST_MAX) }),
  };
}

/** A name as long as the disk takes. */
const NAME_MAX = 255;
const PATH_MAX = 4096;
const ANSWER_MAX = 300;
/** About 10 MB as base64; the documents' own rules say it better for what is less. */
const CONTENT_MAX = 15 * 1024 * 1024;
const answersOf = (params: Params): { for?: string; situation?: string } => ({ ...(params.for === undefined ? {} : { for: textOf(params, "for", ANSWER_MAX) }), ...(params.situation === undefined ? {} : { situation: textOf(params, "situation", ANSWER_MAX) }) });
function addDocumentParams(raw: unknown): AddDocumentParams {
  const params = paramsOf(raw);
  const { text, base64, path, writtenAt } = params;
  const contents = [text, base64, path].filter((content) => content !== undefined);
  if (contents.length !== 1 || typeof contents[0] !== "string" || contents[0].length > CONTENT_MAX) throw wrong('give one of "text", "base64" and "path"');
  if (base64 !== undefined && !/^[A-Za-z0-9+/]*={0,2}$/.test(base64 as string)) throw wrong('"base64" is not base64');
  if (path === undefined && params.name === undefined) throw wrong('"name" must say what the document is called');
  if (path !== undefined && (!isAbsolute(path as string) || (path as string).length > PATH_MAX || (path as string).includes("\0"))) throw wrong('"path" must be absolute');
  if (writtenAt !== undefined && (typeof writtenAt !== "string" || Number.isNaN(Date.parse(writtenAt)))) throw wrong('"writtenAt" must be a time, ISO 8601');
  return {
    ...(params.name === undefined ? {} : { name: textOf(params, "name", NAME_MAX) }),
    ...(text === undefined ? {} : { text: text as string }),
    ...(base64 === undefined ? {} : { base64: base64 as string }),
    ...(path === undefined ? {} : { path: path as string }),
    ...(writtenAt === undefined ? {} : { writtenAt }),
    ...answersOf(params),
  };
}
function setDocumentParams(raw: unknown): SetDocumentParams {
  const params = paramsOf(raw);
  const taken = Object.fromEntries(["for", "situation"].flatMap((key) => (params[key] === null ? [[key, null]] : [])));
  const answers = { ...answersOf(Object.fromEntries(Object.entries(params).filter(([, value]) => value !== null))), ...taken };
  if (Object.keys(answers).length === 0) throw wrong('give "for", "situation" or both');
  return { name: textOf(params, "name", NAME_MAX), ...answers };
}
function settleParams(raw: unknown): SettleParams {
  const params = paramsOf(raw);
  if (params.both === undefined) return { holds: textOf(params, "holds"), gives: textOf(params, "gives") };
  if (params.holds !== undefined || params.gives !== undefined) throw wrong('"both" goes without "holds" and "gives"');
  const [a, b, ...more] = Array.isArray(params.both) ? (params.both as unknown[]) : [];
  if (typeof a !== "string" || typeof b !== "string" || more.length > 0) throw wrong('"both" must be the ids of two signals');
  if (params.undo !== undefined && typeof params.undo !== "boolean") throw wrong('"undo" must be true or false');
  return { both: [a, b], ...(params.undo === undefined ? {} : { undo: params.undo }) };
}

/** Handlers that ask `from`, `null` when no workspace is open; what it fails with goes out with its code. */
export const answering =
  <From>(from: From | null) =>
  (work: (from: From, raw: unknown) => unknown): ApiHandler =>
    async (raw) => {
      if (from === null) throw new HostError("not-ready", "No workspace is open, so no sessions are analyzed");
      try {
        return (await work(from, raw)) as JsonValue;
      } catch (err) {
        if (err instanceof RunError) throw new HostError(CODES[err.code], err.message);
        if (err instanceof AnalysisError || err instanceof GraphBusyError) throw new HostError("not-ready", err.message);
        if (err instanceof DatabaseOffError || err instanceof GraphUnusableError) throw new HostError("io-error", err.message);
        throw err;
      }
    };

/** `service`: `null` when no workspace is open. */
export function analysisHandlers(service: AnalysisService | null): Record<string, ApiHandler> {
  const answer = answering(service);
  return {
    [ANALYSIS_START_METHOD]: answer((from, raw) => from.start(startParams(raw))),
    [ANALYSIS_NEXT_METHOD]: answer((from, raw) => from.next(nextParams(raw))),
    [ANALYSIS_WORK_METHOD]: answer((from, raw) => from.work(wholeOf(paramsOf(raw), "work"))),
    [ANALYSIS_HAND_IN_METHOD]: answer((from, raw) => {
      const params = paramsOf(raw);
      if (params.result === undefined) throw wrong('"result" is missing');
      return from.handIn({ work: wholeOf(params, "work"), result: params.result as JsonValue, ...(params.skill === undefined ? {} : { skill: textOf(params, "skill") }) });
    }),
    [ANALYSIS_FAIL_METHOD]: answer((from, raw) => from.fail(failParams(raw))),
    [ANALYSIS_END_METHOD]: answer((from, raw) => from.end(wholeOf(paramsOf(raw), "run"))),
    [ANALYSIS_ASK_METHOD]: answer((from, raw) => from.ask(askParams(raw))),
    [ANALYSIS_RETRY_METHOD]: answer((from, raw) => from.retry(askParams(raw))),
    [ANALYSIS_LIST_METHOD]: answer((from, raw) => {
      const params = paramsOf(raw ?? {});
      const { states, kinds } = params;
      if (states !== undefined && (!Array.isArray(states) || !states.every((state) => (SOURCE_STATES as readonly unknown[]).includes(state)))) throw wrong(`"states" must be a list of ${SOURCE_STATES.join(", ")}`);
      if (kinds !== undefined && (!Array.isArray(kinds) || kinds.length === 0 || !kinds.every((kind) => (SOURCE_KINDS as readonly unknown[]).includes(kind)))) throw wrong(`"kinds" must be a list of ${SOURCE_KINDS.join(", ")}`);
      return from.list({ ...(states === undefined ? {} : { states: states as SourceState[] }), ...(kinds === undefined ? {} : { kinds: kinds as SourceKind[] }), ...(params.limit === undefined ? {} : { limit: wholeOf(params, "limit", LIST_MAX) }) });
    }),
    [ANALYSIS_RESULTS_METHOD]: answer((from, raw) => from.results(sourceOf(raw))),
    [ANALYSIS_GLANCE_METHOD]: answer((from, raw) => from.glance(sourceOf(raw))),
    [ANALYSIS_MARK_METHOD]: answer((from, raw) => from.mark(markParams(raw))),
    [ANALYSIS_CONTRADICTIONS_METHOD]: answer((from) => from.contradictions()),
    [ANALYSIS_SETTLE_METHOD]: answer((from, raw) => from.settle(settleParams(raw))),
    [ANALYSIS_JOB_METHOD]: answer((from, raw) => from.job(paramsOf(raw ?? {}).write === true)),
    [ANALYSIS_LANGUAGE_METHOD]: answer((from, raw) => from.languageFinds(languageParams(raw))),
    [ANALYSIS_DOCUMENTS_METHOD]: answer((from) => from.documents()),
    [ANALYSIS_ADD_DOCUMENT_METHOD]: answer((from, raw) => from.addDocument(addDocumentParams(raw))),
    [ANALYSIS_SET_DOCUMENT_METHOD]: answer((from, raw) => from.setDocument(setDocumentParams(raw))),
  };
}
