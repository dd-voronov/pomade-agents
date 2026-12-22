import { afterEach, describe, expect, it, vi } from "vitest";

import type { LimitsChanged } from "../../shared/limits.ts";
import type { Roster } from "../roster/roster.ts";
import { ClaudeCliError, NoClaudeError, type ClaudeCli, type ClaudeSignIn } from "./claude-cli.ts";
import type { ClaudeUsage } from "./claude-usage.ts";
import { startLimits, type Limits } from "./limits.ts";

const ME = "me@example.com";
const signedIn = (email: string | null, orgId: string | null = "org", plan: string | null = "max"): ClaudeSignIn => ({ state: "signed-in", identity: { email, orgId, plan } });
const used = (usedPercent: number): ClaudeUsage => ({ windows: [{ id: "session", seconds: 18_000, scope: null, usedPercent, resetsAt: null }], extraUsage: null });

type Answer<T> = T | Error;

/** Agents by id: `claude` is the built-in one, the rest keep the folder `/w/<id>`. */
function harness(ids: string[], options: { roundMs?: number; tickMs?: number } = {}) {
  const signIns: Record<string, Answer<ClaudeSignIn>> = {};
  const usages: Record<string, Answer<ClaudeUsage | null>> = {};
  const calls: string[] = [];
  const lines: string[] = [];
  const heard: LimitsChanged[] = [];
  let clock = Date.parse("2026-11-23T12:00:00Z");
  /** Set to hold every usage call until it is called. */
  const gate = { wait: null as Promise<void> | null };
  const agentOf = (dir: string | null): string => (dir === null ? "claude" : dir.slice(3));
  const give = <T>(answer: Answer<T> | undefined): Promise<T> => (answer === undefined || answer instanceof Error ? Promise.reject(answer ?? new ClaudeCliError("not set")) : Promise.resolve(answer));
  const claude: ClaudeCli = {
    signIn(dir) {
      calls.push(`auth ${agentOf(dir)}`);
      return give(signIns[agentOf(dir)]);
    },
    async usage(dir) {
      calls.push(`usage ${agentOf(dir)}`);
      await gate.wait;
      return give(usages[agentOf(dir)]);
    },
  };
  const profile = (id: string) => (id === "claude" ? { provider: "claude", kind: "builtin" } : { provider: id.startsWith("codex") ? "codex" : "claude", kind: "folder", configDir: `/w/${id}` });
  const roster = {
    answer: () => ({ agents: ids.map((id) => ({ id })) }),
    agent: (id: string) => (ids.includes(id) ? { orphan: id === "orphan", profile: profile(id) } : undefined),
  } as unknown as Pick<Roster, "answer" | "agent">;
  const start = (): Limits => {
    const limits = startLimits({ roster, home: "/h", workspace: "/w", claude, now: () => new Date(clock), log: (line) => lines.push(line), ...options });
    limits.onChange((changed) => heard.push(changed));
    running.push(limits);
    return limits;
  };
  return { ids, signIns, usages, calls, lines, heard, gate, start, pass: (ms: number) => (clock += ms) };
}

const running: Limits[] = [];
const done = (limits: Limits) => vi.waitFor(() => expect(limits.answer()).toMatchObject({ reading: false, checkedAt: expect.any(String) as string }));

afterEach(() => {
  for (const limits of running.splice(0)) limits.stop();
});

