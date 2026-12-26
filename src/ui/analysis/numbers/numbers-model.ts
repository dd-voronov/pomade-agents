// What the Numbers page says, as pure functions of the answer (docs/CONTRACTS.md "Numbers"): the four measures, the weeks as a chart, what a
// period is compared with, and what stands out in a session.

import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import type { Cost, ExpensiveSession, Numbers, NumbersAnswer, NumbersPeriod, NumbersWeek, StandsOut, ToolNumbers } from "../../../shared/numbers.ts";
import { SESSION_KINDS } from "../../../shared/session-kinds.ts";
import { KIND_LABELS } from "../../sessions/kind-model.ts";
import { clockOf, costText, countText, dayText, durationText, numberText, tokensText, weekdayText } from "../parts/format.ts";
import { OTHER_SLOT, WORKSPACE_SLOT, type Slots } from "./slots.ts";

export const PERIOD_LABELS: Record<NumbersPeriod, string> = { "this-week": "This week", "last-week": "Last week", "30-days": "30 days", all: "All" };

/** A total one can choose for the bars. */
export type Measure = "cost" | "work" | "effort" | "sessions";
export const MEASURES: readonly Measure[] = ["cost", "work", "effort", "sessions"];
export const MEASURE_LABELS: Record<Measure, string> = { cost: "Cost", work: "Agent work time", effort: "Your effort", sessions: "Sessions" };
export const WEEKLY_LABELS: Record<Measure, string> = { cost: "Cost per week", work: "Agent work time per week", effort: "Your messages per week", sessions: "Sessions per week" };

export const NONE = "—";

export const valueOf = (measure: Measure, { costUsd, workMs, messages, sessions }: Numbers): number => ({ cost: costUsd ?? 0, work: workMs, effort: messages, sessions })[measure];

const workText = (ms: number): string => (ms === 0 ? "0m" : durationText(ms));
/** A value of `measure` that is known. */
export const measureText = (measure: Measure, value: number): string => (measure === "cost" ? costText(value) : measure === "work" ? workText(value) : numberText(value));

/** None of the sessions is counted, so nothing but their cost is known. */
const onlyCost = ({ sessions, uncounted }: Numbers): boolean => sessions > 0 && uncounted === sessions;
/** The value of `measure`, or that it is not known. */
export function shownValue(measure: Measure, numbers: Numbers): string {
  if (measure === "cost" ? numbers.costUsd === null : measure !== "sessions" && onlyCost(numbers)) return NONE;
  return measureText(measure, valueOf(measure, numbers));
}
export const wordsText = (numbers: Numbers): string => (onlyCost(numbers) ? NONE : numberText(numbers.words));

export const tokensOf = ({ tokens }: Pick<Cost, "tokens">): number => tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;

const tokenCount = (tokens: number): string => `${tokensText(tokens)} ${tokens === 1 ? "token" : "tokens"}`;

/** The tooltip of a cost that leaves something out. */
export const unpricedTitle = ({ unpricedTokens }: Cost): string | undefined => (unpricedTokens === 0 ? undefined : `${tokenCount(unpricedTokens)} ran on a model whose price is not known: they are not in this cost`);

/** "57m a session", of those whose work is counted. */
export function perSessionText(numbers: Numbers): string {
  if (numbers.sessions === 0) return "no session";
  return onlyCost(numbers) ? "not counted" : `${workText(numbers.workMs / (numbers.sessions - numbers.uncounted))} a session`;
}

// ── Beside the time before ──────────────────────────────────────────────────

/** "the week of Sep 28": the first in which something happened; `null`: nothing did. */
const firstWeek = ({ weeks }: NumbersAnswer, now: Date): string | null => (weeks[0] === undefined || weeks[0].parts.length === 0 ? null : `the week of ${dayText(weeks[0].monday, now)}`);

/** What a period is compared with, as the toolbar says it: `lead` goes where there is little room. */
export function comparedText(period: NumbersPeriod, answer: NumbersAnswer, now: Date): { lead: string; text: string } {
  const lead = "compared with ";
  switch (period) {
    case "all": {
      const since = firstWeek(answer, now);
      return { lead: "", text: since === null ? "everything" : `everything since ${since}` };
    }
    case "30-days":
      return { lead, text: "the 30 days before" };
    case "last-week":
      return { lead, text: "the week before" };
    case "this-week": {
      const until = new Date(answer.before?.to ?? NaN);
      // Up to midnight after Sunday it is all of last week.
      const whole = Number.isNaN(until.getTime()) || (until.getDay() === 1 && clockOf(until) === "00:00");
      return { lead, text: whole ? "last week" : `last week by ${weekdayText(until)}, ${clockOf(until)}` };
    }
  }
}

