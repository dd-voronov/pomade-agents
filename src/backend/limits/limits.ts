// The accounts' limits, kept current (ARCHITECTURE §3.9): who each Claude agent is signed in as, one
// entry per account, and what each account has used. A round asks every agent who it is, then reads
// each account once through its first agent. Rounds run at start, every `ROUND_MS` and when asked
// (`refresh`), one at a time; nothing waits for one — an answer is what was read last.
//
// A read that fails keeps the account's last reading, with its time; an agent that cannot be asked
// keeps the sign-in it was last seen with. Everything is in memory only: an e-mail is on no disk
// and in no log.

import { createHash, randomUUID } from "node:crypto";

import type { LimitAccount, LimitAgent, LimitsAnswer, LimitsChanged } from "../../shared/limits.ts";
import { resolveConfigDir, type Roster } from "../roster/roster.ts";
import { NoClaudeError, type ClaudeCli, type ClaudeIdentity, type ClaudeSignIn } from "./claude-cli.ts";

/** How often the limits are read. */
export const ROUND_MS = 5 * 60_000;
/** How often a due round is looked for: a Mac that slept past one reads soon after it wakes. */
const TICK_MS = 15_000;
/** How many programs run at once. */
const AT_ONCE = 3;

export interface LimitsOptions {
  roster: Pick<Roster, "answer" | "agent">;
  home: string | null;
  workspace: string | null;
  claude: ClaudeCli;
  now: () => Date;
  log: (line: string) => void;
  roundMs?: number;
  tickMs?: number;
}

export interface Limits {
  /** What `limits.list` answers. */
  answer(): LimitsAnswer;
  /** Have the limits read now, unless a round is under way; the answer as it is, `reading` on. */
  refresh(): LimitsAnswer;
  onChange(listener: (changed: LimitsChanged) => void): () => void;
  stop(): void;
}

interface Agent {
  id: string;
  /** `null`: the built-in agent. */
  configDir: string | null;
}

type Reading = Pick<LimitAccount, "state" | "readAt" | "windows" | "extraUsage">;

const NOT_READ: Reading = { state: "pending", readAt: null, windows: [], extraUsage: null };

/** Names an account across restarts without telling whose it is. */
export function accountId(identity: ClaudeIdentity): string {
  const key = JSON.stringify([identity.email?.toLowerCase() ?? null, identity.orgId]);
  return `claude-${createHash("sha256").update(key).digest("hex").slice(0, 16)}`;
}

/** Run `work` over `items`, `AT_ONCE` at a time. */
async function each<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
    }),
  );
}

