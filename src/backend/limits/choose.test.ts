import { describe, expect, it } from "vitest";

import type { LimitAccount, LimitAgent, LimitWindow } from "../../shared/limits.ts";
import { STARTING_MAP, isModelChoice, type ChooseParams, type ModelChoice } from "../../shared/model-choice.ts";
import { chooseModel, type ChoiceFacts, type Startable } from "./choose.ts";

const NOW = new Date("2026-11-23T12:00:00Z");
const HOUR = 3600;
const inHours = (h: number): string => new Date(NOW.getTime() + h * HOUR * 1000).toISOString();

/** An account's shares used: its 5 hours (half gone), its week (half gone), and one model's week each. */
interface Used {
  session?: number;
  week?: number;
  models?: Record<string, number>;
  back?: number;
  state?: LimitAccount["state"];
}
function account(id: string, agents: string[], { session = 10, week = 10, models = {}, back = 2.5, state = "ok" }: Used = {}): LimitAccount {
  const windows: LimitWindow[] = [
    { id: "session", seconds: 5 * HOUR, scope: null, usedPercent: session, resetsAt: inHours(back) },
    { id: "week", seconds: 168 * HOUR, scope: null, usedPercent: week, resetsAt: inHours(84) },
    ...Object.entries(models).map(([name, usedPercent]) => ({ id: name, seconds: 168 * HOUR, scope: { kind: "model" as const, name }, usedPercent, resetsAt: inHours(80) })),
  ];
  return { id, provider: "claude", name: `${id}@example.com`, email: `${id}@example.com`, plan: "max", agents, state, readAt: NOW.toISOString(), windows, extraUsage: { state: "available", usedPercent: 0 } };
}

function facts(accounts: LimitAccount[], over: Partial<ChoiceFacts> & { extra?: LimitAgent[]; also?: Startable[]; hidden?: string[] } = {}): ChoiceFacts {
  const { extra = [], also = [], hidden = [], ...rest } = over;
  const agents: LimitAgent[] = accounts.flatMap((a) => a.agents.map((agent) => ({ agent, state: "account" as const, account: a.id })));
  const ids = [...agents, ...extra].map((a) => a.agent).sort((a, b) => Number(b === "claude") - Number(a === "claude") || a.localeCompare(b));
  return {
    roster: [...ids.map((id): Startable => ({ id, provider: "claude", hidden: hidden.includes(id) })), { id: "codex", provider: "codex", hidden: false }, ...also],
    accounts,
    agents: [...agents, ...extra],
    offered: null,
    unusable: null,
    levels: STARTING_MAP,
    automatic: () => true,
    givenName: () => null,
    now: NOW,
    ...rest,
  };
}

const choose = (params: ChooseParams, f: ChoiceFacts): ModelChoice => {
  const choice = chooseModel(params, f);
  expect(isModelChoice(choice)).toBe(true);
  expect(choice.reason).not.toContain("@");
  expect(choice.reason).toMatch(/^[^.]+\.$/);
  return choice;
};
/** The account's limit of each of `models` is spent. */
const spent = (...models: string[]): Used => ({ models: Object.fromEntries(models.map((m) => [m, 100])) });

