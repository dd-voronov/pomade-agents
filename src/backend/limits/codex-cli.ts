// Asks the user's own Codex who an agent is signed in as and what its account has used (ARCHITECTURE
// §3.9): `codex app-server`, which speaks JSON lines over stdin and stdout. Each call is one short run of
// it: `initialize`, `initialized`, one question, stdin closed. It takes no model turn and leaves no
// session. The app reads no login itself.
//
// The program is found, and its environment and folder made, as for Claude Code (`claude-cli.ts`).
//
// Between answers the server sends notices, and its answers can name the account and the Mac: no text of
// it leaves this file but through the answers, and an error says only what went wrong.

import { mkdir } from "node:fs/promises";

import type { Env } from "../core/locations.ts";
import { ProgramError, runProgram, type ProgramInput } from "../core/run-program.ts";
import { findProgram, type FoundProgram } from "../roster/shell.ts";
import { programEnv, type ClaudeSignIn } from "./claude-cli.ts";
import type { ClaudeUsage } from "./claude-usage.ts";
import { parseCodexLimits } from "./codex-usage.ts";

/** How long one call may take; two seconds is common. */
const CALL_TIMEOUT_MS = 15_000;

export const APP_SERVER_ARGS = ["app-server"] as const;

/** Why Codex could not be asked, in words that name nobody. */
export class CodexCliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CodexCliError";
  }
}

/** The user's shell finds no `codex`. */
export class NoCodexError extends CodexCliError {}

export interface CodexCli {
  /** Who the agent of `configDir` is signed in as; `null` is the built-in agent, which has none set.
   *  Rejects with `CodexCliError`. */
  signIn(configDir: string | null): Promise<ClaudeSignIn>;
  /** What the account of `configDir`'s agent has used; `null` when Codex reports no limits for it.
   *  Rejects with `CodexCliError`. */
  usage(configDir: string | null): Promise<ClaudeUsage | null>;
}

type Shape = Record<string, unknown>;
const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const textOrNull = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/** The answer to `account/read` for the agent of `configDir`; `null` when this build cannot read it. */
export function parseCodexAccount(result: unknown, configDir: string | null): ClaudeSignIn | null {
  if (!isObject(result) || result.account === undefined) return null;
  const { account } = result;
  // With no account, a provider that needs no OpenAI login is set up, or nobody is signed in.
  if (account === null) return typeof result.requiresOpenaiAuth === "boolean" ? { state: result.requiresOpenaiAuth ? "signed-out" : "no-subscription" } : null;
  if (!isObject(account)) return null;
  if (account.type === "apiKey" || account.type === "amazonBedrock") return { state: "no-subscription" };
  if (account.type !== "chatgpt") return null;
  const email = textOrNull(account.email);
  const plan = textOrNull(account.planType);
  // A login that names nobody is told apart by the agent it belongs to.
  return { state: "signed-in", identity: { email, orgId: email === null ? namelessOrg(configDir) : null, plan: plan === "unknown" ? null : plan } };
}

/** Stands for the account of an agent whose login names nobody. */
export const namelessOrg = (configDir: string | null): string => `agent:${configDir ?? ""}`;

/** One question to the server; `answer` holds what it said once it has. */
function question(method: string, version: string): { talk: (input: ProgramInput) => (line: string) => void; answer: () => { result: unknown } | { refused: true } | null } {
  let answer: { result: unknown } | { refused: true } | null = null;
  return {
    answer: () => answer,
    talk(input) {
      const send = (message: unknown): void => input.send(JSON.stringify(message));
      send({ id: 0, method: "initialize", params: { clientInfo: { name: "pomade-agents", title: "Pomade Agents", version }, capabilities: null } });
      return (line) => {
        let message: unknown;
        try {
          message = JSON.parse(line);
        } catch {
          return;
        }
        // A notice, or a question of the server's own.
        if (answer !== null || !isObject(message) || message.method !== undefined || (message.id !== 0 && message.id !== 1)) return;
        if (message.result === undefined) answer = { refused: true };
        else if (message.id === 1) answer = { result: message.result };
        else {
          send({ method: "initialized" });
          send({ id: 1, method, params: {} });
          return;
        }
        input.close();
      };
    },
  };
}

export interface CodexCliOptions {
  /** The backend's environment: the shell is asked with it whole, a call gets `programEnv`. */
  env: Env;
  /** The neutral folder calls run in; made when missing. */
  folder: string;
  /** The app's version, which the server asks for. */
  version: string;
  /** Ends every call under way when it aborts. */
  signal: AbortSignal;
  now: () => Date;
  timeoutMs?: number;
}

export function createCodexCli(options: CodexCliOptions): CodexCli {
  const { env, folder, version, signal, now } = options;
  /** The program, looked for once; looked for again after a call that did not answer. */
  let program: Promise<FoundProgram> | null = null;

  const find = async (): Promise<FoundProgram> => {
    let found: FoundProgram | null;
    try {
      found = await findProgram(env, "codex", { signal });
    } catch {
      throw new CodexCliError("the shell could not be asked where codex is");
    }
    if (found === null) throw new NoCodexError("the codex command was not found");
    return found;
  };

  const ask = async (method: string, configDir: string | null): Promise<unknown> => {
    const asked = (program ??= find());
    const { talk, answer } = question(method, version);
    let code: number | null;
    try {
      const { file, path } = await asked;
      await mkdir(folder, { recursive: true });
      ({ code } = await runProgram(file, APP_SERVER_ARGS, {
        env: { ...programEnv(env, path), ...(configDir === null ? {} : { CODEX_HOME: configDir }) },
        cwd: folder,
        timeoutMs: options.timeoutMs ?? CALL_TIMEOUT_MS,
        signal,
        talk,
      }));
    } catch (err) {
      if (program === asked) program = null;
      if (err instanceof CodexCliError) throw err;
      if (err instanceof ProgramError) throw new CodexCliError(err.kind === "not-started" ? "codex could not be started" : err.message);
      throw new CodexCliError("codex could not be run");
    }
    const said = answer();
    if (said === null) {
      if (program === asked) program = null;
      throw new CodexCliError(`codex ended without an answer to ${method} (exit status ${code ?? "none"})`);
    }
    if ("refused" in said) throw new CodexCliError(`codex refused ${method}`);
    return said.result;
  };

  return {
    async signIn(configDir) {
      const signIn = parseCodexAccount(await ask("account/read", configDir), configDir);
      if (signIn === null) throw new CodexCliError("codex named its account in a form this version cannot read");
      return signIn;
    },
    async usage(configDir) {
      const windows = parseCodexLimits(await ask("account/rateLimits/read", configDir), now());
      if (windows === null) throw new CodexCliError("codex reported limits in a form this version cannot read");
      return windows === "none" ? null : { windows, extraUsage: null };
    },
  };
}
