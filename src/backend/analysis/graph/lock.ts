// The graph's lock: one writer at a time, among the app's processes and the Python tools that write the same graph. They
// take a `flock` on `<graph>/.index/merge.lock`; Node has no `flock`, but on macOS a file opened with `O_EXLOCK` holds the very
// same lock. The system lets go of it when the process ends, however it ends.
//
// The file stays where it is: removing it would let two writers hold a lock each, on the old file and on a new one. The Python
// tools do remove it when they are done, so a lock just taken is asked whether it is still the one in the folder.

import { closeSync, constants, fstatSync, ftruncateSync, openSync, readFileSync, statSync, writeSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

/** The folder in the graph's own for what is no part of the graph. */
export const ASIDE = ".index";
const LOCK_FILE = "merge.lock";
/** macOS, `<sys/fcntl.h>`; Node names it nowhere. */
const O_EXLOCK = 0x20;
const TRY_EVERY_MS = 50;

export class GraphBusyError extends Error {}

export interface GraphLock {
  /** Whether it still keeps others out. */
  holds(): boolean;
  release(): void;
}

const codeOf = (err: unknown): string => (err as NodeJS.ErrnoException).code ?? "";

function tryLock(path: string): GraphLock | null {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | O_EXLOCK, 0o644);
  } catch (err) {
    if (codeOf(err) === "EAGAIN") return null;
    throw err;
  }
  const holds = (): boolean => {
    try {
      const [mine, there] = [fstatSync(fd), statSync(path)];
      return mine.ino === there.ino && mine.dev === there.dev;
    } catch {
      return false;
    }
  };
  if (!holds()) {
    closeSync(fd);
    return null;
  }
  ftruncateSync(fd);
  // As the Python tools write it: they show it to whoever they turn away.
  writeSync(fd, `${hostname()} pid=${process.pid} ${new Date().toISOString()} pomade-agents\n`);
  return {
    holds,
    release() {
      ftruncateSync(fd);
      closeSync(fd);
    },
  };
}

/** The lock of the graph in `folder`, which is there; waits up to `waitMs` for another writer to end. */
export async function lockGraph(folder: string, waitMs: number): Promise<GraphLock> {
  if (process.platform !== "darwin") throw new Error("The knowledge graph can be written on macOS only.");
  const aside = join(folder, ASIDE);
  await mkdir(aside, { recursive: true });
  const path = join(aside, LOCK_FILE);
  const until = Date.now() + waitMs;
  for (;;) {
    const lock = tryLock(path);
    if (lock !== null) return lock;
    if (Date.now() >= until) {
      let who = "";
      try {
        who = readFileSync(path, "utf8").trim();
      } catch {
        // Gone since: the next try gets it.
      }
      throw new GraphBusyError(`The graph is being written by another process${who === "" ? "" : ` (${who})`}. Try again when it is done.`);
    }
    await pause(TRY_EVERY_MS);
  }
}
