import { describe, expect, it } from "vitest";

import type { LimitAccount, LimitsAnswer } from "../../shared/limits.ts";
import { STARTING_MAP, type ModelChoice, type ModelChosen, type RefusedCode } from "../../shared/model-choice.ts";
import { accountText, noAccountsText, startNow } from "./model-choice-copy.ts";

const NOW = new Date(2026, 10, 23, 11, 40);
const ACCOUNT: LimitAccount = { id: "a", provider: "claude", name: "Personal", email: "me@example.com", plan: "max", agents: ["claude"], state: "ok", readAt: null, windows: [], extraUsage: null };
const CHOSEN: ModelChosen = { chosen: true, agent: "claude", model: "opus", account: "a", level: "high", code: "level", band: "room", leftPercent: 80, reason: "r." };
const say = (choice: ModelChoice, level: "high" | "premium" = "high") => startNow(choice, level, STARTING_MAP, [ACCOUNT], NOW);
const refusal = (code: RefusedCode, resetsAt: string | null = null): ModelChoice => ({ chosen: false, code, resetsAt, reason: "r." });

describe("a start right now", () => {
  it("names the model and the account, and why when it is not simply the level's model", () => {
    expect(say(CHOSEN)).toEqual({ text: "Opus on Personal", why: "", bad: false });
    expect(say({ ...CHOSEN, band: "conserve" }).why).toBe("");
    expect(say({ ...CHOSEN, band: "near-floor", leftPercent: 7 }).why).toBe("little left");
    expect(say({ ...CHOSEN, band: "unknown", leftPercent: null }).why).toBe("limits unknown");
    expect(say({ ...CHOSEN, code: "fallback", band: "near-floor", leftPercent: 7 }, "premium").why).toBe("Fable is used up");
  });

  it("says until when it waits, or why there is none", () => {
    expect(say(refusal("used-up", new Date(2026, 10, 23, 14, 0).toISOString()))).toEqual({ text: "Waits until today 14:00", why: "", bad: true });
    expect(say(refusal("used-up")).text).toBe("Waits until the reset");
    expect(say(refusal("none-automatic")).text).toBe("No account may be used");
    const signedOut = (accounts: LimitAccount[]) => startNow(refusal("not-signed-in"), "high", STARTING_MAP, accounts, NOW).text;
    expect(signedOut([])).toBe("No account is signed in");
    expect(signedOut([{ ...ACCOUNT, provider: "codex" }])).toBe("No Claude account is signed in");
    expect(signedOut([ACCOUNT])).toBe("Only hidden agents are signed in");
    expect(say(refusal("not-read-yet")).text).toBe("The accounts are not read yet");
    expect(say(refusal("settings-unusable")).text).toBe("The settings cannot be read");
  });
});

it("an account shows its plan and e-mail, or the one that is known", () => {
  expect(accountText(ACCOUNT)).toBe("Claude Max · me@example.com");
  expect(accountText({ ...ACCOUNT, plan: null })).toBe("me@example.com");
  expect(accountText({ ...ACCOUNT, provider: "codex", plan: "go", email: null })).toBe("ChatGPT Go");
  expect(accountText({ ...ACCOUNT, provider: "codex", plan: null, email: null })).toBe("E-mail not known");
});

it("no accounts says whether they were read", () => {
  const limits: LimitsAnswer = { epoch: "e", revision: 1, reading: false, checkedAt: NOW.toISOString(), problem: null, accounts: [], agents: [] };
  expect(noAccountsText(null)).toBe("Reading the accounts…");
  expect(noAccountsText(limits)).toBe("No agent is signed in to a Claude account.");
  expect(noAccountsText({ ...limits, problem: "No claude." })).toBe("No claude.");
  expect(noAccountsText({ ...limits, agents: [{ agent: "claude", state: "unknown", account: null }] })).toBe("The accounts could not be read.");
});
