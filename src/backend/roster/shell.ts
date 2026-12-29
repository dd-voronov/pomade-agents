// The user's zsh, as creating and removing an agent need it (ARCHITECTURE §3.2, §3.6): its rc file, the alias
// line a folder agent has there, and a fresh interactive shell asked what a name resolves to or where a program is.
//
// Everything is taken from the environment it is handed — the backend's, which Pomade gives it
// (and a test sandbox redirects): the rc file is `$ZDOTDIR/.zshrc`, else `$HOME/.zshrc`, as zsh
// itself reads it, and every shell runs with exactly that environment. Nothing here looks at the
// process's own home folder.

import { appendFile, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

import type { Env } from "../core/locations.ts";
import { ProgramError, runProgram, type ProgramResult } from "../core/run-program.ts";

/** How long a fresh interactive zsh may take to answer. */
export const ZSH_TIMEOUT_MS = 15_000;

/** The rc file an interactive zsh reads: `$ZDOTDIR/.zshrc`, else `$HOME/.zshrc`; `null` when
 *  neither is an absolute folder. */
export function rcFileOf(env: Env): string | null {
  for (const name of ["ZDOTDIR", "HOME"]) {
    const value = env[name];
    if (value !== undefined && isAbsolute(value)) return join(value, ".zshrc");
  }
  return null;
}

/** Characters that cannot stand inside the alias line's quotes as they are. */
const UNQUOTABLE = /['"$`\\\r\n\0]/;

/** What the alias of a folder agent runs: Claude Code with the agent's folder as its config. */
export function aliasCommand(folder: string): string {
  return `CLAUDE_CONFIG_DIR="${folder}" claude`;
}

/** `alias <name>='CLAUDE_CONFIG_DIR="<folder>" claude'`; `null` when the folder holds a character
 *  the quotes cannot carry. */
export function aliasLine(name: string, folder: string): string | null {
  if (UNQUOTABLE.test(folder)) return null;
  return `alias ${name}='${aliasCommand(folder)}'`;
}

/** Append `line` to the rc file unless a line of the file is exactly it; a missing file is created.
 *  Says which happened. */
export async function appendOnce(rcFile: string, line: string): Promise<"appended" | "present"> {
  let text = "";
  try {
    text = await readFile(rcFile, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  if (text.split(/\r?\n/).some((l) => l.trim() === line)) return "present";
  const gap = text === "" || text.endsWith("\n") ? "" : "\n";
  await appendFile(rcFile, `${gap}${line}\n`, "utf8");
  return "appended";
}

/** Take every line that is exactly one of `lines` out of the rc file, every other byte kept; answers whether
 *  there was one. The file is replaced whole (a symlinked one where it really is), so it is never half
 *  written; a missing one is no error. */
export async function removeLines(rcFile: string, lines: readonly string[]): Promise<boolean> {
  let file: string;
  try {
    file = await realpath(rcFile);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
  // As latin1 every byte stands for itself, so text in any encoding comes back as it was.
  const all = (await readFile(file, "latin1")).split("\n");
  const gone = new Set(lines.map((line) => Buffer.from(line, "utf8").toString("latin1")));
  const kept = all.filter((line) => !gone.has(line.trim()));
  if (kept.length === all.length) return false;
  const next = `${file}.pomade-agents-${process.pid}`;
  try {
    await writeFile(next, kept.join("\n"), { encoding: "latin1", mode: (await stat(file)).mode, flag: "wx" });
    await rename(next, file);
  } catch (err) {
    await rm(next, { force: true });
    throw err;
  }
  return true;
}

/** What a fresh interactive zsh says about a name. */
export interface ZshAnswer {
  /** The name is an alias; its value. */
  alias: string | null;
  /** The name resolves to something (alias, function, builtin, reserved word or command). */
  resolves: boolean;
  /** `whence -v`'s line: "ls is /bin/ls", "x is an alias for …"; "" when it does not resolve. */
  description: string;
}

export interface Zsh {
  /** Ask a fresh interactive zsh about `name`; rejects when zsh cannot be run or does not answer. */
  ask(name: string): Promise<ZshAnswer>;
}

const START = "\u0001pomade-agents:";
const SEP = "\u0002";
const END = "\u0003";

/** Prints, between markers, whether the name is an alias, its value, `whence -v`'s status and line —
 *  so whatever the user's rc files print around it is ignored. The name is `$1`, never spliced in. */
const SCRIPT = [
  'if (( ${+aliases[$1]} )); then a=1; v=${aliases[$1]}; else a=0; v=; fi',
  'w=$(whence -v -- "$1" 2>&1); s=$?',
  `print -rn -- $'${START}'"$a"$'${SEP}'"$v"$'${SEP}'"$s"$'${SEP}'"$w"$'${END}'`,
].join("; ");

/** The zsh to run: `$SHELL` when it is a zsh, else `/bin/zsh`. */
function zshPath(env: Env): string {
  const shell = env.SHELL;
  return shell !== undefined && isAbsolute(shell) && /\/zsh$/.test(shell) ? shell : "/bin/zsh";
}

/** Parse the marked answer out of everything the shell printed. */
export function parseZshAnswer(output: string): ZshAnswer | null {
  const start = output.lastIndexOf(START);
  if (start === -1) return null;
  const end = output.indexOf(END, start);
  if (end === -1) return null;
  const [isAlias, value = "", status, ...rest] = output.slice(start + START.length, end).split(SEP);
  const description = rest.join(SEP).trim();
  return { alias: isAlias === "1" ? value : null, resolves: status === "0", description: status === "0" ? description : "" };
}

/** What a fresh `zsh -ilc` with exactly `env` prints for `script`, whose `$1` is `name`. */
async function runZsh(env: Env, script: string, name: string, timeoutMs: number, signal?: AbortSignal): Promise<ProgramResult> {
  const shellEnv = Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined));
  try {
    return await runProgram(zshPath(env), ["-ilc", script, "zsh", name], { env: shellEnv, timeoutMs, signal });
  } catch (err) {
    if (err instanceof ProgramError && err.kind === "timed-out") throw new Error(`zsh did not answer in ${timeoutMs / 1000} s`, { cause: err });
    throw new Error(`zsh could not be run: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
}

const noAnswer = (stderr: string): Error => new Error(`zsh gave no answer${stderr.trim() === "" ? "" : `: ${stderr.trim().split("\n").at(-1) ?? ""}`}`);

/** A fresh `zsh -ilc` with exactly `env` for every question. */
export function zshOf(env: Env, timeoutMs = ZSH_TIMEOUT_MS): Zsh {
  return {
    async ask(name) {
      const { stdout, stderr } = await runZsh(env, SCRIPT, name, timeoutMs);
      const answer = parseZshAnswer(stdout);
      if (answer === null) throw noAnswer(stderr);
      return answer;
    },
  };
}

/** A program as the user's shell finds it. */
export interface FoundProgram {
  /** Absolute. */
  file: string;
  /** The shell's `PATH`: what the program itself needs to find others (its `node`). */
  path: string;
}

/** Prints, between the same markers, the program `$1` names on `PATH`, the alias it has, and `PATH`. */
const FIND_SCRIPT = [`p=$(whence -p -- "$1")`, `print -rn -- $'${START}'"$p"$'${SEP}'"\${aliases[$1]}"$'${SEP}'"$PATH"$'${END}'`].join("; ");

/** The program `name` as a fresh interactive zsh finds it: on its `PATH`, else through an alias that is
 *  nothing but the program's own path; `null` when it finds none. Rejects as `Zsh.ask` does. */
export async function findProgram(env: Env, name: string, options: { timeoutMs?: number; signal?: AbortSignal | undefined } = {}): Promise<FoundProgram | null> {
  const { stdout, stderr } = await runZsh(env, FIND_SCRIPT, name, options.timeoutMs ?? ZSH_TIMEOUT_MS, options.signal);
  const start = stdout.lastIndexOf(START);
  const end = stdout.indexOf(END, start);
  if (start === -1 || end === -1) throw noAnswer(stderr);
  const [onPath = "", alias = "", path = ""] = stdout.slice(start + START.length, end).split(SEP);
  const aliased = alias.startsWith("~/") && env.HOME !== undefined ? join(env.HOME, alias.slice(2)) : alias;
  const file = [onPath, /[\s'"$`\\;&|]/.test(aliased) ? "" : aliased].find((f) => isAbsolute(f));
  return file === undefined ? null : { file, path };
}
