import { describe, expect, it } from "vitest";

import type { AnalysisResults, KnowledgeFind, ListItem, StepTold, StreamState } from "../../../shared/analysis-runs.ts";
import type { SessionFacts } from "../../../shared/analysis.ts";
import { mergeText, stepText, stepsOf } from "./steps-model.ts";

const stream = (patch: Partial<StreamState> = {}): StreamState => ({ stream: "knowledge", state: "analysed", readAt: "2026-12-20T04:00:00.000Z", counts: {}, ...patch });
const item = (streams: StreamState[], patch: Partial<ListItem> = {}): ListItem => ({ source: { kind: "session", id: "a" }, title: "A quiz", project: null, state: "analysed", asked: false, at: null, streams, spent: null, ...patch });
const work = (patch: Partial<StepTold>): StepTold =>
  ({ work: 1, run: 1, stream: "knowledge", step: "extract", piece: 1, state: "done", startedAt: "2026-12-20T03:00:00.000Z", endedAt: "2026-12-20T03:10:00.000Z", skill: "0.1.0", model: null, ms: 600_000, reason: null, spent: { tokens: { input: 1000, output: 200, cacheRead: 9000, cacheWrite: 30 }, costUsd: null }, ...patch }) as StepTold;
const find = (id: number, decision: KnowledgeFind["decision"], verdict: KnowledgeFind["verdict"] = null, reading = 1): KnowledgeFind => ({ id, piece: 1, reading, find: `s${id}`, type: "fact", text: "", quote: "", line: 1, saidAt: null, decision, decisionReason: null, sameAs: null, verdict, mark: null }) as unknown as KnowledgeFind;
const reading = (number: number, from: number, through: number, of: "knowledge" | "language" = "knowledge"): AnalysisResults["readings"][number] => ({ stream: of, number, pieces: { from, through } }) as unknown as AnalysisResults["readings"][number];
const results = (patch: Partial<AnalysisResults>): AnalysisResults => ({ item: item([stream()]), facts: {} as SessionFacts, readings: [reading(1, 1, 1)], shown: {}, knowledge: [], language: [], steps: [], ...patch }) as AnalysisResults;
const gave = (of: AnalysisResults): [string, string][] => stepsOf(of).map((row) => [row.name, row.gave]);

describe("the steps", () => {
  it("of a session tell what each gave, who did it and what it took", () => {
    const rows = stepsOf(
      results({
        item: item([stream(), stream({ stream: "language" })]),
        readings: [reading(1, 1, 2), reading(1, 1, 1, "language")],
        knowledge: [find(1, "keep", "new"), find(2, "keep", "repeat"), find(3, "drop"), find(4, "same")],
        steps: [work({}), work({ piece: 2, skill: "0.2.0", model: "claude-sonnet-5" }), work({ step: "review", model: "claude-opus-4-8" }), work({ step: "merge" }), work({ stream: "language", step: "language" })],
      }),
    );
    expect(rows.map(({ name, gave, by, on }) => [name, gave, by, on])).toEqual([
      ["Read the session", "2 parts to read, 1 for language", "The app", ""],
      ["Facts", "Times, tests, sub-agents", "The app", ""],
      ["Knowledge", "4 pieces found", "Knowledge 0.1.0, 0.2.0", "sonnet-5"],
      ["Review", "Dropped 1 · 1 said twice", "Reviewer 0.1.0", "opus-4.8"],
      ["Merge", "1 new · 1 repeat", "Merger 0.1.0", ""],
      ["Language", "0 finds", "Language 0.1.0", ""],
    ]);
    expect(rows[2]).toMatchObject({ ms: 1_200_000, tokens: { input: 2000, output: 400, cacheRead: 18_000, cacheWrite: 60 } });
  });

  it("of a document are two", () => {
    const of = results({ item: item([stream({ stream: "language" })], { source: { kind: "document", id: "a.md" } }), facts: null, readings: [reading(1, 1, 1, "language")] });
    expect(gave(of).map(([name]) => name)).toEqual(["Read the document", "Language"]);
  });

  it("are those of the last reading only", () => {
    const of = results({ readings: [reading(1, 1, 1), reading(2, 2, 2)], knowledge: [find(1, "keep", "new", 1), find(2, "keep", "repeat", 2)], steps: [work({ step: "merge" }), work({ step: "merge", piece: 2, skill: "0.3.0" })] });
    expect(stepsOf(of).at(-1)).toMatchObject({ name: "Merge", gave: "1 repeat", by: "Merger 0.3.0" });
  });

  it("are those of the reading whose finds hold, until the next one is at a step", () => {
    const readings = [reading(1, 1, 1), reading(2, 2, 2)];
    const steps = [work({ skill: "0.1.0" }), work({ piece: 2, skill: "0.3.0" })];
    const by = (state: Partial<StreamState>): string | undefined => stepsOf(results({ item: item([stream(state)]), readings, steps, shown: { knowledge: 1 } })).find(({ name }) => name === "Knowledge")?.by;
    expect(by({ state: "waiting" })).toBe("Knowledge 0.1.0");
    expect(by({ state: "running", step: "extract" })).toBe("Knowledge 0.3.0");
  });

  it("end where it runs, stopped or goes on next, with the part", () => {
    const at = (patch: Partial<StreamState>): unknown => stepsOf(results({ item: item([stream({ step: "review", piece: { part: 2, parts: 3 }, ...patch })]), readings: [reading(1, 1, 3)] })).at(-1);
    expect(at({ state: "running" })).toMatchObject({ name: "Review", gave: "Running now, part 2 of 3", at: "running" });
    expect(at({ state: "failed" })).toMatchObject({ gave: "Stopped here, part 2 of 3", at: "stopped" });
    expect(at({ state: "waiting" })).toMatchObject({ gave: "Comes next, part 2 of 3" });
  });

  it("stop at the facts when those failed, and know no time that was not told", () => {
    expect(gave(results({ item: item([stream({ stream: "facts", state: "failed" })]), facts: null }))[1]).toEqual(["Facts", "Stopped here"]);
    const rows = stepsOf(results({ steps: [work({ state: "stopped", ms: null, spent: null })] }));
    expect(rows.find(({ name }) => name === "Knowledge")).toMatchObject({ ms: null, tokens: null });
  });
});