/** The last line of a total: how much it changed, `null` where that says nothing, and from what. */
export function changeText(measure: Measure, answer: NumbersAnswer, now: Date): { change: string | null; rest: string } {
  const { total, before } = answer;
  if (before === null) {
    const since = firstWeek(answer, now);
    return { change: null, rest: since === null ? "nothing yet" : `since ${since}` };
  }
  const was = valueOf(measure, before.total);
  if (was === 0) return { change: null, rest: "nothing before" };
  const rest = `from ${measureText(measure, was)}`;
  if (shownValue(measure, total) === NONE) return { change: null, rest };
  const percent = Math.round(((valueOf(measure, total) - was) / was) * 100);
  return { change: `${percent > 0 ? "↑" : percent < 0 ? "↓" : "="} ${numberText(Math.abs(percent))}%`, rest };
}

// ── The weeks as bars ───────────────────────────────────────────────────────

/** What a color stands for: a project or a kind. */
export interface Series {
  key: string;
  name: string;
  /** Its color, `--series-<slot>`. */
  slot: number;
}

const OTHER: Series = { key: "other", name: "Other projects", slot: OTHER_SLOT };
export const projectNameOf = (id: string, names: ReadonlyMap<string, string> | null): string => (id === WORKSPACE_PROJECT_ID ? "Workspace, no project" : (names?.get(id) ?? id));
export const slotOf = (project: string, slots: Slots): number => (project === WORKSPACE_PROJECT_ID ? WORKSPACE_SLOT : (slots[project] ?? OTHER_SLOT));

export interface Part {
  series: Series;
  value: number;
}

export interface WeekShown {
  monday: string;
  /** In the order of the series, the lowest first. */
  parts: Part[];
  total: number;
  /** Some of it is in the period. */
  counted: boolean;
}

export interface Chart {
  weeks: WeekShown[];
  /** The series that have something in any week, in their order. */
  series: Series[];
  /** The top of the axis. */
  max: number;
}

export function chartOf({ weeks, split }: Pick<NumbersAnswer, "weeks" | "split">, measure: Measure, slots: Slots, names: ReadonlyMap<string, string> | null): Chart {
  const seriesOf = (key: string): Series => {
    if (split === "kind") {
      const kind = SESSION_KINDS.find((one) => one === key);
      return { key, name: kind === undefined ? key : KIND_LABELS[kind], slot: kind === undefined ? OTHER_SLOT : SESSION_KINDS.indexOf(kind) + 1 };
    }
    const slot = slotOf(key, slots);
    return slot === OTHER_SLOT ? OTHER : { key, name: projectNameOf(key, names), slot };
  };
  const used = new Map<string, Series>();
  const shown = weeks.map(({ monday, inPeriod, parts }: NumbersWeek): WeekShown => {
    const sums = new Map<string, Part>();
    for (const part of parts) {
      const value = valueOf(measure, part);
      if (value === 0) continue;
      const series = seriesOf(part.key);
      used.set(series.key, series);
      sums.set(series.key, { series, value: value + (sums.get(series.key)?.value ?? 0) });
    }
    const all = [...sums.values()].sort((a, b) => a.series.slot - b.series.slot);
    return { monday, parts: all, total: all.reduce((sum, { value }) => sum + value, 0), counted: inPeriod !== "none" };
  });
  return { weeks: shown, series: [...used.values()].sort((a, b) => a.slot - b.slot), max: axisTop(Math.max(0, ...shown.map(({ total }) => total)), measure) };
}

const HOUR = 3_600_000;

/** A round number at or above `max` whose half is round too. */
export function axisTop(max: number, measure: Measure): number {
  const unit = measure === "work" ? HOUR : 1;
  const isCount = measure === "effort" || measure === "sessions";
  const half = Math.max(max / unit, isCount ? 2 : 1) / 2;
  const power = 10 ** Math.floor(Math.log10(half));
  const step = (isCount ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10]).find((one) => one * power >= half) ?? 10;
  return step * power * 2 * unit;
}

/** A value on the axis: "$200", "2.5h", "40". */
export function axisText(value: number, measure: Measure): string {
  if (value === 0) return "0";
  if (measure === "effort" || measure === "sessions") return numberText(value);
  const n = measure === "work" ? value / HOUR : value;
  if (measure === "work") return n < 1 ? durationText(value) : `${Number.isInteger(n) ? numberText(n) : n.toFixed(1)}h`;
  return `$${Number.isInteger(n) ? numberText(n) : n.toFixed(2)}`;
}

/** The day under a bar, without its year. */
export const weekLabel = (monday: string): string => dayText(monday, new Date(`${monday}T00:00:00`));

