import { describe, expect, it } from "vitest";

import type { AnalysisGlance, AnalysisResults, KnowledgeFind, LanguageFind, ListItem, StepTold, StreamState } from "../../../shared/analysis-runs.ts";
import type { Session } from "../../../shared/sessions.ts";
import { analyzedText, compared, droppedOf, fateOf, gaveText, lineOf, mayAnalyze, menuOfferOf, offerOf, piecesOf, stepRows, stepText, subAgentsPercent, whyText, withMark } from "./results-model.ts";

const NOW = new Date(2026, 11, 26, 15, 0);
const local = (day: number, hour: number, minute = 0): string => new Date(2026, 11, day, hour, minute).toISOString();
const SINCE = local(14, 9);

const session = (patch: object = {}): Session => ({ id: "a", kind: "yours", reported: null, summary: { firstMessage: { text: "Read the questions aloud" } }, record: { status: "done", moved: { to: "done", at: local(20, 9) } }, ...patch }) as unknown as Session;
const stream = (patch: Partial<StreamState> = {}): StreamState => ({ stream: "knowledge", state: "waiting", readAt: null, counts: {}, ...patch }) as StreamState;
const item = (state: ListItem["state"], ...streams: Partial<StreamState>[]): ListItem => ({ source: { kind: "session", id: "a" }, title: "A", project: null, state, asked: false, at: local(26, 3, 7), streams: streams.map(stream), spent: null }) as unknown as ListItem;
const glance = (found: ListItem | null, patch: Partial<AnalysisGlance> = {}): AnalysisGlance => ({ item: found, gave: { pieces: 0, language: 0, suggestions: 0 }, failedAt: null, left: [], since: SINCE, next: null, ...patch });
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
    ["failed", session(), glance(item("failed", { state: "failed", attempts: 3, reason: "the session is very long" })), "The analysis failed. Today, 03:07. Tried 3 times. The session is very long."],
    ["failed with no reason", session(), glance(item("failed", { state: "failed" })), "The analysis failed. Today, 03:07."],
    ["read", session(), glance(item("analysed", { state: "analysed", readAt: local(26, 3, 3) })), null],
  ];
  it.each(cases)("%s", (_, of, seen, line) => expect(says(of, seen)).toBe(line));

  it("tells of a failure after an earlier reading too", () => {
    expect(says(session(), glance(item("failed", { state: "failed", readAt: local(20, 3) })))).toContain("The analysis failed");
  });
});

describe("what can be started", () => {
  const label = (of: Session, seen: AnalysisGlance): string | undefined => offerOf(of, seen)?.label;
  it("goes by the kind and the state", () => {
    expect(label(session({ record: { status: "active" } }), glance(null))).toBe("Analyze now");
    expect(label(session(), glance(item("running", { state: "running" })))).toBeUndefined();
    expect(label(session({ kind: "test" }), glance(null))).toBeUndefined();
    expect(offerOf(session(), glance(item("failed", { state: "failed" })))).toMatchObject({ how: "retry", label: "Try again" });
    expect(offerOf(session(), glance(item("failed", { stream: "facts", state: "failed" }, { state: "analysed", readAt: SINCE })))).toMatchObject({ how: "facts" });
    expect(offerOf(session(), glance(item("analysed", { state: "analysed", readAt: SINCE })))).toMatchObject({ how: "again", label: "Analyze again" });
    expect(offerOf(session(), glance(null, { left: [{ stream: "knowledge", why: "gone" }] }))?.off).toBe("Choose another graph folder in Settings first");
    expect(mayAnalyze(session({ kind: "crew", reported: { role: { id: "crewmate" } } }))).toBe(true);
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
  expect(stepText(running)).toBe("Step 4 of 6: Review, part 2 of 9");
  expect(analyzedText(running, NOW).text).toBe("Analyzed today, 03:03 · being analyzed now, step 4 of 6: Review, part 2 of 9");
  expect(gaveText({ pieces: 12, language: 1, suggestions: 0 })).toBe("12 pieces · 1 language find");
  expect(gaveText({ pieces: 0, language: 0, suggestions: 0 })).toBe("Nothing worth keeping");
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
    expect(fateOf(find(1, { verdict: "repeat", graph: null })).text).toBe("Known, said again");
    expect(fateOf(find(1, { signal: null, verdict: null })).text).toBe("Not in the graph yet");
  });

  it("puts what needs a look first, of the reading that holds only", () => {
    const knowledge = [find(1), find(2, { verdict: "repeat" }), find(3, { verdict: "replaces" }), find(4, { verdict: "contradicts", graph: null }), find(5, { decision: "drop", signal: null }), find(6, { decision: "same", signal: null }), find(7, { reading: 2 })];
    expect(piecesOf(results({ knowledge })).map((one) => one.find.id)).toEqual([4, 3, 1, 2]);
    expect(droppedOf(results({ knowledge })).map(({ id }) => id)).toEqual([5]);
  });

  it("is marked wherever the same piece is said", () => {
    const mark = { note: "No", markedAt: SINCE };
    const marked = withMark(results({ knowledge: [find(1), find(2, { signal: "sig-000001" }), find(3)] }), { kind: "knowledge", id: 1, mark });
    expect(marked.knowledge.map((one) => one.mark)).toEqual([mark, mark, null]);
  });
});

