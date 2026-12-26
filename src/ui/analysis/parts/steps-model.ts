// The steps a session or a document goes through, as the user reads them: what each gave, who did it, how long it took and what it spent. The app
// reads and counts; the rest is done by agents, a piece at a time, so a step here is all the goes at it since the source was last begun.

import type { AnalysisResults, KnowledgeFind, LanguageFind, ListItem, StepTold, StreamState } from "../../../shared/analysis-runs.ts";
import type { Stream } from "../../../shared/analysis.ts";
import type { Outcome } from "../../../shared/graph-page.ts";
import type { TokenTotals } from "../../../shared/sessions.ts";
import { modelLabel } from "../../roster/list/roster-model.ts";
import { countText } from "./format.ts";

const BY_AGENTS: readonly { stream: Stream; step: string; name: string; skill: string }[] = [
  { stream: "knowledge", step: "extract", name: "Knowledge", skill: "Knowledge" },
  { stream: "knowledge", step: "review", name: "Review", skill: "Reviewer" },
  { stream: "knowledge", step: "merge", name: "Merge", skill: "Merger" },
  { stream: "language", step: "language", name: "Language", skill: "Language" },
];

/** Those of the streams that read it: a crewmate's session has no Language, a document only that. */
const agentsSteps = (streams: readonly StreamState[]): typeof BY_AGENTS => BY_AGENTS.filter(({ stream }) => streams.some((one) => one.stream === stream && one.state !== "skipped"));
const readName = ({ source }: Pick<ListItem, "source">): string => (source.kind === "document" ? "Read the document" : "Read the session");
const ownSteps = (item: Pick<ListItem, "source">): string[] => [readName(item), ...(item.source.kind === "document" ? [] : ["Facts"])];

const partText = (piece: StreamState["piece"]): string => (piece === undefined || piece.parts < 2 ? "" : `, part ${piece.part} of ${piece.parts}`);

/** "Step 3 of 6: Knowledge, part 2 of 9". */
export function stepText(item: ListItem): string {
  const agents = agentsSteps(item.streams);
  const own = ownSteps(item);
  const now = item.streams.find(({ state }) => state === "running") ?? item.streams.find(({ state, step }) => state === "waiting" && step !== undefined);
  const at = agents.findIndex(({ stream, step }) => stream === now?.stream && step === now.step);
  if (at < 0) return "An agent reads it";
  return `Step ${own.length + at + 1} of ${own.length + agents.length}: ${agents[at]?.name ?? ""}${partText(now?.piece)}`;
}

/** One of the numbers of a merge: what became of so many finds. */
export interface MergePart {
  /** `null`: not merged yet. */
  outcome: Outcome["verdict"] | null;
  count: number;
  text: string;
  /** The rest of the words, left out where there is little room. */
  rest: string;
}

export interface StepRow {
  name: string;
  gave: string;
  /** Of a session's merge, whose pieces the Graph finds by the session and by what became of them. */
  merged?: MergePart[];
  /** Of a session's language: the finds that hold, to be read. */
  finds?: LanguageFind[];
  /** "The app", or the skill with its version. */
  by: string;
  /** The model it was done on; empty: not known, or the app did it. */
  on: string;
  /** `null`: not known. */
  ms: number | null;
  tokens: TokenTotals | null;
  /** `running`: it goes on now; `stopped`: it failed here. */
  at?: "running" | "stopped";
}

const sum = (all: readonly number[]): number => all.reduce((a, b) => a + b, 0);

function spentOn(works: readonly StepTold[]): Pick<StepRow, "ms" | "tokens"> {
  const times = works.flatMap(({ ms }) => ms ?? []);
  const spent = works.flatMap((work) => (work.spent === null ? [] : [work.spent.tokens]));
  const of = (kind: keyof TokenTotals): number => sum(spent.map((tokens) => tokens[kind]));
  return {
    ms: times.length === 0 ? null : sum(times),
    tokens: spent.length === 0 ? null : { input: of("input"), output: of("output"), cacheRead: of("cacheRead"), cacheWrite: of("cacheWrite") },
  };
}

/** What became of the pieces the review left; the numbers add up to them. */
function mergeParts(finds: readonly Pick<KnowledgeFind, "decision" | "verdict" | "signal">[]): MergePart[] {
  const kept = finds.filter(({ decision }) => decision === "keep");
  const of = (verdict: KnowledgeFind["verdict"]): number => kept.filter((find) => find.verdict === verdict).length;
  const [fresh, repeat, replaces, contradicts, left] = [of("new"), of("repeat"), of("replaces"), of("contradicts"), of(null)];
  // Several finds may repeat one piece, and the Graph has that once.
  const known = kept.flatMap(({ verdict, signal }) => (verdict === "repeat" && signal != null ? [signal] : []));
  const repeated = new Set(known).size;
  const parts: MergePart[] = [
    { outcome: "new", count: fresh, text: `${fresh} new`, rest: "" },
    { outcome: "repeat", count: repeat, text: `${countText(repeat, "repeat")}${known.length === repeat && repeated < repeat ? ` of ${countText(repeated, "piece")}` : ""}`, rest: "" },
    { outcome: "replaces", count: replaces, text: `${replaces} replaced`, rest: " an older one" },
    { outcome: "contradicts", count: contradicts, text: `${contradicts} ${contradicts === 1 ? "contradicts" : "contradict"}`, rest: " one" },
    { outcome: null, count: left, text: `${left} not merged yet`, rest: "" },
  ];
  return parts.filter(({ count }) => count > 0);
}
const mergedText = (parts: readonly MergePart[]): string => (parts.length === 0 ? "Nothing to add" : parts.map(({ text, rest }) => text + rest).join(" · "));
export const mergeText = (finds: Parameters<typeof mergeParts>[0]): string => mergedText(mergeParts(finds));

