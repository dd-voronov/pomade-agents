// Runs a program to its end and hands back what it printed: a time limit, and its own process group, so
// one that hangs goes with whatever it started. Its stdin is closed, unless the caller has something to
// say to it (`talk`).

import { spawn, type ChildProcess, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";

/** A program's stdin. */
export interface ProgramInput {
  /** Write `line` and its newline. */
  send(line: string): void;
  /** Nothing more to say: the program is to end, and is ended when it does not soon. */
  close(): void;
}

export interface ProgramOptions {
  /** The program's whole environment. */
  env: Readonly<Record<string, string>>;
  cwd?: string;
  timeoutMs: number;
  /** Ends the program when it aborts. */
  signal?: AbortSignal | undefined;
  /** Called once at the start; what it returns gets each line the program prints. It must `close` the input. */
  talk?: (input: ProgramInput) => (line: string) => void;
}

export interface ProgramResult {
  /** `null` when a signal ended it. */
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Why a program gave no result. */
export class ProgramError extends Error {
  readonly kind: "not-started" | "timed-out" | "stopped" | "too-long";
  constructor(kind: ProgramError["kind"], message: string) {
    super(message);
    this.name = "ProgramError";
    this.kind = kind;
  }
}

/** The most a program may print on one stream. */
const OUTPUT_MAX = 8 * 1024 * 1024;
/** How long its output may stay open after it has ended (something it started holds it). */
const DRAIN_MS = 1000;
/** How long a program that was talked to may take to end once its stdin is closed. */
const END_MS = 1000;

/** Hands each whole line of `chunk`s to `take`. */
function lines(take: (line: string) => void): (chunk: Buffer) => void {
  const decoder = new StringDecoder("utf8");
  let rest = "";
  return (chunk) => {
    const parts = (rest + decoder.write(chunk)).split("\n");
    rest = parts.pop() ?? "";
    for (const line of parts) take(line);
  };
}

function killGroup(child: ChildProcess): void {
  try {
    if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

export function runProgram(file: string, args: readonly string[], options: ProgramOptions): Promise<ProgramResult> {
  const { env, cwd, timeoutMs, signal, talk } = options;
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(new ProgramError("stopped", "stopped"));
      return;
    }
    const stdin = talk === undefined ? "ignore" : "pipe";
    const child = spawn(file, [...args], { env: { ...env }, ...(cwd === undefined ? {} : { cwd }), stdio: [stdin, "pipe", "pipe"], detached: true }) as ChildProcessByStdio<Writable | null, Readable, Readable>;
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    let drain: NodeJS.Timeout | undefined;
    let ending: NodeJS.Timeout | undefined;

    const settle = (end: () => void): void => {
      clearTimeout(timer);
      clearTimeout(drain);
      clearTimeout(ending);
      signal?.removeEventListener("abort", onAbort);
      child.stdin?.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      end();
    };
    const kill = (error: ProgramError): void => {
      killGroup(child);
      settle(() => reject(error));
    };
    const onAbort = (): void => kill(new ProgramError("stopped", "stopped"));
    const timer = setTimeout(() => kill(new ProgramError("timed-out", `no answer in ${timeoutMs / 1000} s`)), timeoutMs);
    signal?.addEventListener("abort", onAbort);

    const collect = (into: Buffer[]) => (chunk: Buffer): void => {
      size += chunk.length;
      if (size > OUTPUT_MAX) kill(new ProgramError("too-long", "it printed too much"));
      else into.push(chunk);
    };
    child.stdout.on("data", collect(out));
    child.stderr.on("data", collect(err));
    const done = (code: number | null): void =>
      settle(() => resolve({ code, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") }));
    child.once("error", (error) => settle(() => reject(new ProgramError("not-started", error.message))));
    child.once("exit", (code) => {
      drain = setTimeout(() => done(code), DRAIN_MS);
    });
    child.once("close", done);

    const to = child.stdin;
    if (talk === undefined || to === null) return;
    // A program that has gone reads nothing: its end is what is reported.
    to.on("error", () => undefined);
    const hear = talk({
      send: (line) => void to.write(`${line}\n`),
      close: () => {
        to.end();
        ending ??= setTimeout(() => {
          killGroup(child);
          done(null);
        }, END_MS);
      },
    });
    child.stdout.on("data", lines(hear));
  });
}