/** Every how many weeks a day stands under the bars, so that twelve do at most. */
export const labelEvery = (weeks: number): number => Math.max(1, Math.ceil(weeks / 12));

/** All of a week in one sentence, for who does not see the bars. */
export function weekText({ monday, parts, total }: WeekShown, measure: Measure, now: Date): string {
  const head = `Week of ${dayText(monday, now)}: ${measureText(measure, total)}`;
  return parts.length === 0 ? head : `${head}. ${parts.map(({ series, value }) => `${series.name} ${measureText(measure, value)}`).join(", ")}`;
}

// ── What stands out in a session ────────────────────────────────────────────

const percentText = (share: number): string => `${Math.round(share * 100)}%`;

function outText(one: StandsOut): string {
  switch (one.what) {
    case "sub-agents":
      return `${one.count === null ? "Sub-agents" : countText(one.count, "sub-agent")} took ${percentText(one.share)} of it`;
    case "model":
      return `${one.model}, an expensive model, took ${percentText(one.share)} of it`;
    case "tests":
      return `Tests ran for ${durationText(one.ms)}`;
    case "tools":
      return `${durationText(one.ms)} of waiting for tools`;
    case "compactions":
      return `The context was full ${countText(one.count, "time")}`;
    case "messages":
      return `${countText(one.count, "message")} of yours, more than usual`;
  }
}

/** The two things that explain its price best; without any, what is known of it. */
export function standsOutText(session: ExpensiveSession): string {
  const [first, second] = session.standsOut.map(outText);
  if (first !== undefined) return second === undefined ? first : `${first}, ${second.charAt(0).toLowerCase()}${second.slice(1)}`;
  if (session.uncounted > 0) return "Only its cost is known";
  return `Nothing unusual: ${session.messages === 0 ? "" : `${countText(session.messages, "message")} of yours, `}${workText(session.workMs)} of work`;
}

// ── By tool ─────────────────────────────────────────────────────────────────

/** What the agents' tools do, by the names Claude Code and Codex give them. */
const TOOL_GROUPS: Record<string, readonly string[]> = {
  "Run a command": ["Bash", "BashOutput", "exec_command", "shell", "shell_command", "local_shell", "exec", "write_stdin"],
  "Read a file": ["Read", "NotebookRead", "view_image"],
  "Change a file": ["Edit", "Write", "MultiEdit", "NotebookEdit", "apply_patch"],
  "Search the files": ["Grep", "Glob"],
  "Look on the web": ["WebSearch", "WebFetch", "web_search"],
};
const GROUP_OF = new Map(Object.entries(TOOL_GROUPS).flatMap(([group, names]) => names.map((name) => [name, group] as const)));

/** `mcp__server__do_this` → "do_this (server)". */
function toolName(name: string): string {
  const group = GROUP_OF.get(name);
  if (group !== undefined) return group;
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [];
  return server === undefined || tool === undefined ? name : `${tool} (${server})`;
}

export interface ToolRow {
  name: string;
  calls: number;
  ms: number;
}

/** The tools that do the same together, the longest first. */
export function toolRows(tools: readonly ToolNumbers[]): ToolRow[] {
  const rows = new Map<string, ToolRow>();
  for (const { name, calls, ms } of tools) {
    const told = toolName(name);
    const row = rows.get(told);
    rows.set(told, { name: told, calls: calls + (row?.calls ?? 0), ms: ms + (row?.ms ?? 0) });
  }
  return [...rows.values()].sort((a, b) => b.ms - a.ms || b.calls - a.calls);
}

// ── What the sums hold ──────────────────────────────────────────────────────

/** The lines under everything: why the sum is not that of the Sessions table, and what is missing here. */
export function whyLines({ leftOut, total, undated, uncounted }: NumbersAnswer, period: NumbersPeriod): string[] {
  const { sessions, costUsd } = leftOut;
  const cost = costUsd === null ? "" : `, ${costText(costUsd)}`;
  const lines = [`Every session counts here, whatever its status or kind: its tokens were spent. The Table leaves Done–skip/Failed out of its sum. ${sessions === 0 ? "There is none in this time." : `In this time that is ${countText(sessions, "session")}${cost}.`}`];
  const known = uncounted.failed + uncounted.withoutCopy;
  if (known > 0) lines.push(`Of ${countText(known, "session")} only the cost is known: the app keeps no copy to count from, or cannot read it.`);
  if (total.unpricedTokens > 0) lines.push(`${tokenCount(total.unpricedTokens)} ran on a model whose price is not known, so the true cost is higher.`);
  if (period !== "all" && undated !== null) lines.push(`${undated.costUsd === null ? tokenCount(tokensOf(undated)) : costText(undated.costUsd)} has no date and is only in All.`);
  return lines;
}