describe("the level", () => {
  it.each([["low", "haiku"], ["medium", "sonnet"], ["high", "opus"], ["premium", "fable"]] as const)("%s gets %s while it has room", (level, model) => {
    expect(choose({ level }, facts([account("a", ["claude"])]))).toMatchObject({ chosen: true, agent: "claude", account: "a", model, level, code: "level", band: "room", leftPercent: 90 });
  });

  it("is medium when none is given, and stands for the model the user mapped to it", () => {
    expect(choose({}, facts([account("a", ["claude"])]))).toMatchObject({ level: "medium", model: "sonnet" });
    expect(choose({}, facts([account("a", ["claude"])], { levels: { ...STARTING_MAP, medium: "opus" } }))).toMatchObject({ level: "medium", model: "opus", reason: "Opus is the model for Normal; claude: 90% left." });
  });

  it.each([
    ["premium", ["Fable"], "opus", "high"],
    ["premium", ["Fable", "Opus"], "sonnet", "medium"],
    ["premium", ["Fable", "Opus", "Sonnet"], "haiku", "low"],
    ["high", ["Opus"], "sonnet", "medium"],
    ["medium", ["Sonnet"], "opus", "high"],
    ["medium", ["Sonnet", "Opus"], "haiku", "low"],
    ["low", ["Haiku"], "sonnet", "medium"],
    ["low", ["Haiku", "Sonnet"], "opus", "high"],
  ] as const)("%s with %j used up falls back to %s", (level, used, model, served) => {
    expect(choose({ level }, facts([account("a", ["claude"], spent(...used))]))).toMatchObject({ chosen: true, model, level: served, code: "fallback" });
  });

  it.each([
    ["premium", ["Fable", "Opus", "Sonnet", "Haiku"]],
    ["high", ["Opus", "Sonnet"]],
    ["medium", ["Sonnet", "Opus", "Haiku"]],
    ["low", ["Haiku", "Sonnet", "Opus"]],
  ] as const)("%s with its whole row used up is refused, never served by Fable", (level, used) => {
    expect(choose({ level }, facts([account("a", ["claude"], spent(...used))]))).toMatchObject({ chosen: false, code: "used-up", resetsAt: inHours(80) });
  });

  it("falls back only when no account has room for its model: one nearly used up still serves", () => {
    const f = facts([account("a", ["claude"], { models: { Fable: 100 } }), account("b", ["claude-b"], { models: { Fable: 95 } })]);
    expect(choose({ level: "premium" }, f)).toMatchObject({ agent: "claude-b", model: "fable", band: "near-floor", reason: "Fable is the model for On demand; claude-b: only 5% left." });
  });

  it("says whose place the other model takes", () => {
    expect(choose({ level: "premium" }, facts([account("a", ["claude"], spent("Fable"))])).reason).toBe("Fable is used up, so Opus instead; claude: 90% left.");
  });
});

describe("the account", () => {
  const two = (a: Used, b: Used): ChoiceFacts => facts([account("a", ["claude"], a), account("b", ["claude-b"], b)]);

  it("with the most left wins among those with room; the roster's order decides between equals", () => {
    expect(choose({}, two({ week: 40 }, { week: 12 }))).toMatchObject({ account: "b", agent: "claude-b", leftPercent: 88 });
    expect(choose({}, two({ week: 12 }, { week: 40 }))).toMatchObject({ account: "a" });
    expect(choose({}, two({}, {}))).toMatchObject({ account: "a" });
  });

  it.each<[string, Used, Used, string]>([
    ["room before one that would run out first", { session: 60 }, { week: 50, session: 50 }, "room"],
    ["one that would run out before a nearly used-up one", { session: 92 }, { session: 80 }, "conserve"],
    ["a nearly used-up one before an unknown one", { state: "unreadable" }, { session: 95 }, "near-floor"],
    ["an unknown one before a used-up one", { week: 100 }, { state: "unreadable" }, "unknown"],
  ])("ranks by band: %s", (_what, a, b, band) => {
    expect(choose({}, two(a, b))).toMatchObject({ account: "b", band });
  });

  it("with an unknown reading is used, and the reason says so", () => {
    expect(choose({ level: "high" }, facts([account("a", ["claude"], { week: 100, state: "unreadable" })]))).toMatchObject({
      chosen: true,
      model: "opus",
      code: "level",
      band: "unknown",
      leftPercent: null,
      reason: "Opus is the model for Hard; claude: its remaining limits are unknown.",
    });
  });

  it("that is switched off is left out, however much it has", () => {
    const f = two({ week: 50 }, {});
    expect(choose({}, { ...f, automatic: (id) => id === "a" })).toMatchObject({ account: "a" });
    expect(choose({}, { ...f, automatic: () => false })).toMatchObject({ chosen: false, code: "none-automatic", resetsAt: null });
  });

  it("goes by its given name in the reason, else by the agent's id", () => {
    const f = two({}, { week: 100 });
    expect(choose({}, { ...f, givenName: (id) => (id === "a" ? "Personal" : null) }).reason).toBe("Sonnet is the model for Normal; Personal: 90% left.");
    expect(choose({}, facts([account("a", ["claude"], { session: 60 })])).reason).toBe("Sonnet is the model for Normal; claude: 40% left, which at this pace runs out before the reset.");
  });
});

