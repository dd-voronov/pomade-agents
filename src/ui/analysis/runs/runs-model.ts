// What the Runs page shows, as pure functions of `analysis.list`, the sessions and the documents: the rows by state with the words under each, the
// two lines of the head, and the sessions "Analyze a session" offers.

import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import { leadEnded, type LeadTold } from "../../../shared/analysis-leads.ts";
import type { AnalysisList, ListItem, RunLimit, RunTold, StreamState } from "../../../shared/analysis-runs.ts";
import type { DocumentTold } from "../../../shared/language.ts";
import type { Session, TokenTotals } from "../../../shared/sessions.ts";
import type { SuggestionTold } from "../../../shared/suggestions.ts";
import { LIVE_LABELS } from "../../core/live.ts";
import { STATUS_LABELS, byActivity, formatAgo, inlineStamp, rowName, statusOf } from "../../sessions/table-model.ts";
import { capital, comingText, costText, countText, timesText } from "../parts/format.ts";
import { gaveText, isRunning, keyOf } from "../parts/item.ts";
import { ended, reasonText, toUser } from "../parts/problem.ts";
import { stepText } from "../parts/steps-model.ts";

export type RowState = "failed" | "running" | "waiting" | "analyzed" | "skipped";
export type Shown = RowState | "all";
/** In the order they need the user. */
export const ROW_STATES: readonly RowState[] = ["failed", "running", "waiting", "analyzed", "skipped"];

export function rowStateOf(item: ListItem): RowState {
  if (isRunning(item)) return "running";
  return item.state === "analysed" ? "analyzed" : item.state;
}

/** A project's stable id; what belongs to none is the Workspace's. */
const inProject = (project: string | null, filter: string | null): boolean => filter === null || (project ?? WORKSPACE_PROJECT_ID) === filter;
const projectOf = ({ record, attribution }: Session): string | null => record?.project ?? attribution.projects[0] ?? null;

/** The rows of each state. A document in the folder that the app cannot read stands among the skipped, though no run ever saw it. */
export function rowsByState(items: readonly ListItem[], documents: readonly DocumentTold[], project: string | null): Record<RowState, ListItem[]> {
  const rows: Record<RowState, ListItem[]> = { failed: [], running: [], waiting: [], analyzed: [], skipped: [] };
  const listed = new Set(items.map(({ source }) => keyOf(source)));
  for (const item of items) if (inProject(item.project, project)) rows[rowStateOf(item)].push(item);
  // A step more changes when one was last touched, and must not move it.
  rows.running.sort((a, b) => (keyOf(a.source) < keyOf(b.source) ? -1 : 1));
  if (inProject(null, project)) rows.skipped.push(...documents.filter(({ state, name }) => state === "not-read" && !listed.has(`document ${name}`)).map(notRead));
  return rows;
}
const notRead = ({ name, reason, writtenAt }: DocumentTold): ListItem => ({
  source: { kind: "document", id: name },
  title: name,
  project: null,
  state: "skipped",
  asked: false,
  at: writtenAt,
  streams: [{ stream: "language", state: "skipped", ...(reason === null ? {} : { reason }), readAt: null, counts: {} }],
  spent: null,
});

/** Of a kind the analysis reads. */
export const isReadable = ({ kind, hidden }: Session): boolean => (kind === "yours" || kind === "crew") && hidden === null;

/** The Done sessions from before the analysis began, which are read only by hand. */
export function olderDone(sessions: Iterable<Session>, { items, since }: Pick<AnalysisList, "items" | "since">, project: string | null): number {
  const listed = new Set(items.map(({ source }) => keyOf(source)));
  let n = 0;
  for (const session of sessions) {
    const moved = session.record?.moved;
    if (isReadable(session) && statusOf(session) === "done" && !(moved?.to === "done" && moved.at >= since) && !listed.has(`session ${session.id}`) && inProject(projectOf(session), project)) n += 1;
  }
  return n;
}

// ── The words of a row ──

export function titleOf({ source, title }: Pick<ListItem, "source" | "title">, session: Session | undefined): string {
  return title ?? (source.kind === "document" ? source.id : session === undefined ? `Session ${source.id.slice(0, 8)}` : rowName(session).text);
}

function gaveOf({ streams, notes = 0 }: ListItem, suggestions: number): string {
  const of = (stream: StreamState["stream"], what: string): number => streams.find((one) => one.stream === stream)?.counts[what] ?? 0;
  return gaveText({ pieces: of("knowledge", "kept"), language: of("language", "finds"), suggestions, notes });
}

