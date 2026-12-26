// What the part Analysis of a session's panel says: why there is nothing yet and what can be done, the one line, what became of each piece,
// the words that changed between the user's and the better ones, and the steps that did it.

import type { SessionFacts, Stream } from "../../../shared/analysis.ts";
import type { AnalysisGlance, AnalysisResults, KnowledgeFind, LanguageFind, ListItem, Mark, StepTold, StreamState } from "../../../shared/analysis-runs.ts";
import { startsAnalysis } from "../../../shared/analysis-starting.ts";
import type { LanguageType } from "../../../shared/language.ts";
import type { SessionKind } from "../../../shared/session-kinds.ts";
import { doneAt, readsOf } from "../../../shared/session-reads.ts";
import type { Session, TokenTotals } from "../../../shared/sessions.ts";
import type { SuggestionState } from "../../../shared/suggestions.ts";
import { formatStamp, inlineStamp } from "../../sessions/table-model.ts";
import { comingText, countText, dayText } from "../parts/format.ts";

export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const ended = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`);
/** A reason of the backend's, which tells agents of "the user", as it is said to them. */
const toUser = (reason: string): string => reason.replace(/^the user\b/, "you");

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

/** `facts`: only their counting failed, which no agent does. */
export type How = "now" | "retry" | "facts" | "again";
/** `off`: why it cannot be done now. */
export type Offer = { how: How; label: string; title: string; off: string | null };

const THIS_ONE = "Reads this session only, in a few minutes";
/** What the user can start for a session; `null`: nothing, it is never read or is being read. The panel and the menu of its row go by it. */
export function offerOf(session: Session, glance: AnalysisGlance): Offer | null {
  const { item, left } = glance;
  if (!mayAnalyze(session) || item?.state === "running") return null;
  const off = left.some(({ stream }) => stream === "knowledge") ? "Choose another graph folder in Settings first" : null;
  if (item?.state === "failed") {
    const facts = item.streams.every(({ stream, state }) => state !== "failed" || stream === "facts");
    return facts ? { how: "facts", label: "Try again", title: "Counts the session’s times and tests again", off: null } : { how: "retry", label: "Try again", title: THIS_ONE, off };
  }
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

const READ = "Read the session";
const FACTS = "Facts";
const STEPS: Partial<Record<Stream, readonly { step: string; name: string; by: string }[]>> = {
  knowledge: [
    { step: "extract", name: "Knowledge", by: "Knowledge" },
    { step: "review", name: "Review", by: "Reviewer" },
    { step: "merge", name: "Merge", by: "Merger" },
  ],
  language: [{ step: "language", name: "Language", by: "Language" }],
};
const stepsOf = (streams: readonly StreamState[]) => (["knowledge", "language"] as const).flatMap((stream) => (streams.some((one) => one.stream === stream) ? (STEPS[stream] ?? []).map((one) => ({ ...one, stream })) : []));

/** "Step 3 of 6: Knowledge", "…, part 2 of 9". */
export function stepText(item: ListItem): string {
  const running = item.streams.find(({ state }) => state === "running");
  const names = [READ, FACTS, ...stepsOf(item.streams).map(({ name }) => name)];
  const at = names.indexOf(stepsOf(item.streams).find(({ step }) => step === running?.step)?.name ?? "");
  if (at < 0) return "An agent reads it";
  const { part, parts } = running?.piece ?? { part: 1, parts: 1 };
  return `Step ${at + 1} of ${names.length}: ${names[at]}${parts > 1 ? `, part ${part} of ${parts}` : ""}`;
}

export type Line = { tone: "running" | "failed" | null; head: string; why: string; /** Hover text: the backend's own words. */ title?: string };

const NEVER: Partial<Record<SessionKind, string>> = { job: "A job’s session", background: "A script’s session", test: "A test session" };
const triedText = (attempts: number): string => `Tried ${attempts === 1 ? "once" : `${attempts} times`}`;

/** Why there is nothing, or nothing new; `null` for a session whose results say all. */
export function lineOf(session: Session, glance: AnalysisGlance, now: Date): Line | null {
  const { item, next, left, failedAt, since } = glance;
  if (item?.state === "failed") {
    const failed = item.streams.find(({ state }) => state === "failed");
    const tried = failed?.attempts === undefined ? "" : ` ${triedText(failed.attempts)}.`;
    return { tone: "failed", head: "The analysis failed", why: `${formatStamp(item.at, now)}.${tried}${failed?.reason === undefined ? "" : ` ${ended(capital(failed.reason))}`}` };
  }
  if (hasResults(item)) return null;
  if (item?.state === "running") return { tone: "running", head: "Being analyzed now", why: stepText(item) };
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
    return { tone: null, head, why: held === undefined ? waits : ended(capital(held)) };
  }
  if (isOwn(session)) return { tone: null, head: "Not analyzed", why: "A session of the analysis itself is never read." };
  if (!mayAnalyze(session)) return { tone: null, head: "Not analyzed", why: `${NEVER[session.kind] ?? "Such a session"} is never read.` };
  if (session.record?.status !== "done") return { tone: null, head: "Not analyzed yet", why: "A session is analyzed by itself once it is Done." };
  const done = doneAt(session);
  // Its copy is on its way.
  if (done !== null && done >= since) return { tone: null, head: "Not analyzed yet", why: waits };
  return { tone: null, head: "Not analyzed", why: `It was Done before ${dayText(since, now)}, when the analysis began.` };
}

/** "12 pieces · 5 language finds · 2 suggestions". */
export function gaveText({ pieces, language, suggestions }: AnalysisGlance["gave"]): string {
  const parts = [pieces > 0 && countText(pieces, "piece"), language > 0 && countText(language, "language find"), suggestions > 0 && countText(suggestions, "suggestion")].filter((part) => part !== false);
  return parts.length === 0 ? "Nothing worth keeping" : parts.join(" · ");
}

const STREAM_NAMES: Record<StreamState["stream"], string> = { knowledge: "knowledge", language: "language", work: "how you work", facts: "facts" };
/** "Analyzed today, 03:03", and what is on its way. */
export function analyzedText(item: ListItem, now: Date): { text: string; title?: string } {
  const text = `Analyzed ${inlineStamp(readAt(item), now)}`;
  if (item.state === "running") {
    const step = stepText(item);
    return { text: `${text} · being analyzed now, ${step.charAt(0).toLowerCase()}${step.slice(1)}` };
  }
  if (item.state !== "waiting") return { text };
  const waiting = item.streams.filter(({ state }) => state === "waiting");
  const tried = waiting.find(({ attempts }) => attempts !== undefined);
  if (tried !== undefined) return { text: `${text} · a later try failed, it is tried again`, ...(tried.reason === undefined ? {} : { title: tried.reason }) };
  if (item.asked) return { text: `${text} · the next run reads it once more` };
  const held = waiting.find(({ reason }) => reason !== undefined)?.reason;
  if (held !== undefined) return { text: `${text} · the rest waits`, title: ended(capital(held)) };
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
export const languageOf = (results: Of & Pick<AnalysisResults, "language">): LanguageFind[] => results.language.filter((find) => ofShown(results, "language", find));

export type Marking = { kind: "knowledge" | "language"; id: number; mark: Mark | null };
/** The results with a mark on a find, or without it: a piece of the graph is marked, whichever find says it. */
export function withMark(results: AnalysisResults, { kind, id, mark }: Marking): AnalysisResults {
  if (kind === "language") return { ...results, language: results.language.map((find) => (find.id === id ? { ...find, mark } : find)) };
  const signal = results.knowledge.find((find) => find.id === id)?.signal ?? null;
  return { ...results, knowledge: results.knowledge.map((find) => (find.id === id || (signal !== null && find.signal === signal) ? { ...find, mark } : find)) };
}

/** "preference" → "Preference". */
export const typeText = (type: string): string => capital(type.replace(/[-_]/g, " "));
export const languageTypeText = (type: LanguageType): string => typeText(type);
export const SUGGESTION_STATE_TEXT: Record<SuggestionState, string> = { new: "Waits for you", accepted: "To apply", applied: "Applied", refused: "Refused" };
const DRAFT_TEXT = { better: "and you made it better", worse: "and the agent’s was better", neither: "and you made it your own" } as const;
/** What stands under a find: what it is a case of, when it is said so, and the agent's words the user changed. */
export function whyText({ habit, situation, draft }: Pick<LanguageFind, "habit" | "situation" | "draft">): string[] {
  const about = [habit, situation].filter((part) => part !== null && part !== "").map((part) => capital(part ?? ""));
  return [...(about.length === 0 ? [] : [about.join(" · ")]), ...(draft === null ? [] : [`The agent wrote “${draft.text}”, ${DRAFT_TEXT[draft.change]}`])];
}
/** Why a stream found nothing; `null`: it read the session, and there was nothing. */
export function unreadText(item: ListItem, stream: Stream): string | null {
  const its = item.streams.find((one) => one.stream === stream);
  if (its !== undefined && its.readAt !== null) return null;
  if (its?.state === "skipped" && its.reason !== undefined) return ended(`Left out: ${toUser(its.reason)}`);
  if (its?.state === "failed") return "Reading it failed.";
  return its?.state === "running" ? "Being read now." : "Not read yet.";
}

export type Word = { text: string; changed: boolean };
/** Beyond this the words are not compared: the table would grow with the square. */
const WORDS_MAX = 400;
/** With less in common than this it is another sentence, and marks would only be noise. */
const ALIKE = 0.4;

function wordsMarked(words: readonly string[], same: ReadonlySet<number>): Word[] {
  const out: Word[] = [];
  words.forEach((word, i) => {
    const changed = !same.has(i);
    const last = out.at(-1);
    if (last?.changed === changed) last.text += ` ${word}`;
    // The space between a marked and a plain word is not marked.
    else if (last === undefined) out.push({ text: word, changed });
    else if (changed) {
      last.text += " ";
      out.push({ text: word, changed });
    } else out.push({ text: ` ${word}`, changed });
  });
  return out;
}

/** The user's words and the better ones, with those marked that are not in both. */
export function compared(yours: string, better: string): { yours: Word[]; better: Word[] } {
  const plain = { yours: [{ text: yours, changed: false }], better: [{ text: better, changed: false }] };
  const [a, b] = [yours, better].map((text) => text.split(/\s+/).filter((word) => word !== "")) as [string[], string[]];
  if (a.length === 0 || b.length === 0 || a.length > WORDS_MAX || b.length > WORDS_MAX) return plain;
  const wide = b.length + 1;
  const common = new Uint16Array((a.length + 1) * wide);
  const at = (i: number, j: number): number => common[i * wide + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) common[i * wide + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  if (at(0, 0) < ALIKE * Math.min(a.length, b.length)) return plain;
  const [inA, inB] = [new Set<number>(), new Set<number>()];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      inA.add(i++);
      inB.add(j++);
    } else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return { yours: wordsMarked(a, inA), better: wordsMarked(b, inB) };
}

// ── How it was analyzed ──

export const allTokens = ({ input, output, cacheRead, cacheWrite }: TokenTotals): number => input + output + cacheRead + cacheWrite;

/** `ms`, `tokens`: `null`: not known. */
export type StepRow = { name: string; gave: string; by: string; ms: number | null; tokens: number | null; stopped: boolean };

const BY_APP = { by: "The app", ms: null, tokens: null, stopped: false } as const;
const sum = (all: readonly (number | null)[]): number | null => {
  const known = all.filter((one) => one !== null);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
};

function gaveBy(step: string, results: AnalysisResults): string {
  const finds = results.knowledge.filter((find) => ofShown(results, "knowledge", find));
  const count = (is: (find: KnowledgeFind) => boolean): number => finds.filter(is).length;
  switch (step) {
    case "extract":
      return `${countText(finds.length, "piece")} found`;
    case "review": {
      const [dropped, same] = [count(({ decision }) => decision === "drop"), count(({ decision }) => decision === "same")];
      return [dropped === 0 ? "Dropped nothing" : `Dropped ${dropped}`, ...(same === 0 ? [] : [`joined ${same} with another`])].join(" · ");
    }
    case "merge": {
      const [news, repeats, replaced, against] = (["new", "repeat", "replaces", "contradicts"] as const).map((verdict) => count((find) => find.verdict === verdict && find.signal !== null)) as [number, number, number, number];
      const parts = [
        ...(news === 0 ? [] : [`${news} new`]),
        ...(repeats === 0 ? [] : [`${countText(repeats, "repeat")}, added as proof`]),
        ...(replaced === 0 ? [] : [`${replaced} replaced an older one`]),
        ...(against === 0 ? [] : [`${against} ${against === 1 ? "contradicts" : "contradict"} one`]),
      ];
      return parts.length === 0 ? "Nothing to add" : parts.join(" · ");
    }
    default:
      return countText(languageOf(results).length, "find");
  }
}

/** The steps of the reading that holds, in their order, each with all its goes and parts together. */
export function stepRows(results: AnalysisResults): StepRow[] {
  const { item, readings, shown, steps, facts } = results;
  const piecesIn = (stream: Stream): { from: number; through: number } | null => readings.find((one) => one.stream === stream && one.number === shown[stream])?.pieces ?? null;
  const parts = piecesIn("knowledge") ?? piecesIn("language");
  const factsFailed = item.streams.some(({ stream, state }) => stream === "facts" && state === "failed");
  const rows: StepRow[] = [
    { name: READ, gave: parts === null ? "Nothing to read" : `${countText(parts.through - parts.from + 1, "part")} to read`, ...BY_APP },
    { name: FACTS, gave: facts === null ? (factsFailed ? "Stopped here" : "Not counted yet") : "Times, tests, sub-agents", ...BY_APP, stopped: facts === null && factsFailed },
  ];
  for (const { stream, step, name, by } of stepsOf(item.streams)) {
    const its = piecesIn(stream);
    const state = item.streams.find((one) => one.stream === stream);
    if (its === null) continue;
    const goes = steps.filter((one) => one.stream === stream && one.step === step && one.piece >= its.from && one.piece <= its.through);
    const done = goes.filter((one) => one.state === "done");
    const running = goes.some((one) => one.state === "running");
    const stopped = state?.state === "failed" && state.step === step;
    const now = running ? "running now" : stopped ? "stopped here" : null;
    // A step that is still to come has no row.
    if (goes.length === 0 && state?.readAt == null) continue;
    const gave = done.length > 0 || goes.length === 0 ? [gaveBy(step, results)] : [];
    const skills = [...new Set(done.flatMap(({ skill }) => skill ?? []))];
    rows.push({
      name,
      gave: capital([...gave, ...(now === null ? [] : [now])].join(" · ")) || "Not done yet",
      by: goes.length === 0 ? "—" : [by, skills.join(", ")].filter((part) => part !== "").join(" "),
      ms: sum(goes.map(lasted)),
      tokens: sum(goes.map(({ spent }) => (spent === null ? null : allTokens(spent.tokens)))),
      stopped,
    });
  }
  return rows;
}
const lasted = ({ startedAt, endedAt }: StepTold): number | null => (endedAt === null ? null : Math.max(0, Date.parse(endedAt) - Date.parse(startedAt)));

// ── Facts ──

/** The share of the session's cost that its sub-agents spent, in percent; `null`: a part of it is not known. */
export function subAgentsPercent({ subAgents, costUsd }: Pick<SessionFacts, "subAgents" | "costUsd">): number | null {
  if (costUsd === null || costUsd <= 0 || subAgents.some((one) => one.costUsd === null)) return null;
  return Math.round((100 * subAgents.reduce((all, one) => all + (one.costUsd ?? 0), 0)) / costUsd);
}
