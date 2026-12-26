import { describe, expect, it } from "vitest";

import type { AnalysisGlance, AnalysisResults, KnowledgeFind, ListItem, StreamState } from "../../../shared/analysis-runs.ts";
import type { Session } from "../../../shared/sessions.ts";
import { analyzedText, droppedOf, fateOf, lineOf, mayAnalyze, menuOfferOf, offerOf, piecesOf, subAgentsPercent } from "./results-model.ts";

const NOW = new Date(2026, 11, 26, 15, 0);
const local = (day: number, hour: number, minute = 0): string => new Date(2026, 11, day, hour, minute).toISOString();
const SINCE = local(14, 9);

const session = (patch: object = {}): Session => ({ id: "a", kind: "yours", reported: null, summary: { firstMessage: { text: "Read the questions aloud" } }, record: { status: "done", moved: { to: "done", at: local(20, 9) } }, ...patch }) as unknown as Session;
const stream = (patch: Partial<StreamState> = {}): StreamState => ({ stream: "knowledge", state: "waiting", readAt: null, counts: {}, ...patch }) as StreamState;
const item = (state: ListItem["state"], ...streams: Partial<StreamState>[]): ListItem => ({ source: { kind: "session", id: "a" }, title: "A", project: null, state, asked: false, at: local(26, 3, 7), streams: streams.map(stream), spent: null }) as unknown as ListItem;
const glance = (found: ListItem | null, patch: Partial<AnalysisGlance> = {}): AnalysisGlance => ({ item: found, gave: { pieces: 0, language: 0, suggestions: 0, notes: 0 }, failedAt: null, left: [], since: SINCE, next: null, ...patch });
const says = (of: Session, seen: AnalysisGlance): string | null => {
  const line = lineOf(of, seen, NOW);
  return line === null ? null : `${line.head}. ${line.why}`;
};

describe("the line of a session with no results", () => {
  const next = local(27, 3);
  const cases: [string, Session, AnalysisGlance, string | null][] = [
    ["not Done", session({ record: { status: "finished" } }), glance(null), "Not analyzed yet. A session is analyzed by itself once it is Done."],
    ["Done before the analysis began", session({ record: { status: "done", moved: { to: "done", at: local(10, 9) } } }), glance(null), "Not analyzed. It was Done before Dec 14, when the analysis began."],
    ["Done just now", session(), glance(null, { next }), "Not analyzed yet. It waits for the next run, tonight at 03:00."],
    ["a job's", session({ kind: "job" }), glance(null), "Not analyzed. A job’s session is never read."],
    ["a script's", session({ kind: "background" }), glance(null), "Not analyzed. A script’s session is never read."],
    ["waiting, no schedule", session(), glance(item("waiting", {})), "Not analyzed yet. It waits. Sessions are analyzed only when you start it."],
    ["asked for", session(), glance({ ...item("waiting", {}), asked: true }), "Not analyzed yet. You asked for it. The next run reads it first."],
    ["tried once", session(), glance(item("waiting", { attempts: 1, reason: "The agent stopped" }), { failedAt: local(26, 3, 7), next }), "Not analyzed yet. Tried today, 03:07: The agent stopped. It is tried again tonight at 03:00."],
    ["with no graph", session(), glance(item("waiting", {}), { left: [{ stream: "knowledge", why: "the folder is gone" }] }), "Not analyzed yet. It waits: the graph folder cannot be used."],
    ["left out", session(), glance(item("skipped", { state: "skipped", reason: "the user said only 7 words in it" })), "Not analyzed. Left out: you said only 7 words in it."],
    ["failed", session(), glance(item("failed", { state: "failed", attempts: 3, reason: "the session is very long" })), "The analysis failed. Today, 03:07. Tried three times. The session is very long."],
    ["failed with no reason", session(), glance(item("failed", { state: "failed" })), "The analysis failed. Today, 03:07."],
    ["read", session(), glance(item("analysed", { state: "analysed", readAt: local(26, 3, 3) })), null],
  ];
  it.each(cases)("%s", (_, of, seen, line) => expect(says(of, seen)).toBe(line));

  it("tells of a failure after an earlier reading too", () => {
    expect(says(session(), glance(item("failed", { state: "failed", readAt: local(20, 3) })))).toContain("The analysis failed");
  });
});

/** One step is handed in, and the next one is not given out yet. */
const between: ListItem = { ...item("waiting", { step: "review" }), goesOn: true };

