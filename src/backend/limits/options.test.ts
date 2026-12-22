import { describe, expect, it } from "vitest";

import type { LimitAccount, LimitAgent, LimitWindow } from "../../shared/limits.ts";
import { LEVEL_MODELS, STARTING_MAP } from "../../shared/model-choice.ts";
import { isStartOptions, type AgentOption } from "../../shared/start-options.ts";
import { chooseModel, type Startable } from "./choose.ts";
import { startOptions, type OptionFacts } from "./options.ts";

const NOW = new Date("2026-11-23T12:00:00Z");
const DAY = 86_400;
const inDays = (days: number): string => new Date(NOW.getTime() + days * DAY * 1000).toISOString();
const week = (usedPercent: number, resetsAt: string | null = inDays(3.5), model?: string): LimitWindow => ({ id: model ?? "week", seconds: 7 * DAY, scope: model === undefined ? null : { kind: "model", name: model }, usedPercent, resetsAt });

const account = (id: string, windows: LimitWindow[], over: Partial<LimitAccount> = {}): LimitAccount => ({
  id,
  provider: "claude",
  name: `${id}@example.com`,
  email: `${id}@example.com`,
  plan: "max",
  agents: [],
  state: "ok",
  readAt: NOW.toISOString(),
  windows,
  extraUsage: null,
  ...over,
});

/** One agent for each way to stand. */
const ACCOUNTS = [
  account("room", [week(10)]),
  account("spent", [week(100), week(20, null, "Fable")]),
  account("no-fable", [week(20), week(100, inDays(2), "Fable")]),
  account("off", [week(10)]),
  account("old", [week(10)], { readAt: inDays(-1) }),
  account("failed", [week(100)], { state: "unreadable" }),
  account("gpt", [week(3)], { provider: "codex", plan: "go" }),
];
const AGENTS: LimitAgent[] = [
  ...ACCOUNTS.map(({ id }): LimitAgent => ({ agent: `on-${id}`, state: "account", account: id })),
  { agent: "signed-out", state: "signed-out", account: null },
  { agent: "api-key", state: "no-subscription", account: null },
  { agent: "unasked", state: "unknown", account: null },
];
const ROSTER: Startable[] = [...AGENTS.map(({ agent }) => agent), "brand-new", "codex-out"].map((id) => ({ id, provider: id === "on-gpt" || id === "codex-out" ? "codex" : "claude", hidden: false }));

const facts = (over: Partial<OptionFacts> = {}): OptionFacts => ({
  roster: ROSTER,
  accounts: ACCOUNTS,
  agents: AGENTS,
  offered: ROSTER.map(({ id }) => id),
  unusable: null,
  levels: STARTING_MAP,
  automatic: (id) => id !== "off",
  givenName: (id) => (id === "room" ? "Personal" : null),
  nameOf: (id) => id.toUpperCase(),
  codexModels: () => [{ model: "gpt-example", name: "GPT Example", efforts: ["low", "high"] }],
  now: NOW,
  ...over,
});
const agentOf = (id: string, over?: Partial<OptionFacts>): AgentOption => {
  const option = startOptions(facts(over)).agents.find(({ agent }) => agent === id);
  if (option === undefined) throw new Error(`no ${id}`);
  return option;
};

describe("the project roster", () => {
  it.each([
    ["the settings read", {}],
    ["the settings unreadable", { unusable: "It is broken." }],
  ])("says of each agent and model what the chooser answers for them, with %s", (_, over) => {
    const f = facts(over);
    const { agents } = startOptions(f);
    expect(agents.map(({ agent }) => agent)).toEqual(ROSTER.map(({ id }) => id));
    for (const { agent, provider, blocked, models } of agents) {
      const answers = provider === "codex" ? [chooseModel({ agents: [agent] }, f)] : LEVEL_MODELS.map((model) => chooseModel({ agents: [agent], model }, f));
      expect(blocked === null).toBe(answers.some(({ chosen }) => chosen));
      answers.forEach((answer, i) => {
        const model = models?.[i];
        if (answer.chosen) expect(model).toMatchObject({ blocked: null, band: answer.band, leftPercent: answer.leftPercent });
        else expect(model ?? { blocked }).toMatchObject({ blocked: { code: answer.code, resetsAt: answer.resetsAt } });
      });
    }
  });

  it("gives each agent that cannot be started its own reason", () => {
    const whys = startOptions(facts()).agents.map(({ agent, blocked }) => [agent, blocked?.code ?? null, blocked?.reason ?? null]);
    expect(whys).toEqual([
      ["on-room", null, null],
      ["on-spent", "used-up", "The limits for every model of on-spent are used up."],
      ["on-no-fable", null, null],
      ["on-off", "none-automatic", "“Allow automatic starts” is off in the Agents app’s Settings for the account of on-off."],
      ["on-old", null, null],
      ["on-failed", null, null],
      ["on-gpt", "codex-unsupported", "Codex agents cannot be started this way yet, only Claude Code agents."],
      ["signed-out", "not-signed-in", "signed-out is not signed in."],
      ["api-key", "not-signed-in", "api-key is signed in without a Claude subscription."],
      ["unasked", "not-read-yet", "The Agents app does not know yet which account unasked is signed in to."],
      ["brand-new", "not-read-yet", "The Agents app does not know yet which account brand-new is signed in to."],
      ["codex-out", "codex-unsupported", "Codex agents cannot be started this way yet, only Claude Code agents."],
    ]);
  });

  it("blocks only its own model with a limit of one model, and says when it is back", () => {
    const { models } = agentOf("on-no-fable");
    expect(models?.map(({ model, blocked, leftPercent }) => [model, blocked?.code ?? null, leftPercent])).toEqual([["haiku", null, 80], ["sonnet", null, 80], ["opus", null, 80], ["fable", "used-up", null]]);
    expect(models?.[3]?.blocked).toEqual({ code: "used-up", resetsAt: inDays(2), reason: "The limits for Fable are used up on on-no-fable." });
    expect(agentOf("on-spent").blocked?.resetsAt).toBe(inDays(3.5));
  });

  it("lists a Codex agent's models under the names Codex takes, and says when they are not known", () => {
    expect(agentOf("on-gpt").models).toMatchObject([{ model: "gpt-example", name: "GPT Example", efforts: ["low", "high"], blocked: { code: "codex-unsupported" } }]);
    expect(agentOf("on-gpt", { codexModels: () => null }).models).toBeNull();
    expect(agentOf("codex-out").models).toBeNull();
  });

  it("holds the accounts of its agents once, with how old they are and no e-mail", () => {
    const answer = startOptions(facts());
    expect(answer.accounts.map(({ id, name, automatic, state, known }) => [id, name, automatic, state, known])).toEqual([
      ["room", "Personal", true, "ok", true],
      ["spent", null, true, "ok", true],
      ["no-fable", null, true, "ok", true],
      ["off", null, false, "ok", true],
      ["old", null, true, "ok", false],
      ["failed", null, true, "unreadable", false],
      ["gpt", null, null, "ok", true],
    ]);
    expect(JSON.stringify(answer)).not.toContain("@");
    expect(isStartOptions(JSON.parse(JSON.stringify({ project: null, reading: false, checkedAt: null, ...answer })))).toBe(true);
    expect(startOptions(facts({ offered: ["signed-out", "on-room"] }))).toMatchObject({ agents: [{ agent: "on-room" }, { agent: "signed-out" }], accounts: [{ id: "room" }] });
    expect(startOptions(facts({ unusable: "It is broken." })).accounts[0]?.automatic).toBeNull();
  });
});
