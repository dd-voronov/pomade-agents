// The numbers over sessions whose spending and facts are given: on which day and to whom each part counts.

import { describe, expect, it } from "vitest";

import { isNumbersAnswer, type NumbersAnswer, type NumbersParams } from "../../shared/numbers.ts";
import type { Session } from "../../shared/sessions.ts";
import { testSession, testSummary } from "../../shared/test-sessions.ts";
import { calendarIn, keyAt, type Spending } from "../stores/timeline.ts";
import type { Usage } from "../stores/usage.ts";
import type { Counted } from "./facts-store.ts";
import { numbersOf } from "./numbers.ts";

/** A Wednesday. */
const NOW = new Date("2026-11-18T12:07:00.000Z");
const MIN = 60_000;
const [TODAY, MONDAY, LAST_WEDNESDAY, LAST_FRIDAY, LONG_AGO] = ["2026-11-18T09:00:00Z", "2026-11-16T09:00:00Z", "2026-11-11T09:00:00Z", "2026-11-13T09:00:00Z", "2026-08-03T09:00:00Z"] as const;

const OPUS = "claude-opus-5-6";
const FABLE = "claude-fable-5-2";
/** Millions of output tokens: $20 each on Opus, $40 on Fable. */
const out = (model: string, millions: number): Usage => ({ [model]: { standard: { input: 0, output: millions * 1e6, cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0 } } });
const key = (at: string): string => keyAt(Date.parse(at));

interface Given {
  session?: Partial<Session>;
  summary?: Partial<Session["summary"]>;
  turns?: [string | null, Usage][];
  beyond?: [string, number][];
  counted?: Partial<Omit<Counted, "time" | "activity">> & { time?: Partial<Counted["time"]>; activity?: ({ at: string | null } & Partial<Counted["activity"][number]>)[] };
}

function ask(given: Record<string, Given>, params: Partial<NumbersParams> = {}, failed: string[] = []): NumbersAnswer {
  const spending = new Map<string, Spending>();
  const counted = new Map<string, Counted>();
  const sessions = Object.entries(given).map(([id, { session, summary, turns = [], beyond = [], counted: facts }]) => {
    spending.set(`/${id}`, { turns: Object.fromEntries(turns.map(([at, usage]) => [at === null ? "undated" : key(at), usage])), beyond: Object.fromEntries(beyond.map(([at, usd]) => [key(at), usd])) });
    if (facts !== undefined) {
      const { time, activity = [], ...rest } = facts;
      counted.set(id, {
        endedAt: "2026-11-18T09:00:00Z", compactions: 0, subAgents: 0, ...rest,
        time: { spanMs: 0, workedMs: 0, subAgentsMs: 0, waitedForUserMs: 0, waitedForEventsMs: 0, dialogMs: 0, testsMs: 0, toolsMs: 0, ...time },
        activity: activity.map((one) => ({ workedMs: 0, subAgentsMs: 0, messages: 0, words: 0, tools: [], ...one })),
      });
    }
    return testSession({ id, summary: testSummary({ id, transcript: `/${id}`, lastActiveAt: "2026-11-18T09:00:00Z", ...summary }), ...session });
  });
  const { period = "this-week", project, timeZone = "UTC" } = params;
  const answer = numbersOf(
    { sessions: { epoch: "e", revision: 3, indexing: false, sessions }, spendingOf: (path) => spending.get(path) ?? null, counting: { of: (id) => counted.get(id), failed: (id) => failed.includes(id) }, now: NOW },
    project === undefined ? { period } : { period, project },
    calendarIn(timeZone),
  );
  expect(isNumbersAnswer(JSON.parse(JSON.stringify(answer)))).toBe(true);
  return answer;
}
const inProjects = (...projects: string[]): Partial<Session> => ({ attribution: { projects, by: "folder", sharedFolder: projects.length > 1 } });

