// Asks the user's own Claude Code who an agent is signed in as and what its account has used
// (ARCHITECTURE §3.9): `claude auth status` and `claude -p "/usage"`, which takes no model turn and keeps
// no session. The app reads no login itself.
//
// The program is the one the user's shell finds: an agent's command is an alias of that shell, so it
// cannot be run directly. Each call gets an environment made from a short list — nothing of the
// backend's own, whose `CLAUDE*` variables would answer for another agent — and runs in a neutral
// folder, so no project's settings, hooks or MCP servers take part.
//
// What the program prints can name the account: no text of it leaves this file but through the
// answers, and an error says only what went wrong.

import { mkdir } from "node:fs/promises";

import type { Env } from "../core/locations.ts";
import { ProgramError, runProgram, type ProgramResult } from "../core/run-program.ts";
import { findProgram, type FoundProgram } from "../roster/shell.ts";
import { parseClaudeUsage, type ClaudeUsage } from "./claude-usage.ts";

/** How long `claude auth status` may take. */
const AUTH_TIMEOUT_MS = 30_000;
/** How long the usage command may take; 15 seconds is common. */
const USAGE_TIMEOUT_MS = 60_000;

export const USAGE_ARGS = ["-p", "/usage", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--strict-mcp-config", "--settings", '{"disableAllHooks":true}'] as const;
export const AUTH_ARGS = ["auth", "status"] as const;

/** Who an agent is signed in as; at least one of `email` and `orgId` is set. */
export interface ClaudeIdentity {
  email: string | null;
  orgId: string | null;
  /** Claude's word for the subscription; `null` when it gives none. */
  plan: string | null;
}

export type ClaudeSignIn = { state: "signed-out" } | { state: "no-subscription" } | { state: "signed-in"; identity: ClaudeIdentity };

/** Why an agent or an account could not be asked, in words that name nobody. */
export class ClaudeCliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClaudeCliError";
  }
}

/** The user's shell finds no `claude`. */
export class NoClaudeError extends ClaudeCliError {}

export interface ClaudeCli {
  /** Who the agent of `configDir` is signed in as; `null` is the built-in agent, which has none set.
   *  Rejects with `ClaudeCliError`. */
  signIn(configDir: string | null): Promise<ClaudeSignIn>;
  /** What the account of `configDir`'s agent has used; `null` when Claude reports no limits for it.
   *  Rejects with `ClaudeCliError`. */
  usage(configDir: string | null): Promise<ClaudeUsage | null>;
}

/** The variables a call takes over from the backend's environment. */
const PASSED = /^(HOME|USER|LOGNAME|SHELL|LANG|LC_\w+|TMPDIR|TZ|(HTTPS?|ALL|NO)_PROXY|(https?|all|no)_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_(FILE|DIR))$/;

/** What any provider's program gets: the variables it needs from `env`, and the shell's `PATH`. */
export function programEnv(env: Env, path: string): Record<string, string> {
  const passed = Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined && PASSED.test(e[0]));
  return { ...Object.fromEntries(passed), PATH: path };
}

/** The environment of a call for the agent of `configDir`. */
export function callEnv(env: Env, path: string, configDir: string | null): Record<string, string> {
  return {
    ...programEnv(env, path),
    // A read in the background is no moment to update the user's Claude Code.
    DISABLE_AUTOUPDATER: "1",
    ...(configDir === null ? {} : { CLAUDE_CONFIG_DIR: configDir }),
  };
}

type Shape = Record<string, unknown>;
const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const textOrNull = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/** What `claude auth status` printed; `null` when this build cannot read it. */
export function parseSignIn(stdout: string): ClaudeSignIn | null {
  let status: unknown;
  try {
    status = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!isObject(status) || typeof status.loggedIn !== "boolean") return null;
  if (!status.loggedIn) return { state: "signed-out" };
  const identity = { email: textOrNull(status.email), orgId: textOrNull(status.orgId), plan: textOrNull(status.subscriptionType) };
  if (identity.email !== null || identity.orgId !== null) return { state: "signed-in", identity };
  // An API key or a cloud provider names no account; a Claude login that names none is one this build cannot read.
  const method = textOrNull(status.authMethod);
  return method === null || method === "claude.ai" ? null : { state: "no-subscription" };
}

/** The usage command's answer: `none` when it reports no limits, `null` when this build cannot read them. */
export function parseUsageStream(stdout: string): ClaudeUsage | "none" | null {
  for (const line of stdout.split("\n")) {
    if (!line.includes('"rate_limits"')) continue;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObject(message) || message.type !== "assistant") continue;
    const report = isObject(message.usage_report) ? message.usage_report : isObject(message.message) ? message.message.usage_report : undefined;
    if (!isObject(report) || report.rate_limits === undefined) continue;
    return report.rate_limits === null ? "none" : parseClaudeUsage(report.rate_limits);
  }
  return "none";
}

export interface ClaudeCliOptions {
  /** The backend's environment: the shell is asked with it whole, a call gets `callEnv`. */
  env: Env;
  /** The neutral folder calls run in; made when missing. */
  folder: string;
  /** Ends every call under way when it aborts. */
  signal: AbortSignal;
  authTimeoutMs?: number;
  usageTimeoutMs?: number;
}

export function createClaudeCli(options: ClaudeCliOptions): ClaudeCli {
  const { env, folder, signal } = options;
  /** The program, looked for once; looked for again after a call that did not answer. */
  let program: Promise<FoundProgram> | null = null;

  const find = async (): Promise<FoundProgram> => {
    let found: FoundProgram | null;
    try {
      found = await findProgram(env, "claude", { signal });
    } catch {
      throw new ClaudeCliError("the shell could not be asked where claude is");
    }
    if (found === null) throw new NoClaudeError("the claude command was not found");
    return found;
  };

  const call = async (args: readonly string[], configDir: string | null, timeoutMs: number): Promise<ProgramResult> => {
    const asked = (program ??= find());
    const again = (): void => {
      if (program === asked) program = null;
    };
    try {
      const { file, path } = await asked;
      await mkdir(folder, { recursive: true });
      const result = await runProgram(file, args, { env: callEnv(env, path, configDir), cwd: folder, timeoutMs, signal });
      // 126 and 127: a launcher that could not run the real program.
      if (result.code === 126 || result.code === 127) again();
      return result;
    } catch (err) {
      again();
      if (err instanceof ClaudeCliError) throw err;
      if (err instanceof ProgramError) throw new ClaudeCliError(err.kind === "not-started" ? "claude could not be started" : err.message);
      throw new ClaudeCliError("claude could not be run");
    }
  };

  return {
    async signIn(configDir) {
      const { code, stdout } = await call(AUTH_ARGS, configDir, options.authTimeoutMs ?? AUTH_TIMEOUT_MS);
      // The exit status follows the sign-in, so only the text tells an answer from a failure.
      const signIn = parseSignIn(stdout);
      if (signIn === null) throw new ClaudeCliError(`claude auth status gave no readable answer (exit status ${code ?? "none"})`);
      return signIn;
    },
    async usage(configDir) {
      const { code, stdout } = await call(USAGE_ARGS, configDir, options.usageTimeoutMs ?? USAGE_TIMEOUT_MS);
      const usage = parseUsageStream(stdout);
      if (usage === null) throw new ClaudeCliError("claude reported limits in a form this version cannot read");
      if (usage !== "none") return usage;
      if (code !== 0) throw new ClaudeCliError(`claude gave no usage (exit status ${code ?? "none"})`);
      return null;
    },
  };
}
