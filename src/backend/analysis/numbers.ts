// The numbers over many sessions, by period (docs/contracts/session-reads.md "Numbers"). What was spent and when is the session store's, of every session; when
// the agents worked, their tools and what the user wrote are the facts' (`counting.ts`), of those counted so far. Both are kept by the quarter of an hour.

import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import type { Cost, ExpensiveSession, Numbers, NumbersAnswer, NumbersPeriod, NumbersSpan, StandsOut, ToolNumbers } from "../../shared/numbers.ts";
import { keepsCopy } from "../../shared/session-kinds.ts";
import type { Session, SessionsAnswer } from "../../shared/sessions.ts";
import { ratesFor, resolveModel } from "../stores/prices.ts";
import { QUARTER_MS, UNDATED, keyAt, quarterOf, type Calendar, type Spending } from "../stores/timeline.ts";
import { costOf, totalsOf, type Usage } from "../stores/usage.ts";
import type { Counting } from "./counting.ts";
import type { Counted } from "./facts-store.ts";
import { isIn, mondaysTo, partIn, periodAt, weeksIn, type QuarterSpan } from "./periods.ts";

const EXPENSIVE = 10;

/** From which part of a session's cost on its sub-agents, or its expensive models, stand out. */
const COST_SHARE = 0.5;
/** Dollars per million output tokens from which on a model is one of the most expensive. */
const EXPENSIVE_OUTPUT = 40;
/** From which part of the work time on tests and waits for tools stand out, and how long they are at least. */
const TESTS_SHARE = 0.25;
const TOOLS_SHARE = 0.5;
const LONG_MS = 10 * 60_000;
const MANY_COMPACTIONS = 3;
/** How many times the usual number of messages stands out, and how many they are at least. */
const MESSAGES_ABOVE = 2;
const MANY_MESSAGES = 20;
/** What is usual is told by the user's sessions of so many days, if there are enough of them. */
const USUAL_DAYS = 56;
const USUAL_FROM = 10;

/** What was spent in one quarter on one model. */
interface Cell {
  /** `null`: no time is known. */
  quarter: number | null;
  /** `null`: money beyond turns. */
  model: string | null;
  tokens: Cost["tokens"];
  usd: number;
  unpriced: boolean;
}

const NO_TOKENS: Cost["tokens"] = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const quarterAt = (key: string): number | null => (key === UNDATED ? null : Number(key));
/** Those not read from the cache: what is compared, as the cache gives the same text again on each turn. */
const added = ({ input, output, cacheWrite }: Cost["tokens"]): number => input + output + cacheWrite;
const amount = (tokens: Cost["tokens"]): number => added(tokens) + tokens.cacheRead;

function cellsOf({ turns, beyond }: Spending): Cell[] {
  const cells: Cell[] = [];
  for (const [key, usage] of Object.entries(turns)) {
    for (const [model, byTier] of Object.entries(usage)) {
      for (const [tier, tokens] of Object.entries(byTier)) {
        const one: Usage = { [model]: { [tier]: tokens } };
        const totals = totalsOf(one);
        const usd = costOf(one);
        if (amount(totals) > 0) cells.push({ quarter: quarterAt(key), model, tokens: totals, usd: usd ?? 0, unpriced: usd === null });
      }
    }
  }
  for (const [key, usd] of Object.entries(beyond)) if (usd > 0) cells.push({ quarter: quarterAt(key), model: null, tokens: NO_TOKENS, usd, unpriced: false });
  return cells;
}

/** Sums that grow, session by session. */
interface Sum {
  numbers: Numbers & { costUsd: number };
  /** The session counted last. */
  last: string | null;
}

const newSum = (): Sum => ({
  numbers: { tokens: { ...NO_TOKENS }, costUsd: 0, unpricedTokens: { ...NO_TOKENS }, workMs: 0, subAgentsMs: 0, messages: 0, words: 0, sessions: 0, uncounted: 0 },
  last: null,
});

function addTokens(to: Cost["tokens"], { input, output, cacheRead, cacheWrite }: Cost["tokens"]): void {
  to.input += input;
  to.output += output;
  to.cacheRead += cacheRead;
  to.cacheWrite += cacheWrite;
}