describe("the numbers of a period", () => {
  it("take each part of a session on its day, beside the same part of the week before", () => {
    const answer = ask({
      long: {
        turns: [[LONG_AGO, out(OPUS, 5)], [LAST_WEDNESDAY, out(OPUS, 1)], [LAST_FRIDAY, out(OPUS, 3)], [TODAY, out(OPUS, 2)]],
        counted: { activity: [{ at: LONG_AGO, workedMs: 99 * MIN, messages: 9, words: 900 }, { at: LAST_WEDNESDAY, workedMs: 10 * MIN, messages: 1, words: 50 }, { at: LAST_FRIDAY, workedMs: 7 * MIN }, { at: MONDAY, workedMs: 20 * MIN, subAgentsMs: 5 * MIN, messages: 2, words: 30 }] },
      },
    });
    expect(answer.period).toEqual({ from: "2026-11-16T00:00:00.000Z", to: "2026-11-18T12:15:00.000Z" });
    expect(answer.total).toEqual({ tokens: { input: 0, output: 2e6, cacheRead: 0, cacheWrite: 0 }, costUsd: 40, unpricedTokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, workMs: 25 * MIN, subAgentsMs: 5 * MIN, messages: 2, words: 30, sessions: 1, uncounted: 0 });
    // Friday is after this Wednesday's part of the week.
    expect(answer.before).toMatchObject({ from: "2026-11-09T00:00:00.000Z", to: "2026-11-11T12:15:00.000Z", total: { costUsd: 20, workMs: 10 * MIN, messages: 1, words: 50, sessions: 1 } });
    // Twelve weeks whatever the period, each with all of its own; the one long ago is before them.
    expect(answer.weeks).toHaveLength(12);
    expect(answer.weeks.slice(-3)).toMatchObject([
      { monday: "2026-11-02", inPeriod: "none", parts: [] },
      { monday: "2026-11-09", inPeriod: "none", parts: [{ key: "__workspace__", costUsd: 80, workMs: 17 * MIN }] },
      { monday: "2026-11-16", inPeriod: "whole", parts: [{ key: "__workspace__", costUsd: 40, workMs: 25 * MIN }] },
    ]);
  });

  it("show every week since the first session for all, empty ones too", () => {
    const { weeks } = ask({ a: { turns: [[LONG_AGO, out(OPUS, 1)], ["2026-08-24T09:00:00Z", out(OPUS, 2)]] } }, { period: "all" });
    expect(weeks.map(({ parts }) => parts.length)).toEqual([1, 0, 0, 1, ...Array<number>(12).fill(0)]);
    expect([weeks[0]?.monday, weeks.at(-1)?.monday, new Set(weeks.map(({ inPeriod }) => inPeriod))]).toEqual(["2026-08-03", "2026-11-16", new Set(["whole"])]);
    expect(ask({}, { period: "all" }).weeks).toEqual([{ monday: "2026-11-16", inPeriod: "whole", parts: [] }]);
  });

  it("are by the caller's days", () => {
    const given = { a: { turns: [["2026-11-15T23:30:00Z", out(OPUS, 1)]] } } satisfies Record<string, Given>;
    expect([ask(given).total.costUsd, ask(given, { timeZone: "Europe/Madrid" }).total.costUsd]).toEqual([0, 20]);
  });

  it("have every kind and status, and split all by project, one project by kind", () => {
    const given = {
      mine: { session: inProjects("alpha"), turns: [[TODAY, out(OPUS, 1)]] },
      failed: { session: { ...inProjects("alpha"), kind: "job", record: { id: "failed", provider: "claude-code", agent: "claude", status: "done-skip" } }, summary: { agent: "coder" }, turns: [[MONDAY, out(OPUS, 3)]] },
      shared: { session: inProjects("beta", "alpha"), turns: [[TODAY, out(OPUS, 2)]] },
      none: { session: { kind: "test" }, turns: [[TODAY, out(OPUS, 0.5)]] },
      old: { turns: [[LONG_AGO, out(OPUS, 0.5)]] },
    } satisfies Record<string, Given>;
    const all = ask(given);
    expect(all.total).toMatchObject({ costUsd: 130, sessions: 4 });
    // A shared folder's session once, in its first project: the rows add up.
    expect(all.projects.map(({ project, costUsd, sessions }) => [project, costUsd, sessions])).toEqual([["alpha", 80, 2], ["beta", 40, 1], ["__workspace__", 10, 1]]);
    expect(all.weeks.at(-1)?.parts.map(({ key: project, costUsd }) => [project, costUsd])).toEqual([["alpha", 80], ["beta", 40], ["__workspace__", 10]]);
    expect(all.agents.map(({ agent, costUsd }) => [agent, costUsd])).toEqual([["claude", 70], ["coder", 60]]);
    const alpha = ask(given, { project: "alpha" });
    expect(alpha).toMatchObject({ split: "kind", projects: [], total: { costUsd: 120, sessions: 3 } });
    expect(alpha.weeks.at(-1)?.parts.map(({ key: kind, costUsd }) => [kind, costUsd])).toEqual([["job", 60], ["yours", 60]]);
    // What the Sessions table leaves out of its sums.
    expect([all.leftOut, alpha.leftOut, ask(given, { period: "last-week" }).leftOut]).toEqual([{ sessions: 1, costUsd: 60 }, { sessions: 1, costUsd: 60 }, { sessions: 0, costUsd: 0 }]);
    expect(ask(given, { project: "__workspace__", period: "all" }).total).toMatchObject({ costUsd: 20, sessions: 2 });
  });

  it("say what has no price, and never take it for nothing", () => {
    const answer = ask({ a: { turns: [[TODAY, { ...out(OPUS, 1), ...out("some-new-model", 2) }]] }, b: { session: inProjects("alpha"), turns: [[TODAY, out("some-new-model", 1)]] } });
    expect(answer.total).toMatchObject({ costUsd: 20, unpricedTokens: { output: 3e6 } });
    expect(answer.projects).toMatchObject([{ project: "__workspace__", costUsd: 20, unpricedTokens: { output: 2e6 } }, { project: "alpha", costUsd: null, unpricedTokens: { output: 1e6 } }]);
    expect(answer.models).toMatchObject([{ model: OPUS, costUsd: 20, unpricedTokens: { output: 0 }, sessions: 1 }, { model: "some-new-model", costUsd: null, unpricedTokens: { output: 3e6 }, sessions: 2 }]);
  });

  it("put the model with the most new tokens first where no price tells, whatever it read from the cache", () => {
    const of = (model: string, output: number, cacheRead: number): Usage => ({ [model]: { standard: { input: 0, output, cacheRead, cacheWrite: 0, cacheWriteLong: 0 } } });
    const { models } = ask({ a: { turns: [[TODAY, { ...of("some-new-model", 1000, 9e6), ...of("another-new-model", 2000, 5) }]] } });
    expect(models.map(({ model }) => model)).toEqual(["another-new-model", "some-new-model"]);
  });

  it("have the money beyond turns on its day, under no model", () => {
    const { total, models } = ask({ a: { turns: [[MONDAY, out(OPUS, 1)]], beyond: [[TODAY, 3], [LONG_AGO, 50]] } });
    expect([total.costUsd, models.map(({ model, costUsd }) => [model, costUsd])]).toEqual([23, [[OPUS, 20], [null, 3]]]);
  });

  it("tell what has no time apart, and have it in the total of all", () => {
    const given = { a: { turns: [[null, out(OPUS, 1)], [LONG_AGO, out(OPUS, 2)]], counted: { activity: [{ at: null, messages: 1, words: 4 }] } } } satisfies Record<string, Given>;
    expect(ask(given)).toMatchObject({ total: { costUsd: 0, sessions: 0 }, undated: { costUsd: 20, words: 4, sessions: 1 } });
    const all = ask(given, { period: "all" });
    expect(all).toMatchObject({ period: { from: null }, before: null, total: { costUsd: 60, words: 4, sessions: 1 }, undated: { costUsd: 20 }, weeks: { 0: { monday: "2026-08-03", parts: [{ costUsd: 40 }] } } });
  });

  it("say which sessions have only their cost, and why", () => {
    const turns: Given["turns"] = [[TODAY, out(OPUS, 1)]];
    const answer = ask(
      {
        waiting: { turns },
        broken: { turns },
        test: { session: { kind: "test" }, turns },
        behind: { summary: { lastActiveAt: "2026-11-18T11:00:00Z" }, turns, counted: { endedAt: "2026-11-18T10:00:00Z" } },
        counted: { turns, counted: { endedAt: "2026-11-18T09:00:00Z" } },
        // Not of this week, so none of its concern.
        old: { turns: [[LONG_AGO, out(OPUS, 1)]] },
        // A file with nothing in it is no session that was active.
        empty: { session: { hidden: "empty" } },
      },
      {},
      ["broken"],
    );
    expect(answer.uncounted).toEqual({ waiting: 1, failed: 1, withoutCopy: 1, behind: 1 });
    expect(answer.total).toMatchObject({ costUsd: 100, sessions: 5, uncounted: 3 });
  });

  it("add up tools over sessions, only of the period", () => {
    const tool = (name: string, calls: number, failed: number, ms: number) => ({ name, calls, failed, ms });
    const { tools } = ask({
      a: { counted: { activity: [{ at: TODAY, workedMs: 1, tools: [tool("Bash", 3, 1, 50), tool("Read", 9, 0, 5)] }, { at: LAST_FRIDAY, tools: [tool("Bash", 100, 0, 100)] }] } },
      b: { counted: { activity: [{ at: MONDAY, workedMs: 1, tools: [tool("Bash", 1, 1, 10)] }] } },
    });
    expect(tools).toEqual([tool("Bash", 4, 2, 60), tool("Read", 9, 0, 5)]);
  });
});

