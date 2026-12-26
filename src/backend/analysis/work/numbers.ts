// The facts of a session made small for the agent that looks for how work could go better: a handful of named numbers, and what stands out
// among them with its line, where the agent may look into the conversation. A number an agent gives as proof is held to these.

import type { SessionFacts } from "../../../shared/analysis.ts";

/** By name; one that is not known is left out. Times are in minutes, tokens in thousands. */
export type Numbers = Record<string, number>;

export interface StandsOut {
  what: string;
  line?: number;
  /** A command, a file. */
  name?: string;
  numbers: Numbers;
}

/** Below these nothing is worth a look. */
const LEAST = { costlyTurnUsd: 1, costlyShare: 0.25, longTurnMin: 30, testMin: 3, testsMin: 5, testRuns: 12, testsFailed: 5, turns: 40, messages: 25, words: 3000, subAgents: 5, subAgentsShare: 0.5, stopped: 3, failures: 15, eventsMin: 20, loadedK: 20 } as const;
/** How many of a kind are told. */
const SHOWN = 3;
/** Far above what is usual in the project. */
const ABOVE = 3;
/** Sessions it takes to say what is usual. */
export const USUAL_FROM = 5;
const COMPARED: Numbers = { costUsd: 1, tokensK: 500, turns: 15, workedMin: 20, messages: 10 };

const round = (value: number, digits: number): number => Number(value.toFixed(digits));
const minutes = (ms: number): number => round(ms / 60_000, 1);
const thousands = ({ input, output, cacheRead, cacheWrite }: SessionFacts["tokens"]): number => round((input + output + cacheRead + cacheWrite) / 1000, 1);
const dollars = (usd: number | null): Numbers => (usd === null ? {} : { costUsd: round(usd, 2) });
const sum = (all: readonly number[]): number => all.reduce((a, b) => a + b, 0);

type Turn = SessionFacts["turns"][number];
const turnNumbers = ({ workedMs, tools, tokens, costUsd }: Turn): Numbers => ({ ...dollars(costUsd), tokensK: thousands(tokens), workedMin: minutes(workedMs), tools });
type TestRun = SessionFacts["testRuns"][number];
/** What the agent waited for: a run in the background holds nobody up. */
const waitedFor = ({ testRuns }: SessionFacts): (TestRun & { ms: number })[] => testRuns.flatMap((run) => (run.background || run.ms === null ? [] : [{ ...run, ms: run.ms }]));

export function numbersOf(facts: SessionFacts): Numbers {
  const { subAgents, testRuns, time, user } = facts;
  const subUsd = subAgents.some(({ costUsd }) => costUsd === null) ? null : sum(subAgents.map(({ costUsd }) => costUsd ?? 0));
  return {
    ...dollars(facts.costUsd),
    tokensK: thousands(facts.tokens),
    turns: facts.turns.length,
    messages: user.messages,
    words: user.words,
    workedMin: minutes(time.workedMs),
    waitedForEventsMin: minutes(time.waitedForEventsMs),
    testRuns: testRuns.length,
    testsFailed: testRuns.filter(({ failed }) => failed).length,
    testMin: minutes(sum(waitedFor(facts).map(({ ms }) => ms))),
    subAgents: subAgents.length,
    ...(subUsd === null ? {} : { subAgentsUsd: round(subUsd, 2) }),
    compactions: facts.compactions.length,
    // The one file or text that took most of the context.
    mostLoadedK: round(Math.max(0, ...facts.loaded.map(({ tokens }) => tokens)) / 1000, 1),
    refusals: facts.refusals,
    interruptions: facts.interruptions,
    failures: facts.failures,
  };
}

/** The middle of each number over sessions; `null`: too few to say. */
export function usualOf(all: readonly Numbers[]): Numbers | null {
  if (all.length < USUAL_FROM) return null;
  return Object.fromEntries(
    Object.keys(COMPARED).flatMap((name) => {
      const values = all.flatMap((numbers) => numbers[name] ?? []).sort((a, b) => a - b);
      const middle = values[Math.floor(values.length / 2)];
      return middle === undefined ? [] : [[name, middle]];
    }),
  );
}

const most = <T>(all: readonly T[], value: (one: T) => number): T[] => [...all].sort((a, b) => value(b) - value(a)).slice(0, SHOWN);

