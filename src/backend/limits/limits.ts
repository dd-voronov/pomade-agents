// The accounts' limits, kept current (ARCHITECTURE §3.9): who each agent is signed in as, one
// entry per account, and what each account has used. A round asks every agent who it is, then reads
// each account once through its first agent. Rounds run at start, every `ROUND_MS` and when asked
// (`refresh`), one at a time; nothing waits for one — an answer is what was read last. In a round
// Claude's agents and Codex's are asked side by side, each kept on its own (`Side`), so neither
// provider waits for the other or loses its numbers with it.
//
// A read that fails keeps the account's last reading, with its time; an agent that cannot be asked
// keeps the sign-in it was last seen with. Codex records its limits in its sessions' transcripts too:
// when it cannot be read, the last record stands in, with the record's own time. Everything is in
// memory only: an e-mail is on no disk and in no log.

import { createHash, randomUUID } from "node:crypto";

import type { LimitAccount, LimitAgent, LimitsAnswer, LimitsChanged } from "../../shared/limits.ts";
import type { AgentProvider } from "../../shared/roster.ts";
import { resolveConfigDir, type Roster } from "../roster/roster.ts";
import type { ClaudeCli, ClaudeIdentity, ClaudeSignIn } from "./claude-cli.ts";
import { namelessOrg, type CodexCli } from "./codex-cli.ts";
import type { CodexReading } from "./codex-usage.ts";
import { NoCliError } from "./user-cli.ts";

/** How often the limits are read. */
export const ROUND_MS = 5 * 60_000;
/** How often a due round is looked for: a Mac that slept past one reads soon after it wakes. */
const TICK_MS = 15_000;
/** How many programs run at once, of each provider. */
const AT_ONCE = 3;

