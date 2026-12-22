import { HostError } from "pomade-kit/sdk";
import { describe, expect, it } from "vitest";

import type { LimitAccount, LimitsAnswer } from "../../shared/limits.ts";
import { STARTING_MAP } from "../../shared/model-choice.ts";
import type { Roster } from "../roster/roster.ts";
import type { ModelSettingsStore } from "../settings/model-settings.ts";
import { startModels } from "./models.ts";

const NOW = new Date("2026-11-23T12:00:00Z");
const accountOf = (id: string, provider: "claude" | "codex"): LimitAccount => ({
  id,
  provider,
  name: provider,
  email: null,
  plan: null,
  agents: [provider],
  state: "ok",
  readAt: NOW.toISOString(),
  windows: [{ id: "week", seconds: 604_800, scope: null, usedPercent: 0, resetsAt: null }],
  extraUsage: null,
});

function harness(settings: Partial<ModelSettingsStore> = {}) {
  let answer: LimitsAnswer = {
    epoch: "e",
    revision: 1,
    reading: true,
    checkedAt: null,
    problem: null,
    accounts: [accountOf("a", "claude"), accountOf("c", "codex")],
    agents: [{ agent: "claude", state: "account", account: "a" }],
  };
  const heard = new Set<() => void>();
  const listeners = new Set<() => void>();
  const calls: unknown[][] = [];
  const roster = {
    answer: () => ({ agents: ["claude", "codex", "gone"].map((id) => ({ id })) }),
    agent: (id: string) => ({ orphan: id === "gone", profile: { provider: id === "codex" ? "codex" : "claude", hidden: false } }),
  } as unknown as Pick<Roster, "answer" | "agent">;
  const models = startModels({
    roster,
    limits: { answer: () => answer, onChange: (listener) => (heard.add(() => listener({ epoch: "e", revision: 1 })), () => heard.clear()) },
    settings: {
      levels: () => STARTING_MAP,
      givenName: () => null,
      automatic: () => new Map([["a", true]]),
      off: () => null,
      unusable: () => null,
      see: (accounts) => void calls.push(["see", accounts.map((a) => a.id)]),
      setAccount: (id, change) => {
        calls.push(["setAccount", id, change]);
        return Promise.resolve();
      },
      setLevelModel: () => Promise.reject(new Error("EACCES")),
      onChange: () => () => undefined,
      stop: () => undefined,
      ...settings,
    },
    codexModels: { of: () => null, onChange: (listener) => (listeners.add(listener), () => listeners.delete(listener)) },
    now: () => NOW,
  });
  return {
    models,
    calls,
    listeners,
    say(next: Partial<LimitsAnswer>) {
      answer = { ...answer, ...next };
      for (const listener of heard) listener();
    },
  };
}

describe("the accounts seen", () => {
  it("are written down when a round has ended, never while it runs", () => {
    const h = harness();
    h.say({ revision: 2 });
    h.say({ checkedAt: NOW.toISOString() });
    expect(h.calls).toEqual([]);
    h.say({ reading: false });
    expect(h.calls).toEqual([["see", ["a", "c"]]]);
    h.models.stop();
    h.say({ revision: 3 });
    expect(h.calls).toHaveLength(1);
  });
});

describe("the choice", () => {
  it("of an agent not in the roster, or an orphan, is not found", () => {
    const { models } = harness();
    for (const agent of ["nobody", "gone"]) expect(() => models.choose({ agents: ["claude", agent] })).toThrow(expect.objectContaining({ code: "not-found" }) as Error);
  });

  it("is refused while the settings cannot be read, in the preview too", () => {
    const { models } = harness({ unusable: () => "It is broken." });
    expect(models.choose({})).toEqual({ chosen: false, code: "settings-unusable", resetsAt: null, reason: "It is broken." });
    expect(models.settings().now.premium).toMatchObject({ code: "settings-unusable" });
  });

  it("is what the preview shows for each level", () => {
    const { models } = harness();
    const { now } = models.settings();
    for (const level of ["low", "medium", "high", "premium"] as const) expect(now[level]).toEqual(models.choose({ level }));
  });
});

describe("a Codex account's models", () => {
  it("are told of like a change of the settings", () => {
    const { models, listeners } = harness();
    const heard: number[] = [];
    const off = models.onChange(({ revision }) => heard.push(revision));
    for (const listener of listeners) listener();
    expect(heard).toEqual([1]);
    off();
    expect(listeners.size).toBe(0);
  });
});

describe("a change of the settings", () => {
  it("takes an empty name for none, and a switch for Claude accounts only", async () => {
    const { models, calls } = harness();
    await models.setAccount({ account: "a", name: "  " });
    await models.setAccount({ account: "c", name: " ChatGPT " });
    expect(calls).toEqual([["setAccount", "a", { name: null }], ["setAccount", "c", { name: "ChatGPT" }]]);
    await expect(models.setAccount({ account: "c", automatic: true })).rejects.toMatchObject({ code: "invalid-params" });
    await expect(models.setAccount({ account: "x", name: "X" })).rejects.toMatchObject({ code: "not-found" });
  });

  it("fails with why it cannot be made", async () => {
    await expect(harness().models.setLevelModel({ level: "low", model: "opus" })).rejects.toMatchObject({ code: "io-error", message: "EACCES" });
    await expect(harness({ off: () => "No workspace." }).models.setLevelModel({ level: "low", model: "opus" })).rejects.toBeInstanceOf(HostError);
  });
});