function addCost(to: Cost & { costUsd: number }, { tokens, usd, unpriced }: Cell): void {
  addTokens(to.tokens, tokens);
  to.costUsd += usd;
  if (unpriced) addTokens(to.unpricedTokens, tokens);
}

/** No dollars, when all there is has no price. */
const told = <T extends Cost>(cost: T): T => (cost.costUsd === 0 && amount(cost.unpricedTokens) > 0 ? { ...cost, costUsd: null } : cost);

/** `sums` by their keys, the most expensive first. */
const ranked = <K extends string>(sums: ReadonlyMap<K, Sum>): [K, Numbers][] =>
  [...sums].map(([key, { numbers }]): [K, Numbers] => [key, told(numbers)]).sort(([a, x], [b, y]) => (y.costUsd ?? 0) - (x.costUsd ?? 0) || y.workMs - x.workMs || (a < b ? -1 : 1));

const sumAt = <K>(sums: Map<K, Sum>, key: K): Sum => {
  let sum = sums.get(key);
  if (sum === undefined) sums.set(key, (sum = newSum()));
  return sum;
};

const messagesOf = ({ activity }: Counted): number => activity.reduce((sum, { messages }) => sum + messages, 0);

/** How many messages the user writes in a session: in the middle one of those lately worked in, of every project; `null`: too few to say. */
function usualMessages(sessions: readonly Session[], counting: NumbersSource["counting"], now: Date): number | null {
  const since = now.getTime() - USUAL_DAYS * 24 * 3_600_000;
  const all: number[] = [];
  for (const { id, kind, summary } of sessions) {
    if (kind !== "yours" || !(Date.parse(summary.lastActiveAt ?? "") >= since)) continue;
    const counted = counting?.of(id);
    const messages = counted === undefined ? 0 : messagesOf(counted);
    if (messages > 0) all.push(messages);
  }
  return all.length < USUAL_FROM ? null : (all.sort((a, b) => a - b)[Math.floor(all.length / 2)] ?? null);
}

/** What stands out in a whole session. `usual`: how many messages the user writes in one, if that is known. */
function standingOut({ summary }: Session, cells: readonly Cell[], counted: Counted | undefined, usual: number | null): StandsOut[] {
  const found: { by: number; one: StandsOut }[] = [];
  const whole = cells.reduce((sum, { usd }) => sum + usd, 0);
  const theirs = summary.subAgents?.costUsd ?? 0;
  if (whole > 0 && theirs / whole >= COST_SHARE) found.push({ by: theirs / whole, one: { what: "sub-agents", share: theirs / whole, costUsd: theirs, count: counted?.subAgents ?? null } });

  const byModel = new Map<string, number>();
  for (const { model, usd } of cells) if (model !== null) byModel.set(model, (byModel.get(model) ?? 0) + usd);
  const [model, costUsd] = [...byModel].sort(([, a], [, b]) => b - a)[0] ?? ["", 0];
  const price = resolveModel(model)?.price;
  if (price !== undefined && (ratesFor(price, "standard")?.output ?? 0) >= EXPENSIVE_OUTPUT && costUsd / whole >= COST_SHARE) found.push({ by: costUsd / whole, one: { what: "model", model, share: costUsd / whole, costUsd } });

  if (counted !== undefined) {
    const { workedMs, subAgentsMs, testsMs, toolsMs } = counted.time;
    const workMs = workedMs + subAgentsMs;
    if (testsMs >= LONG_MS && testsMs >= workMs * TESTS_SHARE) found.push({ by: testsMs / workMs, one: { what: "tests", ms: testsMs, workMs } });
    if (toolsMs >= LONG_MS && toolsMs >= workedMs * TOOLS_SHARE) found.push({ by: toolsMs / workedMs, one: { what: "tools", ms: toolsMs, workMs: workedMs } });
    if (counted.compactions >= MANY_COMPACTIONS) found.push({ by: counted.compactions / (2 * MANY_COMPACTIONS), one: { what: "compactions", count: counted.compactions } });
    const messages = messagesOf(counted);
    if (usual !== null && messages >= MANY_MESSAGES && messages >= usual * MESSAGES_ABOVE) found.push({ by: 1 - usual / messages, one: { what: "messages", count: messages, usual } });
  }
  return found.sort((a, b) => b.by - a.by).map(({ one }) => one);
}