describe("the agent", () => {
  it("is the account's built-in one, else its first in the roster's order", () => {
    expect(choose({}, facts([account("a", ["claude-b", "claude", "claude-a"])]))).toMatchObject({ agent: "claude" });
    expect(choose({}, facts([account("a", ["claude-b", "claude-a"])]))).toMatchObject({ agent: "claude-a" });
  });

  it("is one of the candidates when some are named, bound by its account's limits and switch", () => {
    const f = facts([account("a", ["claude", "claude-a"]), account("b", ["claude-b"], { week: 100 })]);
    expect(choose({ agents: ["claude-a", "claude-b"] }, f)).toMatchObject({ agent: "claude-a" });
    expect(choose({ agents: ["claude-b"] }, f)).toMatchObject({ chosen: false, code: "used-up", resetsAt: inHours(84), reason: "The limits for Sonnet, Opus and Haiku are used up on claude-b." });
    expect(choose({ agents: ["claude-a"] }, { ...f, automatic: (id) => id === "b" })).toMatchObject({ chosen: false, code: "none-automatic" });
  });

  it("is a hidden one only when it is named", () => {
    const f = facts([account("a", ["claude", "claude-a"])], { hidden: ["claude"] });
    expect(choose({}, f)).toMatchObject({ agent: "claude-a" });
    expect(choose({ agents: ["claude"] }, f)).toMatchObject({ agent: "claude" });
    expect(choose({}, facts([account("a", ["claude"])], { hidden: ["claude"] }))).toMatchObject({ chosen: false, code: "not-signed-in" });
  });

  it("is never a Codex one", () => {
    const f = facts([account("a", ["claude"])]);
    expect(choose({ agents: ["codex"] }, f)).toMatchObject({ chosen: false, code: "codex-unsupported" });
    expect(choose({ agents: ["codex", "claude"] }, f)).toMatchObject({ agent: "claude" });
    // Codex limits, once they are read, belong to accounts of their own.
    const codex: LimitAccount = { ...account("c", ["codex"], { session: 0, week: 0 }), provider: "codex" };
    expect(choose({}, facts([codex, account("a", ["claude"])], { roster: f.roster }))).toMatchObject({ agent: "claude" });
    // Nor does one stand in for a Claude sign-in, or for Claude limits that are used up.
    const signedOut = facts([codex], { roster: f.roster, extra: [{ agent: "claude", state: "signed-out", account: null }] });
    expect(choose({}, signedOut)).toMatchObject({ chosen: false, code: "not-signed-in" });
    expect(choose({}, facts([codex, account("a", ["claude"], { week: 100 })], { roster: f.roster }))).toMatchObject({ chosen: false, code: "used-up", resetsAt: inHours(84) });
    // One that could not be asked leaves nothing open about Claude's.
    const unasked = facts([], { roster: f.roster, extra: [{ agent: "claude", state: "signed-out", account: null }, { agent: "codex", state: "unknown", account: null }] });
    expect(choose({}, { ...unasked, roster: f.roster })).toMatchObject({ code: "not-signed-in" });
  });
});

describe("a named model", () => {
  const f = facts([account("a", ["claude"], spent("Fable")), account("b", ["claude-b"], { week: 60, models: { Fable: 70 } })]);

  it("is honoured as named, on an account that has room for it", () => {
    expect(choose({ model: "Opus", level: "low" }, f)).toMatchObject({ model: "opus", level: null, code: "named", account: "a", reason: "Opus was asked for by name; claude: 90% left." });
    expect(choose({ model: "claude-fable-5-2" }, f)).toMatchObject({ model: "claude-fable-5-2", account: "b" });
    expect(choose({ model: "opus[1m]" }, f)).toMatchObject({ model: "opus[1m]" });
  });

  it("is refused, never swapped, when it is used up or no Claude model known here", () => {
    expect(choose({ model: "fable", agents: ["claude"] }, f)).toEqual({ chosen: false, code: "used-up", resetsAt: inHours(80), reason: "The limits for Fable are used up on claude." });
    expect(choose({ model: "gpt-5" }, f)).toMatchObject({ chosen: false, code: "unknown-model", resetsAt: null });
  });
});