export interface LimitsOptions {
  roster: Pick<Roster, "answer" | "agent">;
  home: string | null;
  workspace: string | null;
  claude: ClaudeCli;
  codex: Pick<CodexCli, "signIn" | "usage">;
  /** What the sessions of the Codex agent of `configDir` last recorded of its account's limits; `null`: nothing. */
  codexRecorded: (configDir: string | null) => Promise<CodexReading | null>;
  /** The names the user gave accounts: each stands in place of the automatic one. */
  names?: { givenName(account: string): string | null; onChange(listener: () => void): () => void };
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

/** One provider's agents and accounts. */
interface Side {
  provider: AgentProvider;
  /** What an account is called while it is the provider's only one. */
  name: string;
  cli: Pick<ClaudeCli, "signIn" | "usage">;
  /** A reading the provider left on this Mac, for when it cannot be asked. */
  recorded: (configDir: string | null) => Promise<CodexReading | null>;
  /** The agents of the last round, in the roster's order. */
  agents: Agent[];
  /** What each agent was last seen as; absent: never could be asked. */
  signIns: Map<string, ClaudeSignIn>;
  /** The accounts the provider reports no limits for, though it names them. */
  without: Set<string>;
  readings: Map<string, Reading>;
}

/** Names an account across restarts without telling whose it is. */
export function accountId(identity: ClaudeIdentity, provider: AgentProvider = "claude"): string {
  const key = JSON.stringify([identity.email?.toLowerCase() ?? null, identity.orgId]);
  return `${provider}-${createHash("sha256").update(key).digest("hex").slice(0, 16)}`;
}

/** The config folder of the agent `id`: `null` is the built-in agent, which has none set; `undefined` one that
 *  is not in the roster, is an orphan, or whose folder cannot be told. */
export function configDirOf(roster: Pick<Roster, "agent">, id: string, home: string | null, workspace: string | null): string | null | undefined {
  const facts = roster.agent(id);
  if (facts === undefined || facts.orphan) return undefined;
  return facts.profile.kind === "builtin" ? null : (resolveConfigDir(facts.profile.configDir, home, workspace) ?? undefined);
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
  const { roster, home, workspace, claude, codex, codexRecorded, now, log } = options;
  const epoch = randomUUID();
  const listeners = new Set<(changed: LimitsChanged) => void>();
  let revision = 0;
  let reading = false;
  let checkedAt: string | null = null;
  let problem: string | null = null;
  let stopped = false;
  let startedAt = -Infinity;
  const newSide = (rest: Pick<Side, "provider" | "name" | "cli" | "recorded">): Side => ({ ...rest, agents: [], signIns: new Map(), without: new Set(), readings: new Map() });
  /** In the order their accounts and agents are answered. */
  const sides = [
    newSide({ provider: "claude", name: "Claude", cli: claude, recorded: () => Promise.resolve(null) }),
    newSide({ provider: "codex", name: "Codex", cli: codex, recorded: codexRecorded }),
  ];
  let last = "";

  const accountOf = ({ provider, signIns }: Side, agent: string): string | null => {
    const signIn = signIns.get(agent);
    return signIn?.state === "signed-in" ? accountId(signIn.identity, provider) : null;
  };

  const buildSide = (side: Side): Pick<LimitsAnswer, "accounts" | "agents"> => {
    const { provider, name, agents, signIns, without, readings } = side;
    const accounts = new Map<string, LimitAccount>();
    const standing: LimitAgent[] = [];
    for (const { id } of agents) {
      const signIn = signIns.get(id);
      const account = accountOf(side, id);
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
      accounts.set(account, { id: account, provider, name, email, plan, agents: [id], ...(readings.get(account) ?? NOT_READ) });
    }
    const list = [...accounts.values()];
    if (list.length > 1) for (const account of list) account.name = account.email ?? account.name;
    for (const account of list) account.name = options.names?.givenName(account.id) ?? account.name;
    return { accounts: list, agents: standing };
  };

  const build = (): Pick<LimitsAnswer, "accounts" | "agents"> => {
    const built = sides.map(buildSide);
    return { accounts: built.flatMap((b) => b.accounts), agents: built.flatMap((b) => b.agents) };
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

  const agentsOf = (provider: AgentProvider): Agent[] =>
    roster.answer().agents.flatMap(({ id }): Agent[] => {
      const configDir = configDirOf(roster, id, home, workspace);
      return configDir === undefined || roster.agent(id)?.profile.provider !== provider ? [] : [{ id, configDir }];
    });

  /** The account's reading once it could not be read: the one held, or a newer one its provider left on this Mac. */
  const fallback = async ({ readings, recorded }: Side, account: string, configDir: string | null, plan: string | null): Promise<Reading> => {
    const held = readings.get(account) ?? NOT_READ;
    const left = await recorded(configDir);
    // A record names no account; one of another plan is another account's.
    if (left === null || (left.plan !== null && plan !== null && left.plan !== plan)) return { ...held, state: "unreadable" };
    if (held.readAt !== null && Date.parse(held.readAt) >= Date.parse(left.readAt)) return { ...held, state: "unreadable" };
    return { state: "unreadable", readAt: left.readAt, windows: left.windows, extraUsage: null };
  };

  const readAccount = async (side: Side, account: string, agent: Agent): Promise<void> => {
    const { provider, cli, signIns, without, readings } = side;
    const signIn = signIns.get(agent.id);
    const plan = signIn?.state === "signed-in" ? signIn.identity.plan : null;
    try {
      const usage = await cli.usage(agent.configDir);
      if (usage !== null) {
        without.delete(account);
        readings.set(account, { state: "ok", readAt: now().toISOString(), ...usage });
      } else if (plan === null) {
        without.add(account);
        readings.delete(account);
      } else throw new Error(`${provider} reported no limits`);
      note(account, null);
    } catch (err) {
      without.delete(account);
      readings.set(account, await fallback(side, account, agent.configDir, plan));
      note(account, `could not read the account of ${agent.id}: ${reason(err)}`);
    }
    publish();
  };

  const pass = async (side: Side): Promise<void> => {
    const { provider, cli, signIns, without, readings } = side;
    const listed = agentsOf(provider);
    let missing: string | null = null;
    const absent = new Set<string>();
    const seen = new Map<string, ClaudeSignIn>();
    await each(listed, async (agent) => {
      try {
        seen.set(agent.id, await cli.signIn(agent.configDir));
        note(agent.id, null);
      } catch (err) {
        if (err instanceof NoCliError && provider === "claude") missing = "The claude command was not found in your shell.";
        if (err instanceof NoCliError && provider === "codex") absent.add(agent.id);
        note(agent.id, `could not ask ${agent.id} who it is signed in as: ${reason(err)}`);
      }
    });
    // The roster has a built-in Codex agent on every Mac: without the command there is no Codex to speak of.
    const asked = listed.filter(({ id }) => !absent.has(id));
    for (const { id, configDir } of asked) {
      if (seen.has(id) || signIns.has(id)) continue;
      const left = await side.recorded(configDir);
      if (left !== null) seen.set(id, { state: "signed-in", identity: { email: null, orgId: namelessOrg(configDir), plan: left.plan } });
    }
    if (stopped) return;
    side.agents = asked;
    if (provider === "claude") problem = missing;
    for (const id of signIns.keys()) if (!asked.some((agent) => agent.id === id)) signIns.delete(id);
    for (const [id, signIn] of seen) signIns.set(id, signIn);
    const first = new Map<string, Agent>();
    for (const agent of asked) {
      const account = accountOf(side, agent.id);
      if (account !== null && !first.has(account)) first.set(account, agent);
    }
    for (const account of [...readings.keys(), ...without]) {
      if (first.has(account)) continue;
      readings.delete(account);
      without.delete(account);
    }
    publish();
    await each([...first], ([account, agent]) => readAccount(side, account, agent));
  };

  const start = (): void => {
    if (reading || stopped) return;
    reading = true;
    startedAt = now().getTime();
    publish();
    const passes = sides.map((side) => pass(side).catch((err: unknown) => note(`round ${side.provider}`, `a round of ${side.provider} reads failed: ${reason(err)}`)));
    void Promise.all(passes).then(() => {
      reading = false;
      checkedAt = now().toISOString();
      publish();
    });
  };

  const unsubscribeNames = options.names?.onChange(publish);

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
      unsubscribeNames?.();
      clearInterval(tick);
    },
  };
}
