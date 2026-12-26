// Whether an answer of the analysis' methods is well formed, for those who ask through the broker (docs/contracts/analysis.md "Analysis runs",
// "Starting an analysis", "Language", "Suggestions", docs/contracts/knowledge-graph.md "Looking through the knowledge graph"). What a screen takes apart is looked at:
// lists, the objects in them, the words that name a state; not every text in them.

import type { AnalysisGlance, AnalysisList, AnalysisResults, Asked, Contradictions, Marked, Settled } from "./analysis-runs.ts";
import type { Leads } from "./analysis-leads.ts";
import { MODEL_STEPS } from "./analysis-models.ts";
import type { AnalysisSchedule, RunNowAnswer } from "./analysis-starting.ts";
import type { GraphFound, GraphLately, GraphNodeAnswer } from "./graph-page.ts";
import type { AddDocumentResult, DocumentTold, DocumentsTold, LanguageSettings } from "./language.ts";
import type { ForAgent, Suggestion, Suggestions } from "./suggestions.ts";

type Shape = Record<string, unknown>;
type Check = (v: unknown) => boolean;

const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const isText: Check = (v) => typeof v === "string";
const isNumber: Check = (v) => typeof v === "number";
const isFlag: Check = (v) => typeof v === "boolean";
const or = (is: Check): Check => (v) => v === null || is(v);
const all = (is: Check): Check => (v) => Array.isArray(v) && v.every(is);
const each = (is: Check): Check => (v) => isObject(v) && Object.values(v).every(is);
/** An object that has each of `keys`, as its check wants it. */
const has = (keys: Record<string, Check>): Check => (v) => isObject(v) && Object.entries(keys).every(([key, is]) => is(v[key]));

const isSource = has({ kind: isText, id: isText });
const isRun = has({ run: isNumber, streams: all(isText), startedAt: isText, endedAt: or(isText), sources: each(isNumber), steps: isObject });
const isItem = has({ source: isSource, title: or(isText), project: or(isText), state: isText, at: or(isText), streams: all(has({ stream: isText, state: isText, counts: each(isNumber) })) });
const isLeft = all(has({ stream: isText, why: isText }));
const areAsked = all(has({ source: isSource, asked: all(isText), why: or(isText) }));

export const isAsked = (v: unknown): v is Asked => has({ sources: areAsked })(v);

export const isAnalysisList = (v: unknown): v is AnalysisList =>
  has({ totals: each(isNumber), lastRun: or(isRun), running: all(isRun), next: has({ sessions: or(isText), work: or(isText) }), items: all(isItem), since: isText, skillNotes: all(isText) })(v);

const isFind = has({ id: isNumber, type: isText, quote: isText, mark: or(isObject) });
const isTold = has({ id: isNumber, title: isText, text: isText, ownText: or(isText), project: or(isText), strength: isText, state: isText, since: isText, sessions: all(isText) });

export const isAnalysisResults = (v: unknown): v is AnalysisResults =>
  has({
    item: isItem,
    facts: or(isObject),
    readings: all(has({ stream: isText, number: isNumber })),
    shown: each(isNumber),
    knowledge: all((find) => isFind(find) && has({ refused: all(isText), graph: or(has({ recurrence: isNumber, status: isText, other: or(has({ id: isText, text: isText })), open: isFlag })) })(find)),
    language: all(isFind),
    suggestions: all(isTold),
    steps: all(has({ work: isNumber, stream: isText, step: isText, state: isText })),
  })(v);

export const isAnalysisGlance = (v: unknown): v is AnalysisGlance =>
  has({ item: or(isItem), gave: has({ pieces: isNumber, language: isNumber, suggestions: isNumber, notes: isNumber }), failedAt: or(isText), left: isLeft, since: isText, next: or(isText) })(v);

export const isMarked = (v: unknown): v is Marked => has({ mark: or(isObject), signal: or(isText), status: or(isText) })(v);

const isSignalTold = has({ id: isText, type: isText, text: isText, sessions: all(isObject) });
export const isContradictions = (v: unknown): v is Contradictions => has({ pairs: all((pair) => Array.isArray(pair) && pair.length === 2 && pair.every(isSignalTold)) })(v);
export const isSettled = (v: unknown): v is Settled => has({ wrote: isFlag })(v);

