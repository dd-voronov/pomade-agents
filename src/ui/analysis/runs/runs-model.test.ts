import { describe, expect, it } from "vitest";

import type { AnalysisList, ListItem, RunTold, SourceRef, StreamState } from "../../../shared/analysis-runs.ts";
import type { DocumentTold } from "../../../shared/language.ts";
import { testSession, testSummary } from "../../../shared/test-sessions.ts";
import type { Spent } from "../../../shared/usage-by-day.ts";
import type { LeadTold } from "../../../shared/analysis-leads.ts";
import { badEndOf, hasSteps, lastRunOf, leadOfRow, nextRunText, offeredSessions, olderDone, rowsByState, sayOf, stoppedShort, suggestionsBySession, titleOf } from "./runs-model.ts";

const NOW = new Date(2026, 11, 26, 12, 0);
const at = (day: number, hour = 9): string => new Date(2026, 11, day, hour).toISOString();
const session = (id: string): SourceRef => ({ kind: "session", id });
const stream = (patch: Partial<StreamState> = {}): StreamState => ({ stream: "knowledge", state: "waiting", readAt: null, counts: {}, ...patch });
const item = (patch: Partial<ListItem> = {}): ListItem => ({ source: session("a"), title: "A quiz", project: "quizlab", state: "waiting", asked: false, at: at(26), streams: [stream()], spent: null, ...patch });
const document = (patch: Partial<DocumentTold> = {}): DocumentTold => ({ name: "offer.docx", state: "waiting", reason: null, for: null, situation: null, aboutProblem: null, words: 100, writtenAt: at(20), ...patch });
const spent = (tokens: number, costUsd: number | null): Spent => ({ tokens: { input: tokens, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd }) as Spent;
const run = (patch: Partial<RunTold> = {}): RunTold => ({ run: 1, session: null, streams: ["knowledge"], options: {}, startedAt: at(26, 3), endedAt: at(26, 4), endedHow: "ended", sources: { session: 8 }, steps: { done: 20, failed: 0, stopped: 0, running: 0 }, spent: null, ...patch });
const say = (one: ListItem, of = testSession({ id: "a" }), suggestions = 0): string => sayOf(one, of, suggestions, NOW);

const lead = (patch: Partial<LeadTold> = {}): LeadTold => ({ lead: "lead:1", app: "pomade-agents", what: "sessions", run: 2, session: "s", sources: [session("a")], startedAt: at(26, 10), waitsSince: null, ended: null, ...patch });
const badly = lead({ ended: { at: at(26, 11), state: "failed", reason: "the agent waited an hour for you" } });

describe("the agent that works on a row", () => {
  it("is there while it goes on, on what it has and what still waits", () => {
    const works = [lead()];
    expect(leadOfRow(item(), works)?.lead).toBe("lead:1");
    expect(leadOfRow(item({ source: session("b") }), works)).toBeNull();
    expect(leadOfRow(item({ state: "analysed", streams: [stream({ state: "analysed" })] }), works)).toBeNull();
    expect(leadOfRow(item(), [badly])).toBeNull();
  });

  it("is told of in the row's line: that it starts, has it, needs you, or did not finish", () => {
    const line = (one: LeadTold | null, bad: string | null = null): string => sayOf(item(), testSession({ id: "a" }), 0, NOW, one, bad);
    expect(line(lead({ run: null }))).toBe("The agent starts");
    expect(line(lead())).toBe("An agent has it");
    expect(line(lead({ waitsSince: at(26, 11) }))).toMatch(/^Needs you .*11:00 · An agent has it$/);
    expect(line(null, badly.ended?.reason ?? null)).toBe("Not finished: the agent waited an hour for you.");
  });

  it("is told of as one that ended badly until another run came or it was the user who stopped it", () => {
    expect(badEndOf([badly], run({ run: 2 }))?.reason).toBe("the agent waited an hour for you");
    expect(badEndOf([badly], run({ run: 3 }))).toBeNull();
    expect(badEndOf([{ ...badly, run: null }], run({ startedAt: at(26, 3) }))?.reason).toBe("the agent waited an hour for you");
    expect(badEndOf([{ ...badly, run: null }], run({ startedAt: at(26, 11) }))).toBeNull();
    expect(badEndOf([badly, lead({ lead: "lead:2" })], null)).toBeNull();
    expect(badEndOf([lead({ ended: { at: at(26, 11), state: "stopped-by-you", reason: null } })], null)).toBeNull();
  });
});

describe("the rows by state", () => {
  it("follow the project, a document and what belongs to none being the Workspace's", () => {
    const items = [item(), item({ source: session("b"), project: null }), item({ source: { kind: "document", id: "offer.docx" }, project: null })];
    const ids = (project: string | null): string[] => rowsByState(items, [], project).waiting.map(({ source }) => source.id);
    expect(ids(null)).toEqual(["a", "b", "offer.docx"]);
    expect(ids("quizlab")).toEqual(["a"]);
    expect(ids("__workspace__")).toEqual(["b", "offer.docx"]);
  });

  it("keep one that a run is between two steps with among the running", () => {
    const rows = rowsByState([item({ goesOn: true, streams: [stream({ step: "review" })] }), item({ source: session("b") })], [], null);
    expect(rows.running.map(({ source }) => source.id)).toEqual(["a"]);
    expect(rows.waiting.map(({ source }) => source.id)).toEqual(["b"]);
  });

  it("have a document that cannot be read among the skipped, once", () => {
    const unread = document({ name: "scan.pdf", state: "not-read", reason: "it has no text" });
    const { skipped } = rowsByState([], [unread, document()], null);
    expect(skipped).toMatchObject([{ source: { kind: "document", id: "scan.pdf" } }]);
    expect(sayOf(skipped[0] ?? item(), undefined, 0, NOW)).toBe("It has no text");
    expect(rowsByState([item({ source: { kind: "document", id: "scan.pdf" }, state: "failed" })], [unread], null).skipped).toEqual([]);
    expect(rowsByState([], [unread], "quizlab").skipped).toEqual([]);
  });
});

describe("the older Done sessions", () => {
  const done = (id: string, patch: object = {}): ReturnType<typeof testSession> => testSession({ id, record: { id, provider: "claude-code", agent: "claude", status: "done", project: "quizlab", ...patch } });
  it("are those the analysis never takes by itself", () => {
    const all = [
      done("old", { moved: { at: at(1), to: "done" } }),
      done("unknown"),
      done("late", { moved: { at: at(20), to: "done" } }),
      done("listed"),
      { ...done("job"), kind: "job" as const },
      testSession({ id: "active" }),
    ];
    const list = { items: [item({ source: session("listed") })], since: at(14) };
    expect(olderDone(all, list, null)).toBe(2);
    expect(olderDone(all, list, "quizlab")).toBe(2);
    expect(olderDone(all, list, "other")).toBe(0);
  });
});

describe("the line under a name", () => {
  it("tells what came of an analyzed one", () => {
    const streams = [stream({ state: "analysed", counts: { kept: 3 } }), stream({ stream: "language", state: "analysed", counts: { finds: 1 } })];
    expect(sayOf(item({ state: "analysed", streams }), undefined, 2, NOW)).toBe("3 pieces · 1 language find · 2 suggestions");
    expect(sayOf(item({ state: "analysed", streams: [stream({ state: "analysed" })] }), undefined, 0, NOW)).toBe("Nothing worth keeping");
  });

  it("tells how often a failed one was tried, and why it failed", () => {
    expect(say(item({ state: "failed", streams: [stream({ state: "failed", attempts: 3, reason: "the result was not JSON" })] }))).toBe("Tried three times. The result was not JSON.");
    expect(say(item({ state: "failed", streams: [stream({ stream: "facts", state: "failed" })] }))).toBe("Its facts could not be counted. It failed.");
  });

  it("tells since when one waits, for what, and that it was tried", () => {
    const done = testSession({ id: "a", record: { id: "a", provider: "claude-code", agent: "claude", status: "done", moved: { at: at(26), to: "done" } } });
    expect(say(item(), done)).toBe("Done today, 09:00");
    expect(say(item({ streams: [stream({ attempts: 1, reason: "No tokens were left" })] }), done)).toBe("Done today, 09:00, tried once: No tokens were left");
    expect(say(item({ asked: true }), testSession({ id: "a", live: "idle", summary: testSummary({ id: "a", lastActiveAt: at(26, 11) }) }))).toBe("Still runs, last active today, 11:00");
    expect(say(item({ asked: true }))).toBe("Asked for today, 09:00");
    expect(say(item({ streams: [stream({ reason: "it was active a moment ago" })] }), done)).toBe("It was active a moment ago.");
    expect(sayOf(item({ source: { kind: "document", id: "offer.docx" } }), undefined, 0, NOW)).toBe("Dropped today, 09:00");
  });

  it("speaks to the user in the reason of a skipped one", () => {
    expect(say(item({ state: "skipped", streams: [stream({ state: "skipped", reason: "the user said nothing in it" })] }))).toBe("You said nothing in it");
  });

  it("is no error when the session or its name is unknown", () => {
    expect(titleOf({ source: session("0c096000-0000"), title: null }, undefined)).toBe("Session 0c096000");
    expect(titleOf({ source: { kind: "document", id: "a.md" }, title: null }, undefined)).toBe("a.md");
    expect(sayOf(item({ at: null }), undefined, 0, NOW)).not.toContain("Invalid");
  });
});

it("steps are there once something was read", () => {
  expect(hasSteps(item())).toBe(false);
  expect(hasSteps(item({ streams: [stream({ step: "extract" })] }))).toBe(true);
  expect(hasSteps(item({ streams: [stream({ readAt: at(1) })] }))).toBe(true);
});

it("a suggestion counts once for each of its sessions", () => {
  expect([...suggestionsBySession([{ sessions: ["a", "a", "b"] }, { sessions: ["a"] }])]).toEqual([["a", 2], ["b", 1]]);
});

describe("the head", () => {
  it("tells the last run", () => {
    expect(lastRunOf(null, NOW)).toEqual({ what: "No run yet", tokens: null, cost: null });
    expect(lastRunOf(run({ failedSources: 2, spent: spent(2_300_000, 4.82) }), NOW)).toEqual({ what: "Last run today, 03:00: 8 sessions, 2 failed", tokens: spent(2_300_000, null).tokens, cost: "~$4.82" });
    expect(lastRunOf(run({ sources: { session: 1, document: 1 }, spent: spent(900, null) }), NOW)).toEqual({ what: "Last run today, 03:00: 1 session and 1 document", tokens: spent(900, null).tokens, cost: null });
    expect(lastRunOf(run({ sources: {}, endedHow: "silent" }), NOW)).toEqual({ what: "Last run today, 03:00: nothing was read, stopped before its end", tokens: null, cost: null });
    expect(lastRunOf(run({ endedAt: null, endedHow: null }), NOW).what).toBe("Running since today, 03:00: 8 sessions so far");
  });

  it("tells the next one", () => {
    const next = new Date(2026, 11, 27, 3).toISOString();
    expect(nextRunText(next, 10, NOW)).toBe("Next run tonight at 03:00, at most 10");
    expect(nextRunText(next, "all", NOW)).toBe("Next run tonight at 03:00, all that wait");
    expect(nextRunText(next, null, NOW)).toBe("Next run tonight at 03:00");
    expect(nextRunText(null, 10, NOW)).toBe("Runs only when you start it");
  });

  it("tells why the last run came to nothing, while that still waits", () => {
    const lastRun = run({ steps: { done: 0, failed: 2, stopped: 0, running: 0 } });
    const tried = item({ streams: [stream({ attempts: 1, reason: "No tokens were left" })] });
    const list = (patch: Partial<Pick<AnalysisList, "lastRun" | "items">>): Pick<AnalysisList, "lastRun" | "items"> => ({ lastRun, items: [tried], ...patch });
    expect(stoppedShort(list({}))).toBe("The last run finished nothing: No tokens were left.");
    expect(stoppedShort(list({ items: [tried, item({ streams: [stream({ attempts: 1, reason: "It was too long" })] })] }))).toBe("The last run finished nothing.");
    expect(stoppedShort(list({ items: [item()] }))).toBeNull();
    expect(stoppedShort(list({ lastRun: run() }))).toBeNull();
    expect(stoppedShort(list({ lastRun: null }))).toBeNull();
  });
});

describe("the sessions to choose from", () => {
  const one = (id: string, name: string, hour: number, patch: object = {}): ReturnType<typeof testSession> =>
    testSession({ id, summary: testSummary({ id, firstMessage: { text: name, at: at(26, hour) }, lastActiveAt: at(26, hour) }), attribution: { projects: ["quizlab"], by: "folder", sharedFolder: false }, record: null, ...patch });
  const names = new Map([["quizlab", "QuizLab"]]);
  const all = [one("read", "Sounds of the quiz", 11), one("early", "Colors of the quiz", 8), one("late", "A new sound", 10, { live: "working" }), one("now", "Being read", 11), one("job", "A job", 11, { kind: "job" }), one("hidden", "Hidden", 11, { hidden: "user" })];
  const items = [item({ source: session("read"), state: "analysed" }), item({ source: session("now"), state: "running" })];
  const ids = (query: string): string[] => offeredSessions(all, items, names, query, NOW).map((offered) => offered.session.id);
  it("are those that are read and not being read, the analyzed ones last", () => {
    expect(ids("")).toEqual(["late", "early", "read"]);
    expect(offeredSessions(all, items, names, "", NOW).map(({ detail, again }) => [detail, again])).toEqual([
      ["Still runs: only what is there so far is read · QuizLab · 2h", false],
      [expect.stringMatching(/^QuizLab · 4h/), false],
      [expect.stringMatching(/analyzed, reads it again$/), true],
    ]);
  });
  it("are found by every word, in the name or the project's", () => {
    expect(ids("quiz sound")).toEqual(["late", "read"]);
    expect(ids("  COLORS ")).toEqual(["early"]);
    expect(ids("nothing")).toEqual([]);
  });
});
