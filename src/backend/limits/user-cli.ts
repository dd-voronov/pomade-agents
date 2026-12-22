// Running a provider's own command — `claude`, `codex` — for a question the app asks in the background
// (ARCHITECTURE §3.9).
//
// The program is the one the user's shell finds: an agent's command is an alias of that shell, so it
// cannot be run directly. Each call gets an environment made from a short list — nothing of the
// backend's own, whose `CLAUDE*` and `CODEX*` variables would answer for another agent — and runs in a
// neutral folder, so no project's settings, hooks or MCP servers take part.
//
// What a program prints can name the account: an error says only what went wrong, in words of the app's own.

import { mkdir } from "node:fs/promises";

import type { Env } from "../core/locations.ts";
import { ProgramError, runProgram, type ProgramOptions, type ProgramResult } from "../core/run-program.ts";
import { findProgram, type FoundProgram } from "../roster/shell.ts";

/** Why an agent or an account could not be asked, in words that name nobody. */
export class CliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliError";
  }
}

/** The user's shell does not find the command. */
export class NoCliError extends CliError {}

/** The variables a call takes over from the backend's environment. */
const PASSED = /^(HOME|USER|LOGNAME|SHELL|LANG|LC_\w+|TMPDIR|TZ|(HTTPS?|ALL|NO)_PROXY|(https?|all|no)_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_(FILE|DIR))$/;

/** What any provider's program gets: the variables it needs from `env`, and the shell's `PATH`. */
export function programEnv(env: Env, path: string): Record<string, string> {
  const passed = Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined && PASSED.test(e[0]));
  return { ...Object.fromEntries(passed), PATH: path };
}

export interface UserCliOptions {
  /** The backend's environment: the shell is asked with it whole, a call gets what `UserCall.env` makes of it. */
  env: Env;
  /** The neutral folder calls run in; made when missing. */
  folder: string;
  /** Ends every call under way when it aborts. */
  signal: AbortSignal;
}

export interface UserCall extends Pick<ProgramOptions, "timeoutMs" | "talk"> {
  args: readonly string[];
  /** The call's whole environment, from the shell's `PATH`. */
  env: (path: string) => Record<string, string>;
  /** Whether the program itself ran and answered; when not, it is looked for again before the next call. */
  answered: (result: ProgramResult) => boolean;
}

/** Runs the command `name`; each call rejects with `CliError`. */
export function createUserCli(name: string, { env, folder, signal }: UserCliOptions): (call: UserCall) => Promise<ProgramResult> {
  /** The program, looked for once; looked for again after a call that did not answer. */
  let program: Promise<FoundProgram> | null = null;

  const find = async (): Promise<FoundProgram> => {
    let found: FoundProgram | null;
    try {
      found = await findProgram(env, name, { signal });
    } catch {
      throw new CliError(`the shell could not be asked where ${name} is`);
    }
    if (found === null) throw new NoCliError(`the ${name} command was not found`);
    return found;
  };

  return async ({ args, env: envOf, answered, ...rest }) => {
    const asked = (program ??= find());
    const again = (): void => {
      if (program === asked) program = null;
    };
    try {
      const { file, path } = await asked;
      await mkdir(folder, { recursive: true });
      const result = await runProgram(file, args, { ...rest, env: envOf(path), cwd: folder, signal });
      if (!answered(result)) again();
      return result;
    } catch (err) {
      again();
      if (err instanceof CliError) throw err;
      if (err instanceof ProgramError) throw new CliError(err.kind === "not-started" ? `${name} could not be started` : err.message);
      throw new CliError(`${name} could not be run`);
    }
  };
}
