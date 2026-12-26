// The facts of a session made small for the agent that looks for how work could go better: a handful of named numbers, and what stands out
// among them with its line, where the agent may look into the conversation. A number an agent gives as proof is held to these.

import type { SessionFacts, SubAgentFacts } from "../../../shared/analysis.ts";

/** By name; one that is not known is left out. Times are in minutes, tokens in thousands. */
export type Numbers = Record<string, number>;

export interface StandsOut {
  what: string;
  line?: number;
  /** Its id, when it is about one. */
  subAgent?: string;
  /** A command, a file, what a sub-agent was started for. */
  name?: string;
  numbers: Numbers;
}

/** What everybody loses by: below these nothing is worth a look. */
const LEAST = { costlyUsd: 1, costlyShare: 0.25, testMin: 3, testsMin: 5, stopped: 3, loadedK: 20 } as const;
/** How many of a kind are told. */
const SHOWN = 3;
/** Far above what is usual, or above the others of its kind. */
const ABOVE = 3;
/** Sessions it takes to say what is usual. */
export const USUAL_FROM = 5;
/** What is much only against the usual of the project. `least`: less is never told; `alone`: much while no usual is known, absent: nothing is. */
const COMPARED: Record<string, { least: number; alone?: number }> = {
  costUsd: { least: 1 },
  newK: { least: 100 },
  workedMin: { least: 20 },
  longestTurnMin: { least: 30 },
  turns: { least: 15, alone: 60 },
  messages: { least: 10, alone: 40 },
  words: { least: 1000, alone: 5000 },
  testRuns: { least: 10, alone: 40 },
  failures: { least: 10, alone: 40 },
  waitedForEventsMin: { least: 20 },
  subAgents: { least: 4 },
  subAgentsShare: { least: 0.5 },
};

const round = (value: number, digits: number): number => Number(value.toFixed(digits));
const minutes = (ms: number): number => round(ms / 60_000, 1);
const thousands = (tokens: number): number => round(tokens / 1000, 1);
/** Read from the cache costs a tenth and is most of every sum, so it is told apart. */
const tokensIn = ({ input, output, cacheRead, cacheWrite }: SessionFacts["tokens"]): Numbers => ({ newK: thousands(input + output + cacheWrite), cachedK: thousands(cacheRead) });
const dollars = (usd: number | null): Numbers => (usd === null ? {} : { costUsd: round(usd, 2) });
const sum = (all: readonly number[]): number => all.reduce((a, b) => a + b, 0);
const middleOf = (all: readonly number[]): number | undefined => [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)];

type Turn = SessionFacts["turns"][number];
const turnNumbers = ({ workedMs, tools, tokens, costUsd }: Turn): Numbers => ({ ...dollars(costUsd), ...tokensIn(tokens), workedMin: minutes(workedMs), tools });
type TestRun = SessionFacts["testRuns"][number];
/** What the agent waited for: a run in the background holds nobody up. */
const waitedFor = ({ testRuns }: SessionFacts): (TestRun & { ms: number })[] => testRuns.flatMap((run) => (run.background || run.ms === null ? [] : [{ ...run, ms: run.ms }]));
const longestTurn = ({ turns }: SessionFacts): Turn | undefined => turns.reduce<Turn | undefined>((longest, turn) => (longest === undefined || turn.workedMs > longest.workedMs ? turn : longest), undefined);

export function numbersOf(facts: SessionFacts): Numbers {
  const { subAgents, testRuns, time, user } = facts;
  const subUsd = subAgents.some(({ costUsd }) => costUsd === null) ? null : sum(subAgents.map(({ costUsd }) => costUsd ?? 0));
  return {
    ...dollars(facts.costUsd),
    ...tokensIn(facts.tokens),
    turns: facts.turns.length,
    messages: user.messages,
    words: user.words,
    workedMin: minutes(time.workedMs),
    longestTurnMin: minutes(longestTurn(facts)?.workedMs ?? 0),
    waitedForEventsMin: minutes(time.waitedForEventsMs),
    testRuns: testRuns.length,
    testsFailed: testRuns.filter(({ failed }) => failed).length,
    testMin: minutes(sum(waitedFor(facts).map(({ ms }) => ms))),
    subAgents: subAgents.length,
    ...(subUsd === null ? {} : { subAgentsUsd: round(subUsd, 2) }),
    ...(subUsd === null || facts.costUsd === null || facts.costUsd <= 0 ? {} : { subAgentsShare: round(subUsd / facts.costUsd, 2) }),
    compactions: facts.compactions.length,
    // The one file or text that took most of the context.
    mostLoadedK: thousands(Math.max(0, ...facts.loaded.map(({ tokens }) => tokens))),
    refusals: facts.refusals,
    interruptions: facts.interruptions,
    failures: facts.failures,
  };
}