describe("what can be started", () => {
  const label = (of: Session, seen: AnalysisGlance): string | undefined => offerOf(of, seen)?.label;
  it("goes by the kind and the state", () => {
    expect(label(session({ record: { status: "active" } }), glance(null))).toBe("Analyze now");
    expect(label(session(), glance(item("running", { state: "running" })))).toBeUndefined();
    expect(label(session(), glance(between))).toBeUndefined();
    expect(label(session({ kind: "test" }), glance(null))).toBeUndefined();
    expect(offerOf(session(), glance(item("failed", { state: "failed" })))).toMatchObject({ how: "now", label: "Try again" });
    expect(offerOf(session(), glance(item("failed", { stream: "facts", state: "failed" }, { state: "analysed", readAt: SINCE })))).toMatchObject({ how: "facts" });
    expect(offerOf(session(), glance(item("analysed", { state: "analysed", readAt: SINCE })))).toMatchObject({ how: "again", label: "Analyze again" });
    expect(offerOf(session(), glance(null, { left: [{ stream: "knowledge", why: "gone" }] }))?.off).toBe("Choose another graph folder in Settings first");
    expect(mayAnalyze(session({ kind: "crew", reported: { role: { id: "crewmate" } } }))).toBe(true);
  });

  it("is nothing between two steps of a run, which reads as running everywhere", () => {
    expect(says(session(), glance(between))).toBe("Being analyzed now. Step 4 of 5: Review");
    expect(menuOfferOf([session()], glance(between))).toMatchObject({ off: "It is being analyzed now" });
    const again = { ...between, streams: between.streams.map((one) => ({ ...one, readAt: local(26, 3, 3) })) };
    expect(analyzedText(again, NOW).text).toBe("Analyzed today, 03:03 · being analyzed now, step 4 of 5: Review");
  });

  it("is the same in the menu of a row, and one entry for several rows", () => {
    expect(menuOfferOf([session()], null)).toMatchObject({ label: "Analyze now", off: null });
    expect(menuOfferOf([session()], glance(item("running", { state: "running" })))).toMatchObject({ off: "It is being analyzed now" });
    expect(menuOfferOf([session({ kind: "job" })], null)).toBeNull();
    expect(menuOfferOf([session(), session({ id: "b" }), session({ id: "c", kind: "job" })], null)).toMatchObject({ ids: ["a", "b"], label: "Analyze · 2 sessions" });
  });
});

it("says when it was analyzed, and what is on its way", () => {
  const read = { readAt: local(26, 3, 3) };
  expect(analyzedText(item("analysed", read), NOW).text).toBe("Analyzed today, 03:03");
  expect(analyzedText(item("waiting", { ...read, state: "waiting" }), NOW).text).toBe("Analyzed today, 03:03 · newer messages wait for the next run");
  expect(analyzedText({ ...item("waiting", read), asked: true }, NOW).text).toBe("Analyzed today, 03:03 · the next run reads it once more");
  expect(analyzedText(item("waiting", { ...read, state: "analysed" }, { stream: "language" }), NOW).text).toBe("Analyzed today, 03:03 · language is read in the next run");
  const running = item("running", { ...read, state: "running", step: "review", piece: { part: 2, parts: 9 } } as never, { stream: "language" });
  expect(analyzedText(running, NOW).text).toBe("Analyzed today, 03:03 · being analyzed now, step 4 of 6: Review, part 2 of 9");
});

const find = (id: number, patch: Partial<KnowledgeFind> = {}): KnowledgeFind => ({ id, reading: 1, decision: "keep", decisionReason: null, verdict: "new", signal: `sig-00000${id}`, graph: { recurrence: 1, status: "active", other: null, open: false }, mark: null, ...patch }) as KnowledgeFind;
const results = (patch: object): AnalysisResults => ({ item: item("analysed", { state: "analysed", readAt: SINCE }, { stream: "language", state: "analysed", readAt: SINCE }), facts: null, readings: [], shown: { knowledge: 1, language: 1 }, knowledge: [], language: [], suggestions: [], steps: [], ...patch }) as AnalysisResults;

describe("what became of a piece", () => {
  it("is told by the graph as it is now", () => {
    const open = { recurrence: 1, status: "active", other: null, open: true };
    expect(fateOf(find(1, { verdict: "contradicts", graph: open })).text).toBe("Contradicts one");
    expect(fateOf(find(1, { verdict: "contradicts" })).text).toBe("New");
    expect(fateOf(find(1, { verdict: "contradicts", mark: { note: null, markedAt: SINCE } })).text).toBe("Contradicts one");
    expect(fateOf(find(1, { verdict: "repeat", graph: { ...open, recurrence: 5 } })).text).toBe("Known, said 5 times");
    expect(fateOf(find(1, { verdict: "repeat", graph: null })).text).toBe("Known, a repeat");
    expect(fateOf(find(1, { signal: null, verdict: null })).text).toBe("Not in the graph yet");
  });

  it("puts what needs a look first, of the reading that holds only", () => {
    const knowledge = [find(1), find(2, { verdict: "repeat" }), find(3, { verdict: "replaces" }), find(4, { verdict: "contradicts", graph: null }), find(5, { decision: "drop", signal: null }), find(6, { decision: "same", signal: null }), find(7, { reading: 2 })];
    expect(piecesOf(results({ knowledge })).map((one) => one.find.id)).toEqual([4, 3, 1, 2]);
    expect(droppedOf(results({ knowledge })).map(({ id }) => id)).toEqual([5]);
  });
});

it("tells the share of the sub-agents only when every cost is known", () => {
  const subAgents = [{ costUsd: 1 }, { costUsd: 1.2 }] as never;
  expect(subAgentsPercent({ subAgents, costUsd: 10 })).toBe(22);
  expect(subAgentsPercent({ subAgents: [{ costUsd: null }] as never, costUsd: 10 })).toBeNull();
  expect(subAgentsPercent({ subAgents, costUsd: null })).toBeNull();
});
