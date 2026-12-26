// The methods that look through the knowledge graph (docs/contracts/knowledge-graph.md "Looking through the knowledge graph"): params are checked here, the answers are
// `analysis/graph/page.ts`'s.

import type { JsonValue } from "pomade-kit/protocol";
import { HostError, type ApiHandler } from "pomade-kit/sdk";

import { GRAPH_LATELY_METHOD, GRAPH_NODE_METHOD, GRAPH_SEARCH_METHOD, LATELY_GROUPS, VERDICTS, type GraphLatelyParams, type GraphNodeParams, type GraphSearchParams, type LatelyGroups, type Outcome } from "../../shared/graph-page.ts";
import { PageMarkError, type GraphReads } from "../analysis/graph/page.ts";
import { isDate } from "../analysis/graph/shape.ts";

type Params = Record<string, unknown>;

const TEXT_MAX = 500;
const LATELY_MAX = 200;
const LATELY_GROUPS_MAX = 50;
const SEARCH_MAX = 200;
const NEIGHBOURS_MAX = 50;

const wrong = (problem: string): HostError => new HostError("invalid-params", problem);

function paramsOf(raw: unknown): Params {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw wrong("params must be an object");
  return raw as Params;
}
/** `{ [key]: … }` when it is given and right, `{}` when it is absent. */
function given<K extends string, T>(params: Params, key: K, is: (value: unknown) => value is T, what: string): Partial<Record<K, T>> {
  const value = params[key];
  if (value === undefined) return {};
  if (!is(value)) throw wrong(`"${key}" must be ${what}`);
  return { [key]: value } as Partial<Record<K, T>>;
}

const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && v.length <= TEXT_MAX;
const isAnyText = (v: unknown): v is string => typeof v === "string" && v.length <= TEXT_MAX;
const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every(isText);
const isFlag = (v: unknown): v is boolean => typeof v === "boolean";
const isGroups = (v: unknown): v is LatelyGroups => (LATELY_GROUPS as readonly unknown[]).includes(v);
const isVerdict = (v: unknown): v is Outcome["verdict"] => (VERDICTS as readonly unknown[]).includes(v);
const isDisputed = (v: unknown): v is boolean | "only" => isFlag(v) || v === "only";
const isOrder = (v: unknown): v is "changed" => v === "changed";
const isDay = (v: unknown): v is string => isDate(v) && v.length === 10;

const textIn = <K extends string>(params: Params, key: K): Partial<Record<K, string>> => given(params, key, isText, `a text of at most ${TEXT_MAX} characters`);
const flagIn = <K extends string>(params: Params, key: K): Partial<Record<K, boolean>> => given(params, key, isFlag, "true or false");
const dayIn = <K extends string>(params: Params, key: K): Partial<Record<K, string>> => given(params, key, isDay, "a day, YYYY-MM-DD");
const limitIn = (params: Params, max: number): { limit?: number } =>
  given(params, "limit", (v): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 1 && v <= max, `a whole number from 1 to ${max}`);

function latelyParams(raw: unknown): GraphLatelyParams {
  const params = paramsOf(raw ?? {});
  const { by } = given(params, "by", isGroups, `one of ${LATELY_GROUPS.join(", ")}`);
  if (by !== undefined && params.group !== undefined) throw wrong('"group" goes without "by"');
  return { ...(by === undefined ? {} : { by }), ...textIn(params, "group"), ...flagIn(params, "orphans"), ...textIn(params, "after"), ...limitIn(params, by === undefined ? LATELY_MAX : LATELY_GROUPS_MAX) };
}
function searchParams(raw: unknown): GraphSearchParams {
  const params = paramsOf(raw ?? {});
  return {
    // An empty field is no search for words.
    ...given(params, "text", isAnyText, `a text of at most ${TEXT_MAX} characters`),
    ...textIn(params, "topic"),
    ...textIn(params, "session"),
    ...textIn(params, "sessionName"),
    ...given(params, "outcome", isVerdict, `one of ${VERDICTS.join(", ")}`),
    ...textIn(params, "project"),
    ...given(params, "types", isTexts, "a list of at least one type"),
    ...dayIn(params, "from"),
    ...dayIn(params, "to"),
    ...flagIn(params, "replaced"),
    ...given(params, "disputed", isDisputed, 'true, false or "only"'),
    ...flagIn(params, "undated"),
    ...flagIn(params, "orphans"),
    ...given(params, "order", isOrder, '"changed"'),
    ...given(params, "by", isGroups, `one of ${LATELY_GROUPS.join(", ")}`),
    ...textIn(params, "after"),
    ...limitIn(params, SEARCH_MAX),
  };
}
function nodeParams(raw: unknown): GraphNodeParams {
  const params = paramsOf(raw);
  const { id } = textIn(params, "id");
  if (id === undefined) throw wrong('"id" is missing');
  return { id, ...limitIn(params, NEIGHBOURS_MAX) };
}

export function graphHandlers(reads: Pick<GraphReads, "lately" | "search" | "node">): Record<string, ApiHandler> {
  const answer =
    (work: (raw: unknown) => Promise<JsonValue>): ApiHandler =>
    async (raw) => {
      try {
        return await work(raw);
      } catch (err) {
        if (err instanceof PageMarkError) throw wrong(err.message);
        throw err;
      }
    };
  return {
    [GRAPH_LATELY_METHOD]: answer((raw) => reads.lately(latelyParams(raw))),
    [GRAPH_SEARCH_METHOD]: answer((raw) => reads.search(searchParams(raw))),
    [GRAPH_NODE_METHOD]: answer((raw) => reads.node(nodeParams(raw))),
  };
}
