// What the sandbox's stand-in `codex` (`fixtures/home/bin/codex`) answers, agent by agent: who it is signed
// in as, what its account has used and which models it has, in the shapes `codex app-server` gives; or a refusal, a slow
// answer, a malformed one. And the limits a Codex session leaves in its transcript. Every name and
// address is made up. The stand-in keeps a log of its calls.

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Sandbox } from "./sandbox.ts";

const DAY = 24 * 60 * 60_000;
export const MONTH_MINUTES = 30 * 24 * 60;

/** One window of a Codex limit. */
export interface FakeCodexWindow {
  used: number;
  minutes: number;
  /** ISO 8601. */
  resets: string;
}

const secondsOf = (iso: string): number => Math.floor(Date.parse(iso) / 1000);

/** The 30-day window a small plan has, resetting `days` from now. */
export const month = (used: number, days = 16): FakeCodexWindow => ({ used, minutes: MONTH_MINUTES, resets: new Date(Date.now() + days * DAY).toISOString() });

/** One limit as `account/rateLimits/read` gives it. */
export function codexLimit(primary: FakeCodexWindow | null, secondary: FakeCodexWindow | null = null, id = "codex", name: string | null = null, plan = "go"): Record<string, unknown> {
  const window = (w: FakeCodexWindow | null) => w && { usedPercent: w.used, windowDurationMins: w.minutes, resetsAt: secondsOf(w.resets) };
  return { limitId: id, limitName: name, primary: window(primary), secondary: window(secondary), credits: { hasCredits: false, unlimited: false, balance: null }, individualLimit: null, spendControlReached: false, planType: plan, rateLimitReachedType: null };
}

/** The whole answer: the account's own limit, and others beside it. */
export function codexLimits(own: Record<string, unknown>, others: Record<string, unknown>[] = []): Record<string, unknown> {
  const byId = Object.fromEntries([own, ...others].map((limit) => [String(limit.limitId), limit]));
  return { rateLimits: own, rateLimitsByLimitId: byId, rateLimitResetCredits: null, accountId: "acct-example", rateLimitUpsell: null };
}

export const chatgptAccount = (email: string | null, planType = "go"): Record<string, unknown> => ({ account: { type: "chatgpt", email, planType }, requiresOpenaiAuth: true });

/** One model as `model/list` gives it. */
export const codexModel = (id: string, displayName: string, efforts = ["low", "medium", "high"], rest: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  model: id,
  displayName,
  hidden: false,
  isDefault: false,
  supportedReasoningEfforts: efforts.map((reasoningEffort) => ({ reasoningEffort, description: "" })),
  defaultReasoningEffort: efforts[0] ?? "medium",
  ...rest,
});

/** One page of `model/list`; `nextCursor` names the page after it, which `answers(agent, "models.<cursor>", …)` sets. */
export const codexModels = (data: Record<string, unknown>[], nextCursor: string | null = null): Record<string, unknown> => ({ data, nextCursor });

export type CodexCall = "account" | "limits" | "models" | `models.${string}`;

export interface FakeCodex {
  /** Signed in, with this answer to the limits question, and one model unless another list is set. */
  signedIn(agent: string, email: string, limits: Record<string, unknown>, plan?: string): Promise<void>;
  signedOut(agent: string): Promise<void>;
  /** What the server answers to the question. */
  answers(agent: string, call: CodexCall, result: unknown): Promise<void>;
  /** The server refuses the question; its words are `message`. */
  refuses(agent: string, call: CodexCall, message: string): Promise<void>;
  /** Exactly what the server prints; `@ID@` stands for the question's id. `null`: it ends without an answer. */
  prints(agent: string, call: CodexCall, text: string | null): Promise<void>;
  /** The answer takes this many seconds; 0 clears it. */
  slow(agent: string, call: CodexCall, seconds: number): Promise<void>;
  /** Every call so far, as logged: `start <agent> <pid> [<leaked variables>] <folder> <arguments>`, `ask <agent> <pid> <method>`, `end <agent> <pid>`. */
  calls(): Promise<string[]>;
}

export async function fakeCodex(sandbox: Pick<Sandbox, "root">): Promise<FakeCodex> {
  const folder = join(sandbox.root, "codex");
  await mkdir(folder, { recursive: true });
  const prints = async (agent: string, call: CodexCall, text: string | null): Promise<void> => {
    const file = join(folder, `${agent}.${call}`);
    if (text === null) {
      await rm(file, { force: true });
      return;
    }
    // Renamed into place: a call under way never reads half an answer.
    await writeFile(`${file}.tmp`, text);
    await rename(`${file}.tmp`, file);
  };
  const line = (rest: Record<string, unknown>): string => `${JSON.stringify({ id: "@ID@", ...rest }).replace('"@ID@"', "@ID@")}\n`;
  const answers = (agent: string, call: CodexCall, result: unknown): Promise<void> => prints(agent, call, line({ result }));
  return {
    prints,
    answers,
    refuses: (agent, call, message) => prints(agent, call, line({ error: { code: -32600, message } })),
    async signedIn(agent, email, limits, plan = "go") {
      await answers(agent, "account", chatgptAccount(email, plan));
      await answers(agent, "limits", limits);
      if (!(await readFile(join(folder, `${agent}.models`)).then(() => true, () => false))) await answers(agent, "models", codexModels([codexModel("gpt-example", "GPT Example")]));
    },
    async signedOut(agent) {
      await answers(agent, "account", { account: null, requiresOpenaiAuth: true });
      await prints(agent, "limits", line({ error: { code: -32600, message: "codex account authentication required to read rate limits" } }));
    },
    async slow(agent, call, seconds) {
      const file = join(folder, `${agent}.${call}.delay`);
      if (seconds === 0) await rm(file, { force: true });
      else await writeFile(file, String(seconds));
    },
    async calls() {
      const text = await readFile(join(folder, "calls.log"), "utf8").catch(() => "");
      return text.split("\n").filter((entry) => entry !== "");
    },
  };
}

/** The transcript record of a turn that ended at `at` with this much used. */
export function rateLimitsRecord(at: string, primary: FakeCodexWindow | null, options: { plan?: string; limitId?: string } = {}): string {
  const window = (w: FakeCodexWindow | null) => w && { used_percent: w.used, window_minutes: w.minutes, resets_at: secondsOf(w.resets) };
  const limits = { limit_id: options.limitId ?? "codex", limit_name: null, primary: window(primary), secondary: null, credits: null, plan_type: options.plan ?? "go", rate_limit_reached_type: null };
  return `${JSON.stringify({ timestamp: at, type: "event_msg", payload: { type: "token_count", info: null, rate_limits: limits } })}\n`;
}

/** A session of the built-in Codex agent whose transcript holds `records`. */
export async function codexSession(sandbox: Pick<Sandbox, "home">, at: string, records: string): Promise<void> {
  const id = "019a7c3e-5b2d-7f10-8c4e-00000000c0de";
  const folder = join(sandbox.home, ".codex", "sessions", at.slice(0, 4), at.slice(5, 7), at.slice(8, 10));
  await mkdir(folder, { recursive: true });
  const meta = { timestamp: at, type: "session_meta", payload: { id, timestamp: at, cwd: "/work/quizlab", originator: "codex-tui", cli_version: "0.153.2", source: "cli" } };
  await writeFile(join(folder, `rollout-${at.slice(0, 19).replace(/:/g, "-")}-${id}.jsonl`), `${JSON.stringify(meta)}\n${records}`);
}