/** Of one sub-agent. */
export const subAgentNumbers = ({ costUsd, tokens, workedMs, tools, toolsFailed, tests }: SubAgentFacts): Numbers => ({
  ...dollars(costUsd),
  ...tokensIn(tokens),
  workedMin: minutes(workedMs),
  tools,
  toolsFailed,
  testRuns: tests.runs,
  testsFailed: tests.failed,
  testMin: minutes(tests.ms),
});

/** The middle of each number over sessions; `null`: too few to say. Many sessions have no sub-agents, tests or failures at all, so the middle is that of
 *  those that have some, when they are enough: else each one with a few would be far above it. */
export function usualOf(all: readonly Numbers[]): Numbers | null {
  if (all.length < USUAL_FROM) return null;
  return Object.fromEntries(
    Object.keys(COMPARED).flatMap((name) => {
      const its = all.flatMap((numbers) => numbers[name] ?? []);
      const some = its.filter((value) => value > 0);
      const middle = middleOf(some.length < USUAL_FROM ? its : some);
      return middle === undefined ? [] : [[name, middle]];
    }),
  );
}

const most = <T>(all: readonly T[], value: (one: T) => number): T[] => [...all].sort((a, b) => value(b) - value(a)).slice(0, SHOWN);

/** Those that took a good part of what the session cost and far more than the others of their kind; of one or two nothing can be said. */
const costly = <T extends { costUsd: number | null }>(all: readonly T[], whole: number | null): T[] => {
  const usd = (one: T): number => one.costUsd ?? 0;
  if (all.length < 3) return [];
  const limit = Math.max(LEAST.costlyUsd, LEAST.costlyShare * (whole ?? 0), ABOVE * (middleOf(all.map(usd)) ?? 0));
  return most(all.filter((one) => usd(one) >= limit), usd);
};

export function standsOut(facts: SessionFacts, usual: Numbers | null): StandsOut[] {
  const numbers = numbersOf(facts);
  const has = (name: string): number => numbers[name] ?? 0;
  const only = (...names: string[]): Numbers => Object.fromEntries(names.flatMap((name) => (numbers[name] === undefined ? [] : [[name, numbers[name]]])));
  const isMuch = (name: string): boolean => {
    const { least = Infinity, alone = Infinity } = COMPARED[name] ?? {};
    const middle = usual?.[name];
    return has(name) >= (middle === undefined ? alone : Math.max(least, ABOVE * middle));
  };
  const found: StandsOut[] = [];

  for (const turn of costly(facts.turns, facts.costUsd)) found.push({ what: "costly turn", line: turn.line, numbers: turnNumbers(turn) });
  const longest = longestTurn(facts);
  if (longest !== undefined && isMuch("longestTurnMin") && !found.some(({ line }) => line === longest.line)) found.push({ what: "long turn", line: longest.line, numbers: turnNumbers(longest) });

  if (has("testMin") >= LEAST.testsMin || waitedFor(facts).some(({ ms }) => minutes(ms) >= LEAST.testMin)) {
    found.push({ what: "waited for tests", numbers: only("testMin", "testRuns", "testsFailed") });
    for (const { line, ms, what } of most(waitedFor(facts).filter((run) => minutes(run.ms) >= 1), (run) => run.ms)) found.push({ what: "long test run", line, name: what, numbers: { minutes: minutes(ms) } });
  }
  const firstFailed = facts.testRuns.find(({ failed }) => failed);
  if (isMuch("testRuns")) found.push({ what: "many test runs", ...(firstFailed === undefined ? {} : { line: firstFailed.line }), numbers: only("testRuns", "testsFailed") });

  for (const { line, tokensBefore } of facts.compactions.slice(0, SHOWN)) found.push({ what: "the context was compacted", line, numbers: tokensBefore === null ? {} : { contextK: thousands(tokensBefore) } });
  if (has("refusals") + has("interruptions") >= LEAST.stopped) found.push({ what: "refused or stopped", numbers: only("refusals", "interruptions") });
  for (const { name, tokens, times } of most(facts.loaded.filter((loaded) => loaded.tokens >= LEAST.loadedK * 1000), (loaded) => loaded.tokens)) found.push({ what: "much loaded into the context", name, numbers: { loadedK: thousands(tokens), times } });

  if (isMuch("subAgents") || (isMuch("subAgentsShare") && has("subAgentsUsd") >= LEAST.costlyUsd)) found.push({ what: "much done by sub-agents", numbers: only("subAgents", "subAgentsUsd", "subAgentsShare") });
  const told = (what: string, sub: SubAgentFacts): StandsOut => ({ what, subAgent: sub.id, ...(sub.name === null ? {} : { name: sub.name }), numbers: subAgentNumbers(sub) });
  for (const sub of costly(facts.subAgents, facts.costUsd)) found.push(told("costly sub-agent", sub));
  for (const sub of facts.subAgents.filter(({ failed }) => failed).slice(0, SHOWN)) found.push(told("a sub-agent failed", sub));

  const above = ["costUsd", "newK", "workedMin", "turns", "messages", "words", "failures", "waitedForEventsMin"].filter(isMuch);
  if (above.length > 0) found.push({ what: usual === null ? "much for one session" : "far above what is usual in the project", numbers: only(...above) });
  return found;
}

