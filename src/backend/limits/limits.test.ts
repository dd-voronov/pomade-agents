import { afterEach, describe, expect, it, vi } from "vitest";

import type { LimitsChanged } from "../../shared/limits.ts";
import type { Roster } from "../roster/roster.ts";
import { ClaudeCliError, NoClaudeError, type ClaudeCli, type ClaudeSignIn } from "./claude-cli.ts";
import type { ClaudeUsage } from "./claude-usage.ts";
import { CodexCliError, NoCodexError } from "./codex-cli.ts";
import type { CodexReading } from "./codex-usage.ts";
import { startLimits, type Limits } from "./limits.ts";

const ME = "me@example.com";
const signedIn = (email: string | null, orgId: string | null = "org", plan: string | null = "max"): ClaudeSignIn => ({ state: "signed-in", identity: { email, orgId, plan } });
const used = (usedPercent: number): ClaudeUsage => ({ windows: [{ id: "session", seconds: 18_000, scope: null, usedPercent, resetsAt: null }], extraUsage: null });

type Answer<T> = T | Error;

/** Agents by id: `claude` is the built-in one, the rest keep the folder `/w/<id>`. */
function harness(ids: string[], options: Pick<Parameters<typeof startLimits>[0], "roundMs" | "tickMs" | "names"> = {}) {
  const signIns: Record<string, Answer<ClaudeSignIn>> = {};
  const usages: Record<string, Answer<ClaudeUsage | null>> = {};
  const calls: string[] = [];
  const lines: string[] = [];
  const heard: LimitsChanged[] = [];
  let clock = Date.parse("2026-11-23T12:00:00Z");
  /** Set to hold every usage call until it is called. */
  const gate = { wait: null as Promise<void> | null };
  /** Set to hold every call to Codex until it is called. */
  const codexGate = { wait: null as Promise<void> | null };
  const recorded: Record<string, CodexReading> = {};
  const agentOf = (dir: string | null, builtin = "claude"): string => (dir === null ? builtin : dir.slice(3));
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
  const codex: ClaudeCli = {
    async signIn(dir) {
      calls.push(`auth ${agentOf(dir, "codex")}`);
      await codexGate.wait;
      return give(signIns[agentOf(dir, "codex")]);
    },
    usage(dir) {
      calls.push(`usage ${agentOf(dir, "codex")}`);
      return give(usages[agentOf(dir, "codex")]);
    },
  };
  const codexRecorded = (dir: string | null) => Promise.resolve(recorded[agentOf(dir, "codex")] ?? null);
  const profile = (id: string) => (id === "claude" || id === "codex" ? { provider: id, kind: "builtin" } : { provider: id.startsWith("codex") ? "codex" : "claude", kind: "folder", configDir: `/w/${id}` });
  const roster = {
    answer: () => ({ agents: ids.map((id) => ({ id })) }),
    agent: (id: string) => (ids.includes(id) ? { orphan: id === "orphan", profile: profile(id) } : undefined),
  } as unknown as Pick<Roster, "answer" | "agent">;
  const start = (): Limits => {
    const limits = startLimits({ roster, home: "/h", workspace: "/w", claude, codex, codexRecorded, now: () => new Date(clock), log: (line) => lines.push(line), ...options });
    limits.onChange((changed) => heard.push(changed));
    running.push(limits);
    return limits;
  };
  return { ids, signIns, usages, recorded, calls, lines, heard, gate, codexGate, start, pass: (ms: number) => (clock += ms) };
}

const running: Limits[] = [];
const done = (limits: Limits) => vi.waitFor(() => expect(limits.answer()).toMatchObject({ reading: false, checkedAt: expect.any(String) as string }));

afterEach(() => {
  for (const limits of running.splice(0)) limits.stop();
});