function failedText(streams: readonly StreamState[]): string {
  const failed = streams.find(({ state }) => state === "failed");
  const reason = failed?.reason === undefined ? "" : ` ${reasonText(failed.reason)}`;
  const tried = failed?.attempts === undefined ? "It failed." : `Tried ${timesText(failed.attempts)}.`;
  return `${failed?.stream === "facts" ? "Its facts could not be counted. " : ""}${tried}${reason}`;
}

/** Since when it waits and for what. */
function waitingSince(item: ListItem, session: Session | undefined, now: Date): string {
  const readBefore = item.streams.some(({ readAt }) => readAt !== null);
  if (item.source.kind === "document") return readBefore ? (item.asked ? "To be read once more" : `Changed ${inlineStamp(item.at, now)}`) : `Dropped ${inlineStamp(item.at, now)}`;
  if (session !== undefined && session.live !== "closed") return `Still runs, last active ${inlineStamp(session.summary.lastActiveAt, now)}`;
  const moved = session?.record?.moved;
  if (moved?.to === "done") return `Done ${inlineStamp(moved.at, now)}`;
  return session !== undefined && statusOf(session) === "done" ? "Done" : `Asked for ${inlineStamp(item.at, now)}`;
}

function waitingText(item: ListItem, session: Session | undefined, now: Date): string {
  const tried = item.streams.find(({ state, attempts = 0 }) => state === "waiting" && attempts > 0);
  const held = item.streams.find(({ state, attempts = 0, reason }) => state === "waiting" && attempts === 0 && reason !== undefined);
  if (tried === undefined && held?.reason !== undefined) return reasonText(held.reason);
  const since = waitingSince(item, session, now);
  return tried === undefined ? since : `${since}, tried ${timesText(tried.attempts ?? 0)}${tried.reason === undefined ? "" : `: ${tried.reason}`}`;
}

/** The agent that works on a row, or is about to; `null`: none. */
export function leadOfRow(item: ListItem, leads: readonly LeadTold[]): LeadTold | null {
  if (!["running", "waiting"].includes(rowStateOf(item))) return null;
  const key = keyOf(item.source);
  return leads.find(({ ended, sources }) => ended === null && sources.some((source) => keyOf(source) === key)) ?? null;
}

/** Why the last agent did not finish the run it led, or began none; `null`: it did, or another run came after it. */
export function badEndOf(leads: readonly LeadTold[], lastRun: RunTold | null): { lead: LeadTold; reason: string } | null {
  const lead = leadEnded(leads, "sessions");
  const reason = lead?.ended?.reason ?? null;
  if (lead === null || reason === null) return null;
  const isLast = lastRun === null || (lead.run === null ? lead.startedAt > lastRun.startedAt : lead.run >= lastRun.run);
  return isLast ? { lead, reason } : null;
}

/** The line under a row's name. `lead`: the agent that works on it; `bad`: how the run ended that took it last, when it ended badly. */
export function sayOf(item: ListItem, session: Session | undefined, suggestions: number, now: Date, lead: LeadTold | null = null, bad: string | null = null): string {
  if (lead !== null) {
    const step = lead.run === null ? "The agent starts" : rowStateOf(item) === "running" ? stepText(item) : "An agent has it";
    return lead.waitsSince === null ? step : `${LIVE_LABELS["needs-you"]} ${inlineStamp(lead.waitsSince, now)} · ${step}`;
  }
  switch (rowStateOf(item)) {
    case "failed":
      return failedText(item.streams);
    case "running":
      return stepText(item);
    case "waiting":
      return bad === null ? waitingText(item, session, now) : `Not finished: ${ended(bad)}`;
    case "analyzed":
      return gaveOf(item, suggestions);
    case "skipped":
      return capital(toUser(item.streams.find(({ reason }) => reason !== undefined)?.reason ?? "Left out"));
  }
}

/** Something of it was read, so there are steps to show. */
export const hasSteps = ({ streams, spent }: ListItem): boolean => spent !== null || streams.some(({ readAt, step }) => readAt !== null || step !== undefined);

/** How many suggestions take their proof from each session. */
export function suggestionsBySession(suggestions: readonly Pick<SuggestionTold, "sessions">[]): ReadonlyMap<string, number> {
  const found = new Map<string, number>();
  for (const { sessions } of suggestions) for (const id of new Set(sessions)) found.set(id, (found.get(id) ?? 0) + 1);
  return found;
}