function reviewText(finds: readonly KnowledgeFind[]): string {
  const of = (decision: KnowledgeFind["decision"]): number => finds.filter((find) => find.decision === decision).length;
  const [dropped, same, left] = [of("drop"), of("same"), of(null)];
  if (finds.length === 0) return "Nothing to review";
  return [dropped === 0 ? "Dropped nothing" : `Dropped ${dropped}`, ...(same > 0 ? [`${same} said twice`] : []), ...(left > 0 ? [`${left} not reviewed yet`] : [])].join(" · ");
}

/** The rows of the table; the steps that were not begun are left out. */
export function stepsOf({ item, facts, readings, shown, knowledge, language, steps }: AnalysisResults): StepRow[] {
  const byApp = { by: "The app", on: "", ms: null, tokens: null };
  /** The reading a stream is at a step of, else the one whose finds hold. */
  const readingOf = (stream: Stream): AnalysisResults["readings"][number] | undefined => {
    const all = readings.filter((one) => one.stream === stream && one.pieces !== null);
    const goesOn = item.streams.some((one) => one.stream === stream && one.step !== undefined);
    return (goesOn ? undefined : all.find(({ number }) => number === shown[stream])) ?? all.at(-1);
  };
  const parts = (stream: Stream): number => {
    const pieces = readingOf(stream)?.pieces;
    return pieces == null ? 0 : pieces.through - pieces.from + 1;
  };
  const agents = agentsSteps(item.streams);
  const reads = [...new Set(agents.map(({ stream }) => stream))].filter((stream) => parts(stream) > 0);
  const [one, other] = reads.map(parts);
  const unread = item.streams.find(({ state, step }) => state === "failed" && step === undefined);
  const read: StepRow = {
    name: readName(item),
    gave: one === undefined ? "Nothing new to read" : other === undefined || other === one ? `${countText(one, "part")} to read` : `${countText(one, "part")} to read, ${other} for language`,
    ...byApp,
  };
  const counted: StepRow[] = item.source.kind === "document" ? [] : [{ name: "Facts", gave: facts === null ? "Not counted yet" : "Times, tests, sub-agents", ...byApp }];
  if (unread?.stream === "facts") counted.splice(0, 1, { name: "Facts", gave: "Stopped here", ...byApp, at: "stopped" });
  else if (unread !== undefined && one === undefined) return [{ ...read, gave: "Stopped here", at: "stopped" }, ...counted];

  const rows = agents.flatMap(({ stream, step, name, skill }): StepRow[] => {
    const pieces = readingOf(stream)?.pieces;
    const works = steps.filter((work) => work.stream === stream && work.step === step && pieces != null && work.piece >= pieces.from && work.piece <= pieces.through);
    const state = item.streams.find((other) => other.stream === stream);
    const here = state?.step === step;
    if (works.length === 0 && !here && state?.state !== "analysed") return [];
    const number = readingOf(stream)?.number;
    const finds = knowledge.filter(({ reading }) => reading === number);
    const versions = [...new Set(works.flatMap((work) => work.skill ?? []))].join(", ");
    const models = [...new Set(works.flatMap((work) => (work.model === null ? [] : [modelLabel(work.model)])))].join(", ");
    const row = { name, by: works.length === 0 ? "" : `${skill} ${versions}`.trim(), on: models, ...spentOn(works) };
    if (here && state.state === "running") return [{ ...row, gave: `Running now${partText(state.piece)}`, at: "running" }];
    if (here && state.state === "failed") return [{ ...row, gave: `Stopped here${partText(state.piece)}`, at: "stopped" }];
    if (here && state.state === "waiting") return [{ ...row, gave: `Comes next${partText(state.piece)}` }];
    // The Graph and the popup know only the reading that holds.
    const holds = item.source.kind === "session" && number !== undefined && number === shown[stream];
    switch (step) {
      case "extract":
        return [{ ...row, gave: finds.length === 0 ? "Nothing found" : `${countText(finds.length, "piece")} found` }];
      case "review":
        return [{ ...row, gave: reviewText(finds) }];
      case "merge": {
        const merged = mergeParts(finds);
        return [{ ...row, gave: mergedText(merged), ...(holds && merged.length > 0 ? { merged } : {}) }];
      }
      default: {
        const said = language.filter(({ reading }) => reading === number);
        return [{ ...row, gave: countText(said.length, "find"), ...(holds && said.length > 0 ? { finds: said } : {}) }];
      }
    }
  });
  return [read, ...counted, ...rows];
}