describe("the accounts", () => {
  it("are one entry and one read each, whoever is signed in; orphan agents are not asked", async () => {
    const h = harness(["claude", "claude-a", "claude-b", "orphan"]);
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

  it("go by the name the user gave, at once when it changes, and by their own again without one", async () => {
    const given = new Map<string, string>();
    const listeners = new Set<() => void>();
    const h = harness(["claude", "claude-a"], { names: { givenName: (id) => given.get(id) ?? null, onChange: (listener) => (listeners.add(listener), () => listeners.delete(listener)) } });
    Object.assign(h.signIns, { claude: signedIn(ME), "claude-a": signedIn("work@example.com") });
    Object.assign(h.usages, { claude: used(1), "claude-a": used(2) });
    const limits = h.start();
    await done(limits);
    const names = (): string[] => limits.answer().accounts.map((a) => a.name);
    const rename = (name: string | null): void => {
      const id = limits.answer().accounts[1]?.id ?? "";
      if (name === null) given.delete(id);
      else given.set(id, name);
      for (const listener of listeners) listener();
    };
    const before = limits.answer().revision;
    rename("Work");
    expect(names()).toEqual([ME, "Work"]);
    expect(h.heard.at(-1)?.revision).toBe(before + 1);
    rename(null);
    expect(names()).toEqual([ME, "work@example.com"]);
    limits.stop();
    expect(listeners.size).toBe(0);
  });

  it("go by the given name at Codex too, also when the login names nobody", async () => {
    const h = harness(["claude", "codex"], { names: { givenName: (id) => (id.startsWith("codex-") ? "Side work" : null), onChange: () => () => undefined } });
    Object.assign(h.signIns, { claude: signedIn(ME), codex: { state: "signed-in", identity: { email: null, orgId: "agent:", plan: "go" } } });
    Object.assign(h.usages, { claude: used(1), codex: used(2) });
    const limits = h.start();
    await done(limits);
    expect(limits.answer().accounts.map((a) => [a.provider, a.name, a.email])).toEqual([["claude", "Claude", ME], ["codex", "Side work", null]]);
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

describe("Codex beside Claude", () => {
  const YOU = "you@example.com";
  const month = (usedPercent: number): ClaudeUsage => ({ windows: [{ id: "primary", seconds: 30 * 86_400, scope: null, usedPercent, resetsAt: null }], extraUsage: null });
  const codexIn = (email: string | null, plan: string | null = "go", orgId: string | null = null): ClaudeSignIn => signedIn(email, orgId, plan);
  const record = (readAt: string, usedPercent: number, plan: string | null = "go"): CodexReading => ({ readAt, plan, windows: month(usedPercent).windows });
  /** Both signed in and read. */
  const both = () => {
    const h = harness(["claude", "codex", "claude-a"]);
    Object.assign(h.signIns, { claude: signedIn(ME), "claude-a": { state: "signed-out" }, codex: codexIn(ME) });
    Object.assign(h.usages, { claude: used(15), codex: month(7) });
    return h;
  };

  it("is an account of its own under its own name, after Claude's, even with the same e-mail", async () => {
    const h = both();
    const limits = h.start();
    await done(limits);
    const { accounts, agents } = limits.answer();
    expect(accounts.map((a) => [a.provider, a.name, a.plan, a.agents, a.windows[0]?.usedPercent])).toEqual([
      ["claude", "Claude", "max", ["claude"], 15],
      ["codex", "Codex", "go", ["codex"], 7],
    ]);
    expect(agents.map((a) => a.agent)).toEqual(["claude", "claude-a", "codex"]);
    expect(accounts[1]?.id).toMatch(/^codex-[0-9a-f]{16}$/);
  });

  it("goes by its e-mail only once there are two of its own", async () => {
    const h = harness(["claude", "claude-a", "codex", "codex-b"]);
    Object.assign(h.signIns, { claude: signedIn(ME), "claude-a": signedIn(YOU), codex: codexIn(ME), "codex-b": codexIn(ME) });
    Object.assign(h.usages, { claude: used(1), "claude-a": used(2), codex: month(3) });
    const limits = h.start();
    await done(limits);
    expect(limits.answer().accounts.map((a) => a.name)).toEqual([ME, YOU, "Codex"]);
    h.signIns["codex-b"] = codexIn(YOU);
    h.signIns["claude-a"] = signedIn(ME);
    h.usages["codex-b"] = month(4);
    limits.refresh();
    await done(limits);
    expect(limits.answer().accounts.map((a) => a.name)).toEqual(["Claude", ME, YOU]);
  });

  it("holds Claude up in nothing while it does not answer, nor Claude it", async () => {
    const h = both();
    let open = (): void => undefined;
    h.codexGate.wait = new Promise((resolve) => (open = resolve));
    const limits = h.start();
    await vi.waitFor(() => expect(limits.answer().accounts).toMatchObject([{ provider: "claude", state: "ok" }]));
    expect(limits.answer().reading).toBe(true);
    open();
    await done(limits);
    expect(limits.answer().accounts).toHaveLength(2);

    h.gate.wait = new Promise((resolve) => (open = resolve));
    h.usages.codex = month(9);
    limits.refresh();
    await vi.waitFor(() => expect(limits.answer().accounts[1]?.windows[0]?.usedPercent).toBe(9));
    expect(limits.answer().reading).toBe(true);
    open();
    await done(limits);
  });

  it("keeps its numbers when Claude fails, and Claude's when it does", async () => {
    const h = both();
    const limits = h.start();
    await done(limits);
    h.usages.codex = new CodexCliError("no answer in 15 s");
    limits.refresh();
    await done(limits);
    expect(limits.answer().accounts).toMatchObject([{ state: "ok" }, { state: "unreadable", windows: [{ usedPercent: 7 }] }]);
    h.signIns.claude = new NoClaudeError("the claude command was not found");
    h.usages.codex = month(8);
    limits.refresh();
    await done(limits);
    expect(limits.answer().accounts[1]).toMatchObject({ provider: "codex", state: "ok", windows: [{ usedPercent: 8 }] });
  });

  it("is not there at all without its command: no agent, no account, no problem", async () => {
    const h = both();
    h.recorded.codex = record("2026-11-23T11:55:00.000Z", 7);
    h.signIns.codex = new NoCodexError("the codex command was not found");
    const limits = h.start();
    await done(limits);
    expect(limits.answer()).toMatchObject({ problem: null, accounts: [{ provider: "claude" }], agents: [{ agent: "claude" }, { agent: "claude-a" }] });
  });

  it("falls back on what its sessions recorded when that is newer, with the record's own time", async () => {
    const h = both();
    const limits = h.start();
    await done(limits);
    const { readAt } = limits.answer().accounts[1] ?? {};
    h.usages.codex = new CodexCliError("no");
    const again = async () => {
      limits.refresh();
      await done(limits);
      return limits.answer().accounts[1];
    };
    h.recorded.codex = record("2026-11-23T11:00:00.000Z", 5);
    expect(await again()).toMatchObject({ state: "unreadable", readAt, windows: [{ usedPercent: 7 }] });
    h.recorded.codex = record("2026-11-23T12:10:00.000Z", 11, "plus");
    expect(await again()).toMatchObject({ state: "unreadable", readAt, windows: [{ usedPercent: 7 }] });
    h.recorded.codex = record("2026-11-23T12:10:00.000Z", 11);
    expect(await again()).toMatchObject({ state: "unreadable", email: ME, readAt: "2026-11-23T12:10:00.000Z", windows: [{ usedPercent: 11 }] });
  });

  it("shows that record even when it was never told who is signed in; signed out, it shows none", async () => {
    const h = both();
    h.signIns.codex = new CodexCliError("no");
    h.usages.codex = new CodexCliError("no");
    h.recorded.codex = record("2026-11-23T11:00:00.000Z", 5);
    const limits = h.start();
    await done(limits);
    expect(limits.answer().accounts[1]).toMatchObject({ name: "Codex", email: null, plan: "go", state: "unreadable", readAt: "2026-11-23T11:00:00.000Z", windows: [{ usedPercent: 5 }] });
    h.signIns.codex = { state: "signed-out" };
    limits.refresh();
    await done(limits);
    expect(limits.answer().accounts.map((a) => a.provider)).toEqual(["claude"]);
    expect(limits.answer().agents[2]).toEqual({ agent: "codex", state: "signed-out", account: null });
  });
});
