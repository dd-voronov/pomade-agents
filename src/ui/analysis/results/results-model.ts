// What the part Analysis of a session's panel says: why there is nothing yet and what can be done, the one line, and what became of each
// piece.

import type { SessionFacts, Stream } from "../../../shared/analysis.ts";
import type { AnalysisGlance, AnalysisResults, KnowledgeFind, ListItem, StreamState } from "../../../shared/analysis-runs.ts";
import { startsAnalysis } from "../../../shared/analysis-starting.ts";
import type { SessionKind } from "../../../shared/session-kinds.ts";
import { doneAt, readsOf } from "../../../shared/session-reads.ts";
import type { Session } from "../../../shared/sessions.ts";
import type { SuggestionState } from "../../../shared/suggestions.ts";
import { formatStamp, inlineStamp } from "../../sessions/table-model.ts";
import type { How } from "../data/useAnalyze.ts";
import { comingText, countText, dayText, timesText } from "../parts/format.ts";
import { isRunning, onlyFactsFailed } from "../parts/item.ts";
import { ended, reasonText, toUser } from "../parts/problem.ts";
import { stepText } from "../parts/steps-model.ts";

/** A session of the analysis itself holds nothing of the user's, whatever its kind. */
const isOwn = ({ summary }: Session): boolean => startsAnalysis(summary.firstMessage?.text);
/** Whether an analysis reads the session at all, by itself or by hand. */
export const mayAnalyze = (session: Session): boolean => !isOwn(session) && readsOf(session).streams.length > 0;

/** The streams whose finds the panel shows. */
const read = (item: ListItem | null): StreamState[] => item?.streams.filter(({ stream }) => stream === "knowledge" || stream === "language") ?? [];
/** Something of it was read to its end, now or before. */
export const hasResults = (item: ListItem | null): boolean => read(item).some(({ readAt }) => readAt !== null);
const readAt = (item: ListItem | null): string | null => read(item).map((one) => one.readAt ?? "").sort().at(-1) || null;

// ── What can be done ──

/** `off`: why it cannot be done now. */
export type Offer = { how: How; label: string; title: string; off: string | null };

const THIS_ONE = "Reads this session only, in a few minutes";
/** What the user can start for a session; `null`: nothing, it is never read or is being read. The panel and the menu of its row go by it. */
export function offerOf(session: Session, glance: AnalysisGlance): Offer | null {
  const { item, left } = glance;
  if (!mayAnalyze(session) || (item !== null && isRunning(item))) return null;
  const off = left.some(({ stream }) => stream === "knowledge") ? "Choose another graph folder in Settings first" : null;
  if (item !== null && onlyFactsFailed(item)) return { how: "facts", label: "Try again", title: "Counts the session’s times and tests again", off: null };
  if (item?.state === "failed") return { how: "now", label: "Try again", title: THIS_ONE, off };
  if (item?.state === "analysed") return { how: "again", label: "Analyze again", title: "Reads the whole session again. A piece you marked as wrong stays marked", off };
  return { how: "now", label: "Analyze now", title: hasResults(item) ? "Reads what is new in this session" : THIS_ONE, off };
}

/** The same for the menu of rows: one session, whose state may not be known yet, or several. `null`: an analysis reads none of them. */
export function menuOfferOf(sessions: readonly Session[], glance: AnalysisGlance | null): Omit<Offer, "title"> & { ids: string[] } | null {
  const ids = sessions.filter(mayAnalyze).map(({ id }) => id);
  const [one] = sessions;
  if (ids.length === 0 || one === undefined) return null;
  if (sessions.length > 1) return { ids, how: "now", label: `Analyze · ${countText(ids.length, "session")}`, off: null };
  const now = { ids, how: "now", label: "Analyze now", off: null } as const;
  if (glance === null) return now;
  return { ...now, ...(offerOf(one, glance) ?? { off: "It is being analyzed now" }) };
}

// ── The line ──