describe("the merge", () => {
  it("adds up to the pieces that were kept", () => {
    expect(mergeText([find(1, "keep", "new"), find(2, "keep", "new"), find(3, "keep", "repeat"), find(4, "keep", "replaces"), find(5, "keep", "contradicts"), find(6, "keep"), find(7, "drop")])).toBe(
      "2 new · 1 repeat · 1 replaced an older one · 1 contradicts one · 1 not merged yet",
    );
    expect(mergeText([find(1, "drop")])).toBe("Nothing to add");
  });
});

describe("what can be looked at", () => {
  const steps = [work({ step: "merge" }), work({ stream: "language", step: "language" })];
  const finds = [{ id: 1, reading: 1 }] as unknown as AnalysisResults["language"];
  const both = { item: item([stream(), stream({ stream: "language" })]), readings: [reading(1, 1, 1), reading(1, 1, 1, "language")], knowledge: [find(1, "keep", "new")], language: finds, steps };
  const looked = (patch: Partial<AnalysisResults>): unknown[] => stepsOf(results({ ...both, ...patch })).flatMap(({ merged, finds: said }) => [merged?.map(({ outcome }) => outcome), said].filter((one) => one !== undefined));

  it("is the merge and the language of the reading that holds", () => {
    expect(looked({ shown: { knowledge: 1, language: 1 } })).toEqual([["new"], finds]);
    expect(looked({ shown: {} })).toEqual([]);
    expect(looked({ shown: { knowledge: 1, language: 1 }, knowledge: [], language: [] })).toEqual([]);
  });

  it("is nothing of a document, whose finds show in its row", () => {
    expect(looked({ item: item([stream({ stream: "language" })], { source: { kind: "document", id: "a.md" } }), shown: { language: 1 } })).toEqual([]);
  });

  it("tells when several finds repeat one piece", () => {
    const repeat = (id: number, signal: string | null): KnowledgeFind => ({ ...find(id, "keep", "repeat"), signal });
    expect(mergeText([repeat(1, "a"), repeat(2, "a"), repeat(3, "b")])).toBe("3 repeats of 2 pieces");
    expect(mergeText([repeat(1, "a"), repeat(2, "b")])).toBe("2 repeats");
    expect(mergeText([repeat(1, "a"), repeat(2, null)])).toBe("2 repeats");
  });
});

describe("where one is that runs", () => {
  const both = (now: Partial<StreamState>): ListItem => item([stream({ state: "waiting", ...now }), stream({ stream: "language", state: "waiting" })]);
  it("is a number over the steps it has", () => {
    expect(stepText(both({ state: "running", step: "extract", piece: { part: 2, parts: 9 } }))).toBe("Step 3 of 6: Knowledge, part 2 of 9");
    expect(stepText(item([stream({ state: "running", step: "merge" }), stream({ stream: "language", state: "skipped" })]))).toBe("Step 5 of 5: Merge");
    expect(stepText(item([stream({ stream: "language", state: "running", step: "language" })], { source: { kind: "document", id: "a.md" } }))).toBe("Step 2 of 2: Language");
    expect(stepText(both({}))).toBe("An agent reads it");
  });
});