const isJob = has({ path: isText, exists: isFlag, problem: or(isText), on: isFlag, schedule: or(isObject), words: isText, next: or(isText) });
export const isAnalysisSchedule = (v: unknown): v is AnalysisSchedule =>
  has({ noRunner: or(isText), sessions: isJob, sessionsPerRun: (limit) => isNumber(limit) || limit === "all", work: isJob, aim: isText, models: (models) => has(Object.fromEntries(MODEL_STEPS.map((step) => [step, isText])))(models), agents: isNumber, off: or(isText) })(v);

export const isRunNowAnswer = (v: unknown): v is RunNowAnswer => has({ lead: isText, launch: isObject, left: isLeft, sources: areAsked })(v);

export const isLeads = (v: unknown): v is Leads =>
  has({ leads: all(has({ lead: isText, app: isText, what: isText, run: or(isNumber), session: or(isText), sources: all(isSource), startedAt: isText, waitsSince: or(isText), ended: or(has({ at: isText, state: isText, reason: or(isText) })) })) })(v);

export const isSuggestions = (v: unknown): v is Suggestions =>
  has({ suggestions: all(isTold), totals: each(isNumber), waiting: all(has({ project: isText, sessions: isNumber })), unread: has({ sessions: isNumber, failed: isNumber, why: or(isText) }), lastRun: or(isRun), running: or(isRun) })(v);
export const isSuggestion = (v: unknown): v is Suggestion => isTold(v) && has({ why: isText, proof: all(has({ kind: isText, session: isText })), unlike: all(isObject), steps: all(isObject) })(v);
export const isForAgent = (v: unknown): v is ForAgent => has({ project: or(isText), ids: all(isNumber), text: isText })(v);

const isSeen = has({ folder: or(has({ path: isText, shown: isText })), state: isText, problem: or(isText), signals: isNumber, entities: isNumber, links: isNumber });
const isPage = has({ next: or(isText), startedOver: isFlag });
const isRow = has({ id: isText, type: isText, text: isText, refused: all(isText), status: isText, projects: or(all(isObject)), session: or(isObject), topics: all(isObject), contradicts: isFlag });
const isPiece: Check = (v) => isRow(v) && has({ change: isObject })(v);

export const isGraphLately = (v: unknown): v is GraphLately =>
  isSeen(v) &&
  isPage(v) &&
  isObject(v) &&
  isNumber(v.total) &&
  has({ topics: all(isObject), topicsTotal: isNumber })(v) &&
  (v.by === null
    ? all(isPiece)(v.pieces)
    : v.by === "session"
      ? all(has({ session: or(isObject), signals: all(isRow), more: isNumber }))(v.sessions)
      : v.by === "project" && all(has({ group: isText, pieces: all(isPiece), more: isNumber }))(v.projects));

export const isGraphFound = (v: unknown): v is GraphFound =>
  isSeen(v) &&
  isPage(v) &&
  has({
    topic: or(isObject),
    topics: all(isObject),
    topicsTotal: isNumber,
    sessions: all(has({ id: isText, name: isText, signals: isNumber })),
    sessionsTotal: isNumber,
    groups: all(has({ group: isText, session: or(isObject), items: isNumber })),
    items: all((row) => isPiece(row) && has({ matches: has({ text: all(Array.isArray), quote: all(Array.isArray) }) })(row)),
    total: isNumber,
    leftOut: each(isNumber),
    choices: has({ types: all(isObject), projects: all(isObject) }),
  })(v);

const isGroup = has({ items: all(isObject), more: isNumber });
export const isGraphNodeAnswer = (v: unknown): v is GraphNodeAnswer =>
  isSeen(v) && has({ node: or((node) => has({ id: isText, kind: isText })(node) && (!isObject(node) || node.kind !== "signal" || isRow(node))), neighbours: or(has({ linked: isGroup, topics: isGroup, alike: isGroup, latest: isGroup, links: all(isObject) })) })(v);

export const isLanguageSettings = (v: unknown): v is LanguageSettings => has({ off: or(isText), switchedOff: all(isText) })(v);

export const isDocumentTold = (v: unknown): v is DocumentTold => has({ name: isText, state: isText, reason: or(isText), for: or(isText), situation: or(isText), words: isNumber, writtenAt: isText })(v);
export const isDocumentsTold = (v: unknown): v is DocumentsTold => has({ folder: isText, shown: isText, documents: all(isDocumentTold) })(v);
export const isAddDocumentResult = (v: unknown): v is AddDocumentResult => isObject(v) && (v.ok === true ? isDocumentTold(v.document) : v.ok === false && isText(v.reason));
