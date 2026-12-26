// The technical facts of a session, counted from its copy: no model has a part in them. Tokens, dollars and turns are counted by the session
// store's own parser, so they are those of the session's summary when the copy is as new as the transcript.

import type { SessionFacts, SubAgentFacts, TestRunFacts, ToolFacts, TurnFacts } from "../../shared/analysis.ts";
import { beyondTurns } from "../stores/recorded.ts";
import type { SessionState } from "../stores/session-state.ts";
import { spentOf, sumOf, wholeUsage } from "../stores/timeline.ts";
import { mergeUsage } from "../stores/usage.ts";
import { activityOf, eachOnce, heldMs, testsMs } from "./activity.ts";
import { POLLING } from "./codex-reader.ts";
import { tokensOf, type ToolCall } from "./reading.ts";
import type { SessionRead } from "./session-reader.ts";
import { joined, lengthOf, spanBetween, without, type Span } from "./spans.ts";
import type { SubAgentWork, ToolRun } from "./sub-agent-work.ts";
import { cut, isTestRun, oneLine } from "./tools.ts";

/** Which rules count. Raise it when the same transcript gives other facts: those kept are then counted again. */
export const FACTS_RULES = 3;

const COMMAND_SHOWN = 200;
/** The beginning of a task says what it is about; whole ones run to pages. */
const TASK_SHOWN = 600;
const DIALOGS = new Set(["AskUserQuestion", "request_user_input"]);

export const wordsIn = (text: string): number => text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
const between = (from: string | null, to: string | null): number => (from === null || to === null ? 0 : Math.max(0, Date.parse(to) - Date.parse(from)));
/** How long a tool took; `null`: its end is not known. */
const lasted = ({ at, result }: ToolCall): number | null => (result === null || at === null || result.at === null ? null : between(at, result.at));

/** A sub-agent's transcript, read by the stores' parser. */
export interface SubAgentRead {
  /** Its id in the session: what the call that started it was told. */
  id: string;
  /** Its transcript, by its path in the copy. */
  path: string;
  state: SessionState;
  work: SubAgentWork;
}

const runOf = ({ id, name, at, result, use }: ToolCall): ToolRun => ({ id, name, at, end: result?.at ?? null, failed: result?.failed === true, command: use.command });

export type FactsSource = Pick<SessionFacts, "id" | "provider"> & { sha256: string; copiedAt: string };

