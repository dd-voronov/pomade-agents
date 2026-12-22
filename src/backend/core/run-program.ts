// Runs a program to its end and hands back what it printed: stdin closed, a time limit, and its own
// process group, so one that hangs goes with whatever it started.

import { spawn } from "node:child_process";

export interface ProgramOptions {
  /** The program's whole environment. */
  env: Readonly<Record<string, string>>;
  cwd?: string;
  timeoutMs: number;
  /** Ends the program when it aborts. */
  signal?: AbortSignal | undefined;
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

export function runProgram(file: string, args: readonly string[], options: ProgramOptions): Promise<ProgramResult> {
  const { env, cwd, timeoutMs, signal } = options;
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(new ProgramError("stopped", "stopped"));
      return;
    }
    const child = spawn(file, [...args], { env: { ...env }, ...(cwd === undefined ? {} : { cwd }), stdio: ["ignore", "pipe", "pipe"], detached: true });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    let drain: NodeJS.Timeout | undefined;

    const settle = (end: () => void): void => {
      clearTimeout(timer);
      clearTimeout(drain);
      signal?.removeEventListener("abort", onAbort);
      child.stdout.destroy();
      child.stderr.destroy();
      end();
    };
    const kill = (error: ProgramError): void => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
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
  });
}