export type Line = { tone: "running" | "failed" | null; head: string; why: string; /** Hover text: the backend's own words. */ title?: string };

const NEVER: Partial<Record<SessionKind, string>> = { job: "A job’s session", background: "A script’s session", test: "A test session" };
const triedText = (attempts: number): string => `Tried ${timesText(attempts)}`;

/** Why there is nothing, or nothing new; `null` for a session whose results say all. */
export function lineOf(session: Session, glance: AnalysisGlance, now: Date): Line | null {
  const { item, next, left, failedAt, since } = glance;
  if (item?.state === "failed") {
    const failed = item.streams.find(({ state }) => state === "failed");
    const tried = failed?.attempts === undefined ? "" : ` ${triedText(failed.attempts)}.`;
    return { tone: "failed", head: "The analysis failed", why: `${formatStamp(item.at, now)}.${tried}${failed?.reason === undefined ? "" : ` ${reasonText(failed.reason)}`}` };
  }
  if (hasResults(item)) return null;
  if (item !== null && isRunning(item)) return { tone: "running", head: "Being analyzed now", why: stepText(item) };
  if (item?.state === "skipped") {
    const reason = item.streams.find(({ state }) => state === "skipped")?.reason;
    return { tone: null, head: "Not analyzed", why: reason === undefined ? "Left out." : `Left out: ${ended(toUser(reason))}` };
  }
  const coming = comingText(next, now);
  const waits = coming === null ? "It waits. Sessions are analyzed only when you start it." : `It waits for the next run, ${coming}.`;
  if (item?.state === "waiting") {
    const head = "Not analyzed yet";
    const refused = left.find(({ stream }) => stream === "knowledge");
    if (refused !== undefined) return { tone: null, head, why: "It waits: the graph folder cannot be used.", title: refused.why };
    const tried = item.streams.find(({ attempts }) => attempts !== undefined);
    if (tried !== undefined) {
      const when = failedAt === null ? triedText(tried.attempts ?? 1) : `Tried ${inlineStamp(failedAt, now)}`;
      return { tone: null, head, why: `${ended(`${when}${tried.reason === undefined ? "" : `: ${tried.reason}`}`)} ${item.asked ? "The next run tries it again." : coming === null ? "It waits until you start it." : `It is tried again ${coming}.`}` };
    }
    if (item.asked) return { tone: null, head, why: "You asked for it. The next run reads it first." };
    const held = item.streams.find(({ reason }) => reason !== undefined)?.reason;
    return { tone: null, head, why: held === undefined ? waits : reasonText(held) };
  }
  if (isOwn(session)) return { tone: null, head: "Not analyzed", why: "A session of the analysis itself is never read." };
  if (!mayAnalyze(session)) return { tone: null, head: "Not analyzed", why: `${NEVER[session.kind] ?? "Such a session"} is never read.` };
  if (session.record?.status !== "done") return { tone: null, head: "Not analyzed yet", why: "A session is analyzed by itself once it is Done." };
  const done = doneAt(session);
  // Its copy is on its way.
  if (done !== null && done >= since) return { tone: null, head: "Not analyzed yet", why: waits };
  return { tone: null, head: "Not analyzed", why: `It was Done before ${dayText(since, now)}, when the analysis began.` };
}

const STREAM_NAMES: Record<StreamState["stream"], string> = { knowledge: "knowledge", language: "language", work: "how you work", facts: "facts" };
/** "Analyzed today, 03:03", and what is on its way. */
export function analyzedText(item: ListItem, now: Date): { text: string; title?: string } {
  const text = `Analyzed ${inlineStamp(readAt(item), now)}`;
  if (isRunning(item)) {
    const step = stepText(item);
    return { text: `${text} · being analyzed now, ${step.charAt(0).toLowerCase()}${step.slice(1)}` };
  }
  if (item.state !== "waiting") return { text };
  const waiting = item.streams.filter(({ state }) => state === "waiting");
  const tried = waiting.find(({ attempts }) => attempts !== undefined);
  if (tried !== undefined) return { text: `${text} · a later try failed, it is tried again`, ...(tried.reason === undefined ? {} : { title: tried.reason }) };
  if (item.asked) return { text: `${text} · the next run reads it once more` };
  const held = waiting.find(({ reason }) => reason !== undefined)?.reason;
  if (held !== undefined) return { text: `${text} · the rest waits`, title: reasonText(held) };
  if (waiting.every((one) => one.readAt === null)) return { text: `${text} · ${waiting.map(({ stream }) => STREAM_NAMES[stream]).join(" and ")} ${waiting.length === 1 && waiting[0]?.stream === "language" ? "is" : "are"} read in the next run` };
  return { text: `${text} · newer messages wait for the next run` };
}

