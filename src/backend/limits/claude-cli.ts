// Asks the user's own Claude Code who an agent is signed in as and what its account has used
// (ARCHITECTURE §3.9): `claude auth status` and `claude -p "/usage"`, which takes no model turn and keeps
// no session. The app reads no login itself.
//
// How the program is found and run: `user-cli.ts`.
//
// What the program prints can name the account: no text of it leaves this file but through the
// answers, and an error says only what went wrong.

import type { Env } from "../core/locations.ts";
import type { ProgramResult } from "../core/run-program.ts";
import { parseClaudeUsage, type ClaudeUsage } from "./claude-usage.ts";
import { CliError, createUserCli, programEnv, type UserCliOptions } from "./user-cli.ts";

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

export interface ClaudeCli {
  /** Who the agent of `configDir` is signed in as; `null` is the built-in agent, which has none set.
   *  Rejects with `CliError`. */
  signIn(configDir: string | null): Promise<ClaudeSignIn>;
  /** What the account of `configDir`'s agent has used; `null` when Claude reports no limits for it.
   *  Rejects with `CliError`. */
  usage(configDir: string | null): Promise<ClaudeUsage | null>;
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

export interface ClaudeCliOptions extends UserCliOptions {
  authTimeoutMs?: number;
  usageTimeoutMs?: number;
}

export function createClaudeCli(options: ClaudeCliOptions): ClaudeCli {
  const run = createUserCli("claude", options);
  const call = (args: readonly string[], configDir: string | null, timeoutMs: number): Promise<ProgramResult> =>
    run({
      args,
      timeoutMs,
      env: (path) => callEnv(options.env, path, configDir),
      // 126 and 127: a launcher that could not run the real program.
      answered: ({ code }) => code !== 126 && code !== 127,
    });

  return {
    async signIn(configDir) {
      const { code, stdout } = await call(AUTH_ARGS, configDir, options.authTimeoutMs ?? AUTH_TIMEOUT_MS);
      // The exit status follows the sign-in, so only the text tells an answer from a failure.
      const signIn = parseSignIn(stdout);
      if (signIn === null) throw new CliError(`claude auth status gave no readable answer (exit status ${code ?? "none"})`);
      return signIn;
    },
    async usage(configDir) {
      const { code, stdout } = await call(USAGE_ARGS, configDir, options.usageTimeoutMs ?? USAGE_TIMEOUT_MS);
      const usage = parseUsageStream(stdout);
      if (usage === null) throw new CliError("claude reported limits in a form this version cannot read");
      if (usage !== "none") return usage;
      if (code !== 0) throw new CliError(`claude gave no usage (exit status ${code ?? "none"})`);
      return null;
    },
  };
}