export interface NumbersSource {
  sessions: Pick<SessionsAnswer, "epoch" | "revision" | "indexing" | "sessions">;
  spendingOf: (transcript: string) => Spending | null;
  /** `null`: no copies are kept, so nothing but the cost is known. */
  counting: Pick<Counting, "of" | "failed"> | null;
  now: Date;
}

export function numbersOf({ sessions, spendingOf, counting, now }: NumbersSource, { period: name, project }: { period: NumbersPeriod; project?: string }, dateOf: Calendar): NumbersAnswer {
  const { period, before } = periodAt(name, now.getTime(), dateOf);
  const mondayAt = weeksIn(dateOf);
  const split = project === undefined ? "project" : "kind";
  const total = newSum();
  const totalBefore = newSum();
  const undated = newSum();
  const leftOut = newSum();
  const lastMonday = mondayAt(quarterOf(now.getTime()));
  /** All but `all` have the weeks they show from the start; what is outside the period counts there too. */
  const weeks = new Map<string, Map<string, Sum>>((name === "all" ? [lastMonday] : mondaysTo(now.getTime(), dateOf)).map((monday) => [monday, new Map<string, Sum>()]));
  const projects = new Map<string, Sum>();
  const agents = new Map<string, Sum>();
  const models = new Map<string | null, { cost: Cost & { costUsd: number }; sessions: Set<string> }>();
  const tools = new Map<string, ToolNumbers>();
  const each: { session: Session; sum: Sum; cells: Cell[] }[] = [];
  const uncounted = { waiting: 0, failed: 0, withoutCopy: 0, behind: 0 };

  for (const session of sessions.sessions) {
    const { id, summary, attribution, kind } = session;
    const [first = WORKSPACE_PROJECT_ID] = attribution.projects;
    if (project !== undefined && !(attribution.projects.length === 0 ? project === WORKSPACE_PROJECT_ID : attribution.projects.includes(project))) continue;
    const spending = spendingOf(summary.transcript);
    const cells = spending === null ? [] : cellsOf(spending);
    const counted = counting?.of(id);
    const own = newSum();
    const inPeriod = [total, own, ...(session.work ? [] : [leftOut]), sumAt(agents, summary.agent), ...(split === "project" ? [sumAt(projects, first)] : [])];

    /** The sums that what happened in `quarter` counts to. */
    const sumsAt = (quarter: number | null): Sum[] => {
      if (quarter === null) return name === "all" ? [undated, ...inPeriod] : [undated];
      const monday = mondayAt(quarter);
      let parts = weeks.get(monday);
      if (parts === undefined && name === "all") weeks.set(monday, (parts = new Map<string, Sum>()));
      const week = parts === undefined ? [] : [sumAt(parts, split === "project" ? first : kind)];
      if (isIn(period, quarter)) return [...inPeriod, ...week];
      return before !== null && isIn(before, quarter) ? [totalBefore, ...week] : week;
    };
    const count = (sums: readonly Sum[], add: (numbers: Sum["numbers"]) => void): void => {
      for (const sum of sums) {
        add(sum.numbers);
        if (sum.last === id) continue;
        sum.last = id;
        sum.numbers.sessions += 1;
        if (counted === undefined) sum.numbers.uncounted += 1;
      }
    };

    for (const cell of cells) {
      const sums = sumsAt(cell.quarter);
      count(sums, (numbers) => addCost(numbers, cell));
      if (!sums.includes(own)) continue;
      let model = models.get(cell.model);
      if (model === undefined) models.set(cell.model, (model = { cost: { tokens: { ...NO_TOKENS }, costUsd: 0, unpricedTokens: { ...NO_TOKENS } }, sessions: new Set() }));
      addCost(model.cost, cell);
      model.sessions.add(id);
    }
    for (const { at, workedMs, subAgentsMs, messages, words, tools: used } of counted?.activity ?? []) {
      const sums = sumsAt(quarterAt(keyAt(at === null ? null : Date.parse(at))));
      if (workedMs + subAgentsMs + messages + words > 0) {
        count(sums, (numbers) => {
          numbers.workMs += workedMs + subAgentsMs;
          numbers.subAgentsMs += subAgentsMs;
          numbers.messages += messages;
          numbers.words += words;
        });
      }
      if (!sums.includes(own)) continue;
      for (const { name: tool, calls, failed, ms } of used) {
        const sum = tools.get(tool) ?? { name: tool, calls: 0, failed: 0, ms: 0 };
        tools.set(tool, { name: tool, calls: sum.calls + calls, failed: sum.failed + failed, ms: sum.ms + ms });
      }
    }

    if (own.numbers.sessions === 0) continue;
    each.push({ session, sum: own, cells });
    if (counted !== undefined) {
      if (Date.parse(summary.lastActiveAt ?? "") > Date.parse(counted.endedAt ?? "")) uncounted.behind += 1;
    } else if (counting === null || !keepsCopy(kind)) uncounted.withoutCopy += 1;
    else if (counting.failed(id)) uncounted.failed += 1;
    else uncounted.waiting += 1;
  }

  const timeOf = (quarter: number): string => new Date(quarter * QUARTER_MS).toISOString();
  const spanOf = ({ from, to }: QuarterSpan): NumbersSpan => ({ from: from === -Infinity ? null : timeOf(from), to: to === Infinity ? now.toISOString() : timeOf(to) });
  const active = (sums: Map<string, Sum>): [string, Numbers][] => ranked(sums).filter(([, { sessions: any }]) => any > 0);
  const usual = usualMessages(sessions.sessions, counting, now);
  /** The first week in which anything happened: tools alone do not count. */
  const first = [...weeks].flatMap(([monday, parts]) => ([...parts.values()].some(({ last }) => last !== null) ? [monday] : [])).sort()[0];
  return {
    epoch: sessions.epoch,
    revision: sessions.revision,
    indexing: sessions.indexing,
    period: spanOf(period),
    total: told(total.numbers),
    before: before === null ? null : { ...spanOf(before), total: told(totalBefore.numbers) },
    undated: undated.last === null ? null : told(undated.numbers),
    split,
    weeks: mondaysTo(now.getTime(), dateOf, name === "all" ? (first ?? lastMonday) : undefined).map((monday) => ({
      monday,
      inPeriod: partIn(period, monday, now.getTime(), dateOf),
      parts: active(weeks.get(monday) ?? new Map<string, Sum>()).map(([key, numbers]) => ({ key, ...numbers })),
    })),
    projects: active(projects).map(([id, numbers]) => ({ project: id, ...numbers })),
    expensive: each
      .filter(({ sum }) => sum.numbers.costUsd > 0)
      .sort((a, b) => b.sum.numbers.costUsd - a.sum.numbers.costUsd)
      .slice(0, EXPENSIVE)
      .map(({ session, sum, cells }): ExpensiveSession => ({
        id: session.id,
        ...sum.numbers,
        whole: { tokens: session.summary.tokens, costUsd: session.summary.costUsd },
        standsOut: standingOut(session, cells, counting?.of(session.id), usual),
      })),
    leftOut: { sessions: leftOut.numbers.sessions, costUsd: told<Cost>(leftOut.numbers).costUsd },
    models: [...models].sort(([, { cost: a }], [, { cost: b }]) => b.costUsd - a.costUsd || added(b.tokens) - added(a.tokens)).map(([model, { cost, sessions: ran }]) => ({ model, ...told<Cost>(cost), sessions: ran.size })),
    agents: active(agents).map(([agent, numbers]) => ({ agent, ...numbers })),
    tools: [...tools.values()].sort((a, b) => b.ms - a.ms || b.calls - a.calls),
    uncounted,
  };
}