describe("the user's words beside the better ones", () => {
  const changed = (yours: string, better: string): string[][] => Object.values(compared(yours, better)).map((words) => words.filter((word) => word.changed).map(({ text }) => text));
  it("marks what is not in both", () => {
    expect(changed("The tiles is still grey when I am go offline.", "The tiles are still grey when I go offline.")).toEqual([["is", "am"], ["are"]]);
    expect(compared("Please control it", "Please check it").better).toEqual([{ text: "Please ", changed: false }, { text: "check", changed: true }, { text: " it", changed: false }]);
  });
  it("marks nothing in another sentence, an empty or an endless one", () => {
    expect(changed("Blurry is fine, and the button is strange", "First tell me the size")).toEqual([[], []]);
    expect(changed("", "Something")).toEqual([[], []]);
    expect(changed("a ".repeat(500), "b ".repeat(500))).toEqual([[], []]);
  });
  it("says what it is a case of, and what the user changed of an agent's words", () => {
    const of = { habit: "preposition after a verb", situation: null, draft: { text: "It depends on you", change: "worse" } } as unknown as LanguageFind;
    expect(whyText(of)).toEqual(["Preposition after a verb", "The agent wrote “It depends on you”, and the agent’s was better"]);
  });
});

describe("how it was analyzed", () => {
  const step = (name: string, patch: Partial<StepTold> = {}): StepTold => ({ stream: name === "language" ? "language" : "knowledge", step: name, piece: 1, state: "done", startedAt: local(26, 3, 0), endedAt: local(26, 3, 4), failure: null, skill: "2", spent: null, ...patch }) as StepTold;
  const readings = [{ stream: "knowledge", number: 1, pieces: { from: 1, through: 2 } }, { stream: "language", number: 1, pieces: { from: 5, through: 5 } }];
  const spent = { tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }, costUsd: null };

  it("puts the goes and parts of a step together", () => {
    const rows = stepRows(results({ readings, knowledge: [find(1), find(2, { decision: "drop", signal: null, verdict: null }), find(3, { verdict: "repeat" })], steps: [step("extract", { spent }), step("extract", { piece: 2, state: "failed", skill: null }), step("extract", { piece: 2, skill: "3", spent }), step("review"), step("merge"), step("language", { piece: 5 }), step("extract", { piece: 9 })] }));
    expect(rows.map(({ name, gave, by, ms, tokens }) => [name, gave, by, ms === null ? null : ms / 60_000, tokens])).toEqual([
      ["Read the session", "2 parts to read", "The app", null, null],
      ["Facts", "Not counted yet", "The app", null, null],
      ["Knowledge", "3 pieces found", "Knowledge 2, 3", 12, 20],
      ["Review", "Dropped 1", "Reviewer 2", 4, null],
      ["Merge", "1 new · 1 repeat, added as proof", "Merger 2", 4, null],
      ["Language", "0 finds", "Language 2", 4, null],
    ]);
  });

  it("says where it stopped, and has no row for a step that did not come", () => {
    const failed = item("failed", { state: "failed", step: "review" } as never);
    const rows = stepRows(results({ item: failed, readings, steps: [step("extract"), step("review", { state: "failed", skill: null })] }));
    expect(rows.slice(2).map(({ name, gave, stopped }) => [name, gave, stopped])).toEqual([["Knowledge", "0 pieces found", false], ["Review", "Stopped here", true]]);
  });
});

it("tells the share of the sub-agents only when every cost is known", () => {
  const subAgents = [{ costUsd: 1 }, { costUsd: 1.2 }] as never;
  expect(subAgentsPercent({ subAgents, costUsd: 10 })).toBe(22);
  expect(subAgentsPercent({ subAgents: [{ costUsd: null }] as never, costUsd: 10 })).toBeNull();
  expect(subAgentsPercent({ subAgents, costUsd: null })).toBeNull();
});