// ── The head ──

export interface LastRun {
  /** "Last run today, 03:00: 8 sessions and 1 document, 2 failed". */
  what: string;
  /** `null`: not known. */
  tokens: TokenTotals | null;
  /** "~$4.82"; `null`: not known. */
  cost: string | null;
}

export function lastRunOf(run: RunTold | null, now: Date): LastRun {
  if (run === null) return { what: "No run yet", tokens: null, cost: null };
  const { session = 0, document = 0 } = run.sources;
  const read = [...(session > 0 ? [countText(session, "session")] : []), ...(document > 0 ? [countText(document, "document")] : [])].join(" and ");
  const failed = run.failedSources === undefined ? "" : `, ${run.failedSources} failed`;
  const on = run.endedAt === null;
  const stopped = run.endedHow === "closed" || run.endedHow === "silent" ? ", stopped before its end" : "";
  const what = read === "" ? (on ? "nothing is read yet" : "nothing was read") : `${read}${on ? " so far" : ""}`;
  return {
    what: `${on ? "Running since" : "Last run"} ${inlineStamp(run.startedAt, now)}: ${what}${failed}${stopped}`,
    tokens: run.spent?.tokens ?? null,
    cost: run.spent == null || run.spent.costUsd === null ? null : costText(run.spent.costUsd),
  };
}

/** `limit`: `null` while it is not known. */
export function nextRunText(next: string | null, limit: RunLimit | null, now: Date): string {
  const coming = comingText(next, now);
  if (coming === null) return "Runs only when you start it";
  return `Next run ${coming}${limit === null ? "" : limit === "all" ? ", all that wait" : `, at most ${limit}`}`;
}

/** Why the last run came to nothing, when what it took waits to be tried again; else `null`. */
export function stoppedShort({ lastRun, items }: Pick<AnalysisList, "lastRun" | "items">): string | null {
  if (lastRun === null || lastRun.endedAt === null || lastRun.steps.done > 0 || lastRun.steps.failed + lastRun.steps.stopped === 0) return null;
  const tried = items.flatMap((item) => (rowStateOf(item) === "waiting" ? item.streams.filter(({ attempts = 0 }) => attempts > 0) : []));
  if (tried.length === 0) return null;
  const reasons = new Set(tried.map(({ reason }) => reason));
  const [reason] = reasons;
  return reasons.size === 1 && reason !== undefined ? `The last run finished nothing: ${ended(reason)}` : "The last run finished nothing.";
}

// ── "Analyze a session" ──

export interface Offered {
  session: Session;
  name: string;
  detail: string;
  /** It was read to its end: it is read once more from its beginning. */
  again: boolean;
}

/** Any session of a kind that is read and is not being read now, those never analyzed first, the last active first; with every word of `query` in
 *  its name or its project's. */
export function offeredSessions(sessions: Iterable<Session>, items: readonly ListItem[], names: ReadonlyMap<string, string>, query: string, now: Date): Offered[] {
  const states = new Map(items.map((item) => [item.source.kind === "session" ? item.source.id : "", rowStateOf(item)]));
  const words = query.toLowerCase().split(/\s+/);
  return [...sessions]
    .filter((session) => isReadable(session) && states.get(session.id) !== "running")
    .sort((a, b) => Number(states.get(a.id) === "analyzed") - Number(states.get(b.id) === "analyzed") || byActivity(a, b))
    .flatMap((session): Offered[] => {
      const name = rowName(session).text;
      const project = projectText(projectOf(session), names);
      const text = `${name} ${project}`.toLowerCase();
      if (!words.every((word) => text.includes(word))) return [];
      const runs = session.live !== "closed";
      const status = statusOf(session);
      const again = states.get(session.id) === "analyzed";
      const detail = [
        ...(runs ? ["Still runs: only what is there so far is read"] : []),
        project,
        formatAgo(session.summary.lastActiveAt, now),
        ...(runs || status === "done" ? [] : [STATUS_LABELS[status]]),
        ...(again ? ["analyzed, reads it again"] : []),
      ].join(" · ");
      return [{ session, name, detail, again }];
    });
}

export const projectText = (project: string | null, names: ReadonlyMap<string, string>): string => (project === null || project === WORKSPACE_PROJECT_ID ? "Workspace" : (names.get(project) ?? project));
