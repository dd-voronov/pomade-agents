// The numbers over many sessions, by period (docs/CONTRACTS.md "Numbers"). What was spent and when is the session store's, of every session; when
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

/** What was spent in one quarter on one model. */
interface Cell {
  /** `null`: no time is known. */
  quarter: number | null;
  /** `null`: money beyond turns. */
  model: string | null;
  tokens: Cost["tokens"];
  usd: number;
  unpriced: number;
}

const NO_TOKENS: Cost["tokens"] = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const quarterAt = (key: string): number | null => (key === UNDATED ? null : Number(key));
const amount = ({ input, output, cacheRead, cacheWrite }: Cost["tokens"]): number => input + output + cacheRead + cacheWrite;

function cellsOf({ turns, beyond }: Spending): Cell[] {
  const cells: Cell[] = [];
  for (const [key, usage] of Object.entries(turns)) {
    for (const [model, byTier] of Object.entries(usage)) {
      for (const [tier, tokens] of Object.entries(byTier)) {
        const one: Usage = { [model]: { [tier]: tokens } };
        const totals = totalsOf(one);
        const usd = costOf(one);
        if (amount(totals) > 0) cells.push({ quarter: quarterAt(key), model, tokens: totals, usd: usd ?? 0, unpriced: usd === null ? amount(totals) : 0 });
      }
    }
  }
  for (const [key, usd] of Object.entries(beyond)) if (usd > 0) cells.push({ quarter: quarterAt(key), model: null, tokens: NO_TOKENS, usd, unpriced: 0 });
  return cells;
}

/** Sums that grow, session by session. */
interface Sum {
  numbers: Numbers & { costUsd: number };
  /** The session counted last. */
  last: string | null;
}

const newSum = (): Sum => ({
  numbers: { tokens: { ...NO_TOKENS }, costUsd: 0, unpricedTokens: 0, workMs: 0, subAgentsMs: 0, messages: 0, words: 0, sessions: 0, uncounted: 0 },
  last: null,
});

function addCost(to: Cost & { costUsd: number }, { tokens, usd, unpriced }: Cell): void {
  to.tokens.input += tokens.input;
  to.tokens.output += tokens.output;
  to.tokens.cacheRead += tokens.cacheRead;
  to.tokens.cacheWrite += tokens.cacheWrite;
  to.costUsd += usd;
  to.unpricedTokens += unpriced;
}

/** No dollars, when all there is has no price. */
const told = <T extends Cost>(cost: T): T => (cost.costUsd === 0 && cost.unpricedTokens > 0 ? { ...cost, costUsd: null } : cost);

/** `sums` by their keys, the most expensive first. */
const ranked = <K extends string>(sums: ReadonlyMap<K, Sum>): [K, Numbers][] =>
  [...sums].map(([key, { numbers }]): [K, Numbers] => [key, told(numbers)]).sort(([a, x], [b, y]) => (y.costUsd ?? 0) - (x.costUsd ?? 0) || y.workMs - x.workMs || (a < b ? -1 : 1));

const sumAt = <K>(sums: Map<K, Sum>, key: K): Sum => {
  let sum = sums.get(key);
  if (sum === undefined) sums.set(key, (sum = newSum()));
  return sum;
};

/** What stands out in a whole session. */
export function standingOut({ summary }: Pick<Session, "summary">, cells: readonly Cell[], counted: Counted | undefined): StandsOut[] {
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
  const lastMonday = mondayAt(quarterOf(now.getTime()));
  /** All but `all` have the weeks they show from the start; what is outside the period counts there too. */
  const weeks = new Map<string, Map<string, Sum>>((name === "all" ? [lastMonday] : mondaysTo(now.getTime(), dateOf)).map((monday) => [monday, new Map<string, Sum>()]));
  const projects = new Map<string, Sum>();
  const agents = new Map<string, Sum>();
  const models = new Map<string | null, Cost & { costUsd: number }>();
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
    const inPeriod = [total, own, sumAt(agents, summary.agent), ...(split === "project" ? [sumAt(projects, first)] : [])];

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
      if (model === undefined) models.set(cell.model, (model = { tokens: { ...NO_TOKENS }, costUsd: 0, unpricedTokens: 0 }));
      addCost(model, cell);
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
        standsOut: standingOut(session, cells, counting?.of(session.id)),
      })),
    models: [...models].sort(([, a], [, b]) => b.costUsd - a.costUsd || amount(b.tokens) - amount(a.tokens)).map(([model, cost]) => ({ model, ...told<Cost>(cost) })),
    agents: active(agents).map(([agent, numbers]) => ({ agent, ...numbers })),
    tools: [...tools.values()].sort((a, b) => b.ms - a.ms || b.calls - a.calls),
    uncounted,
  };
}
