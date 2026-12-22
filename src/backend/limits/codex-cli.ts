// Asks the user's own Codex who an agent is signed in as and what its account has used (ARCHITECTURE
// §3.9): `codex app-server`, which speaks JSON lines over stdin and stdout. Each call is one short run of
// it: `initialize`, `initialized`, one question — asked on for as many pages as its answer has — stdin
// closed. It takes no model turn and leaves no session. The app reads no login itself.
//
// How the program is found and run: `user-cli.ts`.
//
// Between answers the server sends notices, and its answers can name the account and the Mac: no text of
// it leaves this file but through the answers, and an error says only what went wrong.

import type { ProgramInput } from "../core/run-program.ts";
import type { ClaudeSignIn } from "./claude-cli.ts";
import type { ClaudeUsage } from "./claude-usage.ts";
import { parseCodexModels, type CodexModel } from "./codex-models.ts";
import { parseCodexLimits } from "./codex-usage.ts";
import { CliError, createUserCli, programEnv, type UserCliOptions } from "./user-cli.ts";

/** How long one call may take; two seconds is common. */
const CALL_TIMEOUT_MS = 15_000;

/** The most pages of one answer that are asked for: a list that has more is not read at all. */
const PAGES_MAX = 10;

export const APP_SERVER_ARGS = ["app-server"] as const;

export interface CodexCli {
  /** Who the agent of `configDir` is signed in as; `null` is the built-in agent, which has none set.
   *  Rejects with `CliError`. */
  signIn(configDir: string | null): Promise<ClaudeSignIn>;
  /** What the account of `configDir`'s agent has used; `null` when Codex reports no limits for it.
   *  Rejects with `CliError`. */
  usage(configDir: string | null): Promise<ClaudeUsage | null>;
  /** The models the account of `configDir`'s agent has. Rejects with `CliError`. */
  models(configDir: string | null): Promise<CodexModel[]>;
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

/** What the server said: every page of its answer, or that it gave none. */
type Answer = { pages: unknown[] } | { refused: true } | { endless: true };

/** One question to the server; `answer` holds what it said once it has. An answer with a `nextCursor` is
 *  asked on from there, up to `PAGES_MAX` pages. */
function question(method: string, version: string): { talk: (input: ProgramInput) => (line: string) => void; answer: () => Answer | null } {
  let answer: Answer | null = null;
  const pages: unknown[] = [];
  return {
    answer: () => answer,
    talk(input) {
      /** The id of the question that is open. */
      let asked = 0;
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
        if (answer !== null || !isObject(message) || message.method !== undefined || message.id !== asked) return;
        if (message.result === undefined) answer = { refused: true };
        else if (asked === 0) {
          send({ method: "initialized" });
          send({ id: ++asked, method, params: {} });
          return;
        } else {
          pages.push(message.result);
          const cursor = isObject(message.result) ? textOrNull(message.result.nextCursor) : null;
          if (cursor !== null && pages.length < PAGES_MAX) {
            send({ id: ++asked, method, params: { cursor } });
            return;
          }
          answer = cursor === null ? { pages } : { endless: true };
        }
        input.close();
      };
    },
  };
}

export interface CodexCliOptions extends UserCliOptions {
  /** The app's version, which the server asks for. */
  version: string;
  now: () => Date;
  timeoutMs?: number;
}

export function createCodexCli(options: CodexCliOptions): CodexCli {
  const { env, version, now } = options;
  const run = createUserCli("codex", options);

  const ask = async (method: string, configDir: string | null): Promise<unknown[]> => {
    const { talk, answer } = question(method, version);
    const { code } = await run({
      args: APP_SERVER_ARGS,
      timeoutMs: options.timeoutMs ?? CALL_TIMEOUT_MS,
      env: (path) => ({ ...programEnv(env, path), ...(configDir === null ? {} : { CODEX_HOME: configDir }) }),
      talk,
      answered: () => answer() !== null,
    });
    const said = answer();
    if (said === null) throw new CliError(`codex ended without an answer to ${method} (exit status ${code ?? "none"})`);
    if ("refused" in said) throw new CliError(`codex refused ${method}`);
    if ("endless" in said) throw new CliError(`codex gave more than ${PAGES_MAX} pages to ${method}`);
    return said.pages;
  };

  return {
    async signIn(configDir) {
      const signIn = parseCodexAccount((await ask("account/read", configDir))[0], configDir);
      if (signIn === null) throw new CliError("codex named its account in a form this version cannot read");
      return signIn;
    },
    async usage(configDir) {
      const windows = parseCodexLimits((await ask("account/rateLimits/read", configDir))[0], now());
      if (windows === null) throw new CliError("codex reported limits in a form this version cannot read");
      return windows === "none" ? null : { windows, extraUsage: null };
    },
    async models(configDir) {
      const models = parseCodexModels(await ask("model/list", configDir));
      if (models === null) throw new CliError("codex listed its models in a form this version cannot read");
      return models;
    },
  };
}