/** Dollars a thousand new tokens are taken for when their model has no price: it only puts sub-agents in order. */
const UNPRICED_USD_PER_K = 0.01;
/** The most costly sub-agents, with what they were told to do; those that cost next to nothing are left out. */
export function subAgentsTold({ subAgents }: SessionFacts): Record<string, unknown>[] {
  const about = ({ costUsd, tokens }: SubAgentFacts): number => costUsd ?? (tokensIn(tokens).newK ?? 0) * UNPRICED_USD_PER_K;
  return most(subAgents.filter((sub) => about(sub) >= LEAST.costlyUsd), about).map((sub) => ({
    id: sub.id,
    ...(sub.name === null ? {} : { name: sub.name }),
    ...(sub.task === null ? {} : { task: sub.task }),
    models: sub.models,
    ...(sub.failed ? { failed: true } : {}),
    numbers: subAgentNumbers(sub),
  }));
}

/** Where in a session a number was counted: at a line, in a sub-agent, or, with neither, over all of it. */
export interface CountedAt {
  line?: number | null;
  subAgent?: string;
}

/** The numbers there are at a place in the facts. */
export function numbersAt(facts: SessionFacts, { line = null, subAgent }: CountedAt): Numbers {
  if (subAgent !== undefined) {
    const sub = facts.subAgents.find(({ id }) => id === subAgent);
    return sub === undefined ? {} : subAgentNumbers(sub);
  }
  if (line === null) return numbersOf(facts);
  const turn = facts.turns.find((one) => one.line === line);
  const run = facts.testRuns.find((one) => one.line === line);
  const compaction = facts.compactions.find((one) => one.line === line);
  return {
    ...(turn === undefined ? {} : turnNumbers(turn)),
    ...(run === undefined || run.ms === null ? {} : { minutes: minutes(run.ms) }),
    ...(compaction === undefined || compaction.tokensBefore === null ? {} : { contextK: thousands(compaction.tokensBefore) }),
  };
}

/** The number a name stands for there; `null`: there is none. */
export function numberIn(facts: SessionFacts, name: string, at: CountedAt = {}): number | null {
  const there = numbersAt(facts, at);
  return Object.hasOwn(there, name) ? (there[name] ?? null) : null;
}

/** Whether `value` is `actual`, rounded at most to the digits it is given with. */
export function isRounded(value: number, actual: number): boolean {
  const digits = /\.(\d+)$/.exec(String(value))?.[1]?.length ?? 0;
  return Math.abs(value - actual) <= 0.5 * 10 ** -digits + 1e-9;
}