describe("the accounts", () => {
  it("are one entry and one read each, whoever is signed in; Codex and orphan agents are not asked", async () => {
    const h = harness(["claude", "claude-a", "claude-b", "codex", "orphan"]);
    Object.assign(h.signIns, { claude: signedIn(ME), "claude-a": signedIn(ME.toUpperCase()), "claude-b": { state: "signed-out" } });
    h.usages.claude = used(15.5);
    const limits = h.start();
    expect(limits.answer()).toMatchObject({ reading: true, checkedAt: null, accounts: [], agents: [] });
    await done(limits);
    const { accounts, agents } = limits.answer();
    expect(accounts).toMatchObject([{ provider: "claude", name: "Claude", email: ME, plan: "max", agents: ["claude", "claude-a"], state: "ok", windows: [{ usedPercent: 15.5 }] }]);
    expect(agents).toEqual([
      { agent: "claude", state: "account", account: accounts[0]?.id },
      { agent: "claude-a", state: "account", account: accounts[0]?.id },
      { agent: "claude-b", state: "signed-out", account: null },
    ]);
    expect(h.calls).toEqual(["auth claude", "auth claude-a", "auth claude-b", "usage claude"]);
    expect(accounts[0]?.id).not.toContain("example");
  });

  it("go by their e-mail once there are two, and by the organisation when one e-mail has two", async () => {
    const h = harness(["claude", "claude-a", "claude-b"]);
    Object.assign(h.signIns, { claude: signedIn(ME), "claude-a": signedIn("work@example.com"), "claude-b": signedIn(ME, "other") });
    Object.assign(h.usages, { claude: used(1), "claude-a": used(2), "claude-b": used(3) });
    const limits = h.start();
    await done(limits);
    expect(limits.answer().accounts.map((a) => [a.name, a.windows[0]?.usedPercent])).toEqual([[ME, 1], ["work@example.com", 2], [ME, 3]]);
  });

  it("with no limits of its own is no subscription without a plan, and unreadable with one", async () => {
    const h = harness(["claude", "claude-a"]);
    Object.assign(h.signIns, { claude: signedIn(ME, "org", null), "claude-a": signedIn("work@example.com") });
    Object.assign(h.usages, { claude: null, "claude-a": null });
    const limits = h.start();
    await done(limits);
    expect(limits.answer().agents.map((a) => a.state)).toEqual(["no-subscription", "account"]);
    expect(limits.answer().accounts).toMatchObject([{ email: "work@example.com", state: "unreadable", readAt: null, windows: [] }]);
  });

  it("of an agent that is gone goes with it", async () => {
    const h = harness(["claude", "claude-a"]);
    Object.assign(h.signIns, { claude: signedIn(ME), "claude-a": signedIn("work@example.com") });
    Object.assign(h.usages, { claude: used(1), "claude-a": used(2) });
    const limits = h.start();
    await done(limits);
    h.ids.pop();
    limits.refresh();
    await done(limits);
    expect(limits.answer().accounts.map((a) => a.name)).toEqual(["Claude"]);
  });
});

describe("a read that fails", () => {
  it("keeps the last reading and its time, and is logged once, naming nobody", async () => {
    const h = harness(["claude"]);
    h.signIns.claude = signedIn(ME);
    h.usages.claude = used(15);
    const limits = h.start();
    await done(limits);
    const { readAt } = limits.answer().accounts[0] ?? {};
    h.usages.claude = new ClaudeCliError("no answer in 60 s");
    for (let i = 0; i < 2; i++) {
      h.pass(60_000);
      limits.refresh();
      await done(limits);
      expect(limits.answer().accounts[0]).toMatchObject({ state: "unreadable", readAt, windows: [{ usedPercent: 15 }] });
    }
    expect(h.lines).toEqual(["limits: could not read the account of claude: no answer in 60 s"]);
    expect(h.lines.join()).not.toContain("@");
  });

  it("of the sign-in keeps the one last seen; an agent never asked is unknown", async () => {
    const h = harness(["claude", "claude-a"]);
    h.signIns.claude = signedIn(ME);
    h.usages.claude = used(15);
    const limits = h.start();
    await done(limits);
    expect(limits.answer().agents[1]).toEqual({ agent: "claude-a", state: "unknown", account: null });
    h.signIns.claude = new ClaudeCliError("no");
    limits.refresh();
    await done(limits);
    expect(limits.answer().agents[0]?.state).toBe("account");
    expect(limits.answer().problem).toBeNull();
  });

  it("because there is no claude says so", async () => {
    const h = harness(["claude"]);
    h.signIns.claude = new NoClaudeError("the claude command was not found");
    const limits = h.start();
    await done(limits);
    expect(limits.answer().problem).toBe("The claude command was not found in your shell.");
  });
});

describe("rounds", () => {
  it("run one at a time: a refresh joins the one under way, and nothing waits for it", async () => {
    const h = harness(["claude"]);
    h.signIns.claude = signedIn(ME);
    h.usages.claude = used(15);
    let open = (): void => undefined;
    h.gate.wait = new Promise((resolve) => (open = resolve));
    const limits = h.start();
    await vi.waitFor(() => expect(h.calls).toContain("usage claude"));
    expect(limits.answer().accounts).toMatchObject([{ state: "pending", readAt: null }]);
    expect(limits.refresh().reading).toBe(true);
    open();
    await done(limits);
    expect(h.calls).toEqual(["auth claude", "usage claude"]);
    expect(h.heard.at(-1)).toEqual({ epoch: limits.answer().epoch, revision: limits.answer().revision });
    expect(h.heard.map((c) => c.revision)).toEqual(h.heard.map((_, i) => (h.heard[0]?.revision ?? 0) + i));
  });

  it("come round by the clock, and stop with the service", async () => {
    const h = harness(["claude"], { roundMs: 300_000, tickMs: 5 });
    h.signIns.claude = { state: "signed-out" };
    const limits = h.start();
    await done(limits);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(h.calls).toHaveLength(1);
    h.pass(300_000);
    await vi.waitFor(() => expect(h.calls).toHaveLength(2));
    await done(limits);
    limits.stop();
    h.pass(300_000);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(h.calls).toHaveLength(2);
  });
});