describe("a refusal", () => {
  it("with every account spent names the earliest reset that would allow a start", () => {
    // `a` waits for its week though its 5 hours are back sooner; `b` for its 5 hours.
    const f = facts([account("a", ["claude"], { session: 100, week: 100, back: 1 }), account("b", ["claude-b"], { session: 100, back: 4 })]);
    expect(choose({}, f)).toEqual({ chosen: false, code: "used-up", resetsAt: inHours(4), reason: "The limits for Sonnet, Opus and Haiku are used up on claude and claude-b." });
  });

  it("does not guess a reset nobody told", () => {
    const a = account("a", ["claude"], { week: 100 });
    for (const window of a.windows) window.resetsAt = window.id === "week" ? null : window.resetsAt;
    expect(choose({}, facts([a]))).toMatchObject({ code: "used-up", resetsAt: null });
  });

  const out: LimitAgent[] = [{ agent: "claude", state: "signed-out", account: null }];
  it("tells nobody signed in from nobody asked yet", () => {
    expect(choose({}, facts([], { extra: out }))).toMatchObject({ code: "not-signed-in", reason: "No Claude agent is signed in to a Claude subscription." });
    expect(choose({}, facts([], { extra: [{ agent: "claude", state: "no-subscription", account: null }] }))).toMatchObject({ code: "not-signed-in" });
    expect(choose({}, facts([], { extra: [...out, { agent: "claude-a", state: "unknown", account: null }] }))).toMatchObject({ code: "not-read-yet" });
    expect(choose({}, facts([], { also: [{ id: "claude", provider: "claude", hidden: false }] }))).toMatchObject({ code: "not-read-yet" });
    expect(choose({ agents: ["claude"] }, facts([account("a", ["claude-a"])], { extra: out }))).toMatchObject({ code: "not-signed-in" });
  });
});

describe("a project", () => {
  const two = [account("a", ["claude"]), account("b", ["claude-b"], { week: 50 })];

  it("leaves only the agents it offers to choose among", () => {
    expect(choose({}, facts(two))).toMatchObject({ agent: "claude" });
    expect(choose({}, facts(two, { offered: ["claude-b", "codex"] }))).toMatchObject({ agent: "claude-b" });
    expect(choose({ agents: ["claude", "claude-b"] }, facts(two, { offered: ["claude-b"] }))).toMatchObject({ agent: "claude-b" });
    expect(choose({}, facts(two, { offered: ["claude-b"], automatic: (id) => id === "a" }))).toMatchObject({ code: "none-automatic", reason: "“Allow automatic starts” is off in the Agents app’s Settings for the accounts of the project’s agents." });
  });

  it("refuses a named agent it does not offer, a hidden one with why, and Codex only when it offers it", () => {
    const f = facts(two, { offered: ["claude-b"], hidden: ["claude"] });
    expect(choose({ agents: ["claude"] }, f)).toEqual({ chosen: false, code: "not-in-project", resetsAt: null, reason: "The project does not offer claude; a hidden agent is offered by none." });
    expect(choose({ agents: ["codex"] }, f)).toMatchObject({ code: "not-in-project", reason: "The project does not offer codex." });
    expect(choose({ agents: ["codex"] }, facts(two, { offered: ["codex"] }))).toMatchObject({ code: "codex-unsupported" });
  });

  it("that offers no Claude agent says so, not that nobody is signed in", () => {
    for (const offered of [[], ["codex"]]) expect(choose({}, facts(two, { offered }))).toMatchObject({ code: "not-in-project", reason: "The project offers no Claude Code agent." });
  });
});