export function factsOf(source: FactsSource, { reading, state, turns, lines }: SessionRead, subAgents: readonly SubAgentRead[]): SessionFacts {
  const calls = reading.events.filter((event): event is ToolCall => event.kind === "call" && event.line > reading.copiedThrough);
  const { hide } = reading.secrets;

  const tools = new Map<string, ToolFacts>();
  const testRuns: TestRunFacts[] = [];
  for (const call of calls) {
    const tool = tools.get(call.name) ?? { name: call.name, calls: 0, failed: 0, ms: 0, tokens: 0 };
    tool.calls += 1;
    tool.failed += call.result?.failed === true ? 1 : 0;
    tool.ms += lasted(call) ?? 0;
    tool.tokens += tokensOf(call.result?.chars ?? 0);
    tools.set(call.name, tool);
    const { command } = call.use;
    if (command !== undefined && isTestRun(command)) {
      testRuns.push({ line: call.line, at: call.at, what: cut(oneLine(hide(command)), COMMAND_SHOWN), ms: lasted(call), failed: call.result?.failed === true, background: call.background });
    }
  }

  let dialogMs = 0;
  let next = 0;
  const turnFacts = turns.map(({ line, at, by, end, tokens, costUsd }, i): TurnFacts => {
    const until = turns[i + 1]?.line ?? Infinity;
    let used = 0;
    let asking = 0;
    for (; next < calls.length && (calls[next] as ToolCall).line < until; next += 1) {
      const call = calls[next] as ToolCall;
      if (call.line < line) continue;
      used += 1;
      if (DIALOGS.has(call.name)) asking += lasted(call) ?? 0;
    }
    dialogMs += asking;
    return { line, at, by, workedMs: Math.max(0, between(at, end) - asking), waitedMs: between(turns[i - 1]?.end ?? null, at), tools: used, tokens, costUsd };
  });
  const waited = (by: TurnFacts["by"]): number => turnFacts.reduce((sum, turn) => sum + (turn.by === by ? turn.waitedMs : 0), 0);

  const own = wholeUsage(state.timeline);
  const usage = structuredClone(own);
  for (const sub of subAgents) mergeUsage(usage, wholeUsage(sub.state.timeline));
  const beyond = sumOf(beyondTurns(state, source.id, subAgents.map((sub) => sub.state)));

  const wrote: { at: string | null; messages: number; words: number }[] = [];
  const user = { messages: 0, words: 0, pastedWords: 0, answers: 0, comments: 0 };
  const seen = { clears: 0, refusals: 0, interruptions: 0, failures: 0 };
  for (const event of reading.events) {
    // Said in the session this one is a fork of.
    if (event.kind === "call" || event.line <= reading.copiedThrough) continue;
    const { at, kind, author, via, parts = [], unsure } = event;
    if (kind === "clear") seen.clears += 1;
    else if (kind === "refusal") seen.refusals += 1;
    else if (kind === "interruption") seen.interruptions += 1;
    else if (kind === "failure") seen.failures += 1;
    if (author !== "user" || unsure !== undefined || (kind !== "message" && kind !== "refusal")) continue;
    const before = { ...user };
    if (via === "dialog") user.answers += 1;
    else if (via === "comment") user.comments += 1;
    else if (via === "prompt" || via === "mid-turn" || via === "suggestion") user.messages += 1;
    for (const { as, text } of parts) {
      if (as === "typed") user.words += wordsIn(text);
      else if (as === "pasted") user.pastedWords += wordsIn(text);
    }
    wrote.push({ at, messages: user.messages - before.messages, words: user.words - before.words });
  }

  const asked = joined(calls.filter((call) => DIALOGS.has(call.name)).flatMap(({ at, result }) => spanBetween(at, result?.at ?? null)));
  const runs = eachOnce([...calls.map(runOf), ...subAgents.flatMap((sub) => sub.work.runs)]);
  const { activity, workedMs, subAgentsMs } = activityOf({
    own: without(joined(turns.flatMap(({ at, end }) => spanBetween(at, end))), asked),
    subAgents: subAgents.flatMap((sub) => sub.work.spans),
    runs,
    wrote,
  });
  /** Tools the agent stood still for, but for those told apart: dialogs, sub-agents and tests. */
  const heldBy = calls.filter(({ name, use, background }) => !background && !DIALOGS.has(name) && use.group !== "agent" && !POLLING.has(name) && (use.command === undefined || !isTestRun(use.command)));

  return {
    id: source.id,
    provider: source.provider,
    rules: FACTS_RULES,
    transcript: { sha256: source.sha256, lines, copiedAt: source.copiedAt },
    startedAt: state.startedAt,
    endedAt: state.lastActiveAt,
    time: {
      spanMs: between(state.startedAt, state.lastActiveAt),
      workedMs,
      subAgentsMs,
      waitedForUserMs: waited("user"),
      waitedForEventsMs: waited("event"),
      dialogMs,
      testsMs: testsMs(runs),
      toolsMs: heldMs(heldBy.map(runOf)),
    },
    ...spentOf(usage, beyond),
    models: Object.entries(usage).map(([model, byTier]) => ({ model, ...spentOf({ [model]: byTier }) })),
    turns: turnFacts,
    activity,
    tools: [...tools.values()].sort((a, b) => b.calls - a.calls || (a.name < b.name ? -1 : 1)),
    testRuns,
    subAgents: subAgents.map(({ id, state: sub, work }): SubAgentFacts => {
      const spent = wholeUsage(sub.timeline);
      const start = reading.agents.get(id);
      const startedAt = start?.call?.at ?? (work.spans[0] === undefined ? null : new Date(work.spans[0][0]).toISOString());
      // Its transcript may begin with its parent's.
      const from = startedAt === null ? -Infinity : Date.parse(startedAt);
      const own = work.runs.filter(({ at }) => at === null || Date.parse(at) >= from);
      const tests = own.filter(({ command }) => command !== undefined && isTestRun(command));
      const task = oneLine(hide(start?.task ?? work.task ?? ""));
      return {
        id,
        name: start === undefined || start.name === "" ? null : hide(start.name),
        task: task === "" ? null : cut(task, TASK_SHOWN),
        models: Object.keys(spent),
        startedAt,
        endedAt: sub.lastActiveAt,
        workedMs: lengthOf(joined(work.spans.flatMap(([begin, end]): Span[] => (end > from ? [[Math.max(begin, from), end]] : [])))),
        tools: own.length,
        toolsFailed: own.filter(({ failed }) => failed).length,
        tests: { runs: tests.length, failed: tests.filter(({ failed }) => failed).length, ms: testsMs(tests) },
        failed: work.failed || start?.call?.result?.failed === true,
        ...spentOf(spent),
      };
    }),
    compactions: reading.compactions,
    ...seen,
    loaded: reading.loaded.map((loaded) => ({ ...loaded, name: hide(loaded.name) })),
    user,
  };
}