export function startLimits(options: LimitsOptions): Limits {
  const { roster, home, workspace, claude, now, log } = options;
  const epoch = randomUUID();
  const listeners = new Set<(changed: LimitsChanged) => void>();
  let revision = 0;
  let reading = false;
  let checkedAt: string | null = null;
  let problem: string | null = null;
  let stopped = false;
  let startedAt = -Infinity;
  /** The Claude agents of the last round, in the roster's order. */
  let agents: Agent[] = [];
  /** What each agent was last seen as; absent: never could be asked. */
  const signIns = new Map<string, ClaudeSignIn>();
  /** The accounts Claude reports no limits for, though it names them. */
  const without = new Set<string>();
  const readings = new Map<string, Reading>();
  let last = "";

  const accountOf = (agent: string): string | null => {
    const signIn = signIns.get(agent);
    return signIn?.state === "signed-in" ? accountId(signIn.identity) : null;
  };

  const build = (): Pick<LimitsAnswer, "accounts" | "agents"> => {
    const accounts = new Map<string, LimitAccount>();
    const standing: LimitAgent[] = [];
    for (const { id } of agents) {
      const signIn = signIns.get(id);
      const account = accountOf(id);
      if (signIn?.state !== "signed-in" || account === null) {
        standing.push({ agent: id, state: signIn === undefined ? "unknown" : signIn.state === "signed-out" ? "signed-out" : "no-subscription", account: null });
        continue;
      }
      if (without.has(account)) {
        standing.push({ agent: id, state: "no-subscription", account: null });
        continue;
      }
      standing.push({ agent: id, state: "account", account });
      const held = accounts.get(account);
      if (held !== undefined) {
        held.agents.push(id);
        continue;
      }
      const { email, plan } = signIn.identity;
      accounts.set(account, { id: account, provider: "claude", name: "Claude", email, plan, agents: [id], ...(readings.get(account) ?? NOT_READ) });
    }
    const list = [...accounts.values()];
    if (list.length > 1) for (const account of list) account.name = account.email ?? account.name;
    return { accounts: list, agents: standing };
  };

  let current: Pick<LimitsAnswer, "accounts" | "agents"> = { accounts: [], agents: [] };

  const publish = (): void => {
    if (stopped) return;
    current = build();
    const text = JSON.stringify([reading, checkedAt, problem, current]);
    if (text === last) return;
    last = text;
    revision++;
    for (const listener of listeners) listener({ epoch, revision });
  };

  const answer = (): LimitsAnswer => ({ epoch, revision, reading, checkedAt, problem, ...current });

  /** What was last logged for each agent and account, so a lasting problem is one line. */
  const logged = new Map<string, string>();
  const note = (key: string, line: string | null): void => {
    if (stopped || (logged.get(key) ?? null) === line) return;
    if (line === null) logged.delete(key);
    else {
      logged.set(key, line);
      log(`limits: ${line}`);
    }
  };
  const reason = (err: unknown): string => (err instanceof Error ? err.message : String(err));

  const claudeAgents = (): Agent[] =>
    roster.answer().agents.flatMap(({ id }): Agent[] => {
      const facts = roster.agent(id);
      if (facts === undefined || facts.orphan || facts.profile.provider !== "claude") return [];
      if (facts.profile.kind === "builtin") return [{ id, configDir: null }];
      const configDir = resolveConfigDir(facts.profile.configDir, home, workspace);
      return configDir === null ? [] : [{ id, configDir }];
    });

  const readAccount = async (account: string, agent: Agent): Promise<void> => {
    try {
      const usage = await claude.usage(agent.configDir);
      const signIn = signIns.get(agent.id);
      if (usage !== null) {
        without.delete(account);
        readings.set(account, { state: "ok", readAt: now().toISOString(), ...usage });
      } else if (signIn?.state === "signed-in" && signIn.identity.plan === null) {
        without.add(account);
        readings.delete(account);
      } else throw new Error("claude reported no limits");
      note(account, null);
    } catch (err) {
      without.delete(account);
      readings.set(account, { ...(readings.get(account) ?? NOT_READ), state: "unreadable" });
      note(account, `could not read the account of ${agent.id}: ${reason(err)}`);
    }
    publish();
  };

  const round = async (): Promise<void> => {
    const asked = claudeAgents();
    let missing: string | null = null;
    const seen = new Map<string, ClaudeSignIn>();
    await each(asked, async (agent) => {
      try {
        seen.set(agent.id, await claude.signIn(agent.configDir));
        note(agent.id, null);
      } catch (err) {
        if (err instanceof NoClaudeError) missing = "The claude command was not found in your shell.";
        note(agent.id, `could not ask ${agent.id} who it is signed in as: ${reason(err)}`);
      }
    });
    if (stopped) return;
    agents = asked;
    problem = missing;
    for (const id of signIns.keys()) if (!asked.some((agent) => agent.id === id)) signIns.delete(id);
    for (const [id, signIn] of seen) signIns.set(id, signIn);
    const first = new Map<string, Agent>();
    for (const agent of asked) {
      const account = accountOf(agent.id);
      if (account !== null && !first.has(account)) first.set(account, agent);
    }
    for (const account of [...readings.keys(), ...without]) {
      if (first.has(account)) continue;
      readings.delete(account);
      without.delete(account);
    }
    publish();
    await each([...first], ([account, agent]) => readAccount(account, agent));
  };

  const start = (): void => {
    if (reading || stopped) return;
    reading = true;
    startedAt = now().getTime();
    publish();
    void round()
      .catch((err: unknown) => note("round", `a round of reads failed: ${reason(err)}`))
      .finally(() => {
        reading = false;
        checkedAt = now().toISOString();
        publish();
      });
  };

  const tick = setInterval(() => {
    const since = now().getTime() - startedAt;
    // A clock set back makes `since` negative: due as well.
    if (since < 0 || since >= (options.roundMs ?? ROUND_MS)) start();
  }, options.tickMs ?? TICK_MS);
  start();

  return {
    answer,
    refresh() {
      start();
      return answer();
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      stopped = true;
      clearInterval(tick);
    },
  };
}