describe("the most expensive sessions", () => {
  it("are ten, by their cost in the period", () => {
    const { expensive } = ask({
      ...Object.fromEntries(Array.from({ length: 12 }, (_, i): [string, Given] => [`s${i}`, { turns: [[TODAY, out(OPUS, i)]] }])),
      old: { turns: [[LONG_AGO, out(OPUS, 100)], [TODAY, out(OPUS, 10.5)]], summary: { costUsd: 2210 } },
    });
    expect(expensive.map(({ id }) => id)).toEqual(["s11", "old", "s10", "s9", "s8", "s7", "s6", "s5", "s4", "s3"]);
    expect(expensive[1]).toMatchObject({ costUsd: 210, sessions: 1, whole: { costUsd: 2210 } });
  });

  it("say what stands out in them, the most telling first", () => {
    const stands = (one: Given): unknown => ask({ a: one }).expensive[0]?.standsOut;
    const turns: Given["turns"] = [[TODAY, out(OPUS, 1)]];
    expect(stands({ turns })).toEqual([]);
    const theirs = { tokens: { input: 0, output: 1, cacheRead: 0, cacheWrite: 0 }, costUsd: 15 };
    expect(stands({ turns, summary: { subAgents: theirs } })).toEqual([{ what: "sub-agents", share: 0.75, costUsd: 15, count: null }]);
    expect(stands({ turns: [[TODAY, { ...out(OPUS, 1), ...out(FABLE, 1) }]] })).toEqual([{ what: "model", model: FABLE, share: 40 / 60, costUsd: 40 }]);
    const time = { workedMs: 60 * MIN, subAgentsMs: 20 * MIN, testsMs: 40 * MIN, toolsMs: 45 * MIN };
    expect(stands({ turns, counted: { time, compactions: 3 } })).toEqual([
      { what: "tools", ms: 45 * MIN, workMs: 60 * MIN },
      { what: "tests", ms: 40 * MIN, workMs: 80 * MIN },
      { what: "compactions", count: 3 },
    ]);
    // A large part of little time is nothing to speak of.
    expect(stands({ turns, counted: { time: { workedMs: 8 * MIN, testsMs: 7 * MIN, toolsMs: 7 * MIN }, compactions: 2 } })).toEqual([]);
  });

  describe("with more messages of the user's than usual", () => {
    const wrote = (messages: number, more: Given = {}): Given => ({ ...more, counted: { activity: [{ at: LONG_AGO, messages: 1 }, { at: TODAY, messages: messages - 1 }] } });
    /** Ten of the user's sessions with 6 to 15 messages, 11 in the middle one, and `one`, which alone cost something. */
    const messagesIn = (one: number, others: Record<string, Given> = {}, params: Partial<NumbersParams> = {}): unknown =>
      ask({ ...Object.fromEntries(Array.from({ length: 10 }, (_, i): [string, Given] => [`s${i}`, wrote(6 + i)])), one: wrote(one, { session: { ...inProjects("alpha"), kind: "crew" }, turns: [[TODAY, out(OPUS, 1)]] }), ...others }, params).expensive[0]?.standsOut;

    it("say so from twice as many on, all of the session's messages counted, whichever project is asked for", () => {
      expect(messagesIn(22)).toEqual([{ what: "messages", count: 22, usual: 11 }]);
      expect(messagesIn(22, {}, { project: "alpha" })).toEqual([{ what: "messages", count: 22, usual: 11 }]);
      expect(messagesIn(21)).toEqual([]);
    });

    it("say nothing of a few messages, however few are usual", () => {
      const short = Object.fromEntries(Array.from({ length: 12 }, (_, i): [string, Given] => [`short${i}`, wrote(2)]));
      expect(messagesIn(19, short)).toEqual([]);
      expect(messagesIn(20, short)).toEqual([{ what: "messages", count: 20, usual: 2 }]);
    });

    it("know what is usual only from ten sessions of the user's own in the last eight weeks", () => {
      const gone = (patch: Given): Record<string, Given> => ({ s0: { ...wrote(6), ...patch } });
      expect(messagesIn(90, gone({ session: { kind: "job" } }))).toEqual([]);
      expect(messagesIn(90, gone({ summary: { lastActiveAt: "2026-09-23T12:00:00Z" } }))).toEqual([]);
      expect(messagesIn(90, gone({ summary: { lastActiveAt: "2026-09-23T13:00:00Z" } }))).toHaveLength(1);
    });
  });
});