export function standsOut(facts: SessionFacts, usual: Numbers | null): StandsOut[] {
  const numbers = numbersOf(facts);
  const has = (name: string): number => numbers[name] ?? 0;
  const only = (...names: string[]): Numbers => Object.fromEntries(names.flatMap((name) => (numbers[name] === undefined ? [] : [[name, numbers[name]]])));
  const found: StandsOut[] = [];

  // Of a session of one or two turns the most costly one says nothing.
  const share = facts.turns.length < 3 ? Infinity : LEAST.costlyShare * (facts.costUsd ?? 0);
  const costly = most(facts.turns.filter(({ costUsd }) => (costUsd ?? 0) >= Math.max(LEAST.costlyTurnUsd, share)), ({ costUsd }) => costUsd ?? 0);
  for (const turn of costly) found.push({ what: "costly turn", line: turn.line, numbers: turnNumbers(turn) });
  for (const turn of most(facts.turns.filter((one) => minutes(one.workedMs) >= LEAST.longTurnMin && !costly.includes(one)), ({ workedMs }) => workedMs)) found.push({ what: "long turn", line: turn.line, numbers: turnNumbers(turn) });

  if (has("testMin") >= LEAST.testsMin || waitedFor(facts).some(({ ms }) => minutes(ms) >= LEAST.testMin)) {
    found.push({ what: "waited for tests", numbers: only("testMin", "testRuns", "testsFailed") });
    for (const { line, ms, what } of most(waitedFor(facts).filter((run) => minutes(run.ms) >= 1), (run) => run.ms)) found.push({ what: "long test run", line, name: what, numbers: { minutes: minutes(ms) } });
  }
  const firstFailed = facts.testRuns.find(({ failed }) => failed);
  if (has("testRuns") >= LEAST.testRuns || has("testsFailed") >= LEAST.testsFailed) found.push({ what: "many test runs", ...(firstFailed === undefined ? {} : { line: firstFailed.line }), numbers: only("testRuns", "testsFailed") });

  if (has("turns") >= LEAST.turns) found.push({ what: "many turns", numbers: only("turns") });
  if (has("messages") >= LEAST.messages || has("words") >= LEAST.words) found.push({ what: "the user wrote much", numbers: only("messages", "words") });
  for (const { line, tokensBefore } of facts.compactions) found.push({ what: "the context was compacted", line, numbers: tokensBefore === null ? {} : { tokensK: round(tokensBefore / 1000, 1) } });
  if (has("subAgents") >= LEAST.subAgents || (has("subAgents") > 0 && has("subAgentsUsd") >= Math.max(LEAST.costlyTurnUsd, LEAST.subAgentsShare * has("costUsd")))) found.push({ what: "sub-agents", numbers: only("subAgents", "subAgentsUsd", "costUsd") });
  if (has("refusals") + has("interruptions") >= LEAST.stopped) found.push({ what: "refused or stopped", numbers: only("refusals", "interruptions") });
  if (has("failures") >= LEAST.failures) found.push({ what: "many failures", numbers: only("failures") });
  if (has("waitedForEventsMin") >= LEAST.eventsMin) found.push({ what: "waited for something in the background", numbers: only("waitedForEventsMin") });
  for (const { name, tokens, times } of most(facts.loaded.filter((loaded) => loaded.tokens >= LEAST.loadedK * 1000), (loaded) => loaded.tokens)) found.push({ what: "much loaded into the context", name, numbers: { tokensK: round(tokens / 1000, 1), times } });

  const above = usual === null ? [] : Object.entries(COMPARED).flatMap(([name, least]) => (has(name) >= least && has(name) >= ABOVE * (usual[name] ?? Infinity) ? [name] : []));
  if (above.length > 0) found.push({ what: "far above what is usual in the project", numbers: only(...above) });
  return found;
}

/** The number a name and a line stand for in the facts; `null`: there is none. */
export function numberIn(facts: SessionFacts, name: string, line: number | null): number | null {
  if (line === null) return Object.hasOwn(numbersOf(facts), name) ? (numbersOf(facts)[name] ?? null) : null;
  const turn = facts.turns.find((one) => one.line === line);
  const run = facts.testRuns.find((one) => one.line === line);
  const compaction = facts.compactions.find((one) => one.line === line);
  const there: Numbers = {
    ...(turn === undefined ? {} : turnNumbers(turn)),
    ...(run === undefined || run.ms === null ? {} : { minutes: minutes(run.ms) }),
    ...(compaction === undefined || compaction.tokensBefore === null ? {} : { tokensK: round(compaction.tokensBefore / 1000, 1) }),
  };
  return Object.hasOwn(there, name) ? (there[name] ?? null) : null;
}

/** Whether `value` is `actual`, rounded at most to the digits it is given with. */
export function isRounded(value: number, actual: number): boolean {
  const digits = /\.(\d+)$/.exec(String(value))?.[1]?.length ?? 0;
  return Math.abs(value - actual) <= 0.5 * 10 ** -digits + 1e-9;
}