// ── What was found ──

type Of = Pick<AnalysisResults, "shown">;
const ofShown = (results: Of, stream: Stream, { reading }: { reading: number }): boolean => results.shown[stream] === reading;

export type Fate = { kind: "contradicts" | "replaced" | "new" | "known" | "pending"; text: string; tone?: "accent" | "warning"; title?: string };
export function fateOf({ verdict, signal, graph, mark }: Pick<KnowledgeFind, "verdict" | "signal" | "graph" | "mark">): Fate {
  if (signal === null) return { kind: "pending", text: "Not in the graph yet", title: "The merge comes after the review" };
  if (verdict === "repeat") return { kind: "known", text: graph === null || graph.recurrence < 2 ? "Known, said again" : `Known, said ${countText(graph.recurrence, "time")}`, title: "It was in the graph already" };
  if (verdict === "replaces") return { kind: "replaced", text: "Replaced one", tone: "accent" };
  // Once the user said which one holds, or that both do, there is nothing left to look at. A mark on this one settles it too, and must not move it away.
  if (verdict === "contradicts" && (graph?.open !== false || mark !== null)) return { kind: "contradicts", text: "Contradicts one", tone: "warning" };
  return { kind: "new", text: "New" };
}
const FATES: readonly Fate["kind"][] = ["contradicts", "replaced", "new", "pending", "known"];

/** What the review kept, what needs a look first: a contradiction, what replaced something, what is new, what was known. */
export function piecesOf(results: Of & Pick<AnalysisResults, "knowledge">): { find: KnowledgeFind; fate: Fate }[] {
  return results.knowledge
    .filter((find) => ofShown(results, "knowledge", find) && find.decision === "keep")
    .map((find) => ({ find, fate: fateOf(find) }))
    .sort((a, b) => FATES.indexOf(a.fate.kind) - FATES.indexOf(b.fate.kind));
}
export const droppedOf = (results: Of & Pick<AnalysisResults, "knowledge">): KnowledgeFind[] => results.knowledge.filter((find) => ofShown(results, "knowledge", find) && find.decision === "drop");
export const SUGGESTION_STATE_TEXT: Record<SuggestionState, string> = { new: "Waits for you", accepted: "To apply", applied: "Applied", refused: "Refused" };
/** Why a stream found nothing; `null`: it read the session, and there was nothing. */
export function unreadText(item: ListItem, stream: Stream): string | null {
  const its = item.streams.find((one) => one.stream === stream);
  if (its !== undefined && its.readAt !== null) return null;
  if (its?.state === "skipped" && its.reason !== undefined) return ended(`Left out: ${toUser(its.reason)}`);
  if (its?.state === "failed") return "Reading it failed.";
  return its?.state === "running" ? "Being read now." : "Not read yet.";
}

// ── Facts ──

/** The share of the session's cost that its sub-agents spent, in percent; `null`: a part of it is not known. */
export function subAgentsPercent({ subAgents, costUsd }: Pick<SessionFacts, "subAgents" | "costUsd">): number | null {
  if (costUsd === null || costUsd <= 0 || subAgents.some((one) => one.costUsd === null)) return null;
  return Math.round((100 * subAgents.reduce((all, one) => all + (one.costUsd ?? 0), 0)) / costUsd);
}
