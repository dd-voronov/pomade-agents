// Reading one transcript from where its last parse stopped. The file is opened, read and closed
// within one call, so no descriptor stays open between reads, whatever the number of transcripts.
//
// A transcript only grows. Anything else is another file at the same path, parsed from the start:
// another inode, a size below the parsed offset, or a byte before the offset that is not the
// newline the offset was taken after.
//
// The same content read from the app's copy of a transcript (`parseCopied`) gives the same state: a copy keeps when
// the original was last written, which a file put back from it no longer says (`writtenAt`).

import { open, stat } from "node:fs/promises";

import type { SessionProvider } from "../../shared/sessions.ts";
import { startCounting, type CountedElsewhere } from "./counted.ts";
import type { FileMark } from "./index-file.ts";
import { applyChunk } from "./parser.ts";
import { endsAt } from "./recorded.ts";
import { newSessionState, type SessionState } from "./session-state.ts";

const CHUNK_BYTES = 1 << 20;
const NEWLINE = 0x0a;

export type ReadResult =
  /** The file is gone, or is not a regular file. */
  | { kind: "gone" }
  /** Nothing new since `mark`. */
  | { kind: "unchanged" }
  /** Parsed further (or from the start): the new mark and state. */
  | { kind: "parsed"; mark: FileMark; state: SessionState };

export interface ReadOptions {
  /** The file's place says it is a sub-agent's. */
  subAgent?: boolean;
  /** What other transcripts of its session count. */
  elsewhere?: CountedElsewhere;
  /** When a file of `size` bytes was last written by its agent (ms), when that is known better than by its modified time. */
  writtenAt?: (size: number) => number | null;
}

/** Apply what `fill` gives, to its end; returns the bytes of the complete lines. `fill` writes into the buffer and answers how much, 0 at the end. */
async function applyAll(provider: SessionProvider, state: SessionState, elsewhere: CountedElsewhere | undefined, fill: (into: Buffer) => Promise<number>): Promise<number> {
  const counting = startCounting(state, elsewhere);
  // The bytes after the last complete line move to the buffer's front and the next read fills in behind
  // them; a line longer than the buffer grows it, keeping what was read.
  let buffer = Buffer.allocUnsafe(CHUNK_BYTES);
  let held = 0;
  let applied = 0;
  for (;;) {
    if (held === buffer.length) {
      const bigger = Buffer.allocUnsafe(buffer.length * 2);
      buffer.copy(bigger, 0, 0, held);
      buffer = bigger;
    }
    const bytes = await fill(buffer.subarray(held));
    if (bytes === 0) return applied;
    const filled = held + bytes;
    const consumed = applyChunk(provider, state, buffer.subarray(0, filled), counting);
    applied += consumed;
    held = filled - consumed;
    if (held > 0 && consumed > 0) buffer.copy(buffer, 0, consumed, filled);
  }
}

/** Parse the whole content of a transcript that was last written at `writtenAt` (ms); `offset`: the bytes of its complete lines. */
export async function parseCopied(
  provider: SessionProvider,
  content: AsyncIterable<Buffer>,
  writtenAt: number,
  { subAgent = false, elsewhere }: Pick<ReadOptions, "subAgent" | "elsewhere"> = {},
): Promise<{ offset: number; state: SessionState }> {
  const state = newSessionState(subAgent);
  const chunks = content[Symbol.asyncIterator]();
  let rest: Buffer = Buffer.alloc(0);
  const offset = await applyAll(provider, state, elsewhere, async (into) => {
    let filled = 0;
    while (filled < into.length) {
      if (rest.length === 0) {
        const next = await chunks.next();
        if (next.done === true) break;
        rest = next.value;
        continue;
      }
      const taken = rest.copy(into, filled);
      rest = rest.subarray(taken);
      filled += taken;
    }
    return filled;
  });
  endsAt(state, writtenAt);
  return { offset, state };
}

function isMissing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/**
 * Parse what `path` holds beyond `previous` (`null`: never parsed). `previous.state` is not
 * changed; a parsed result carries a state of its own.
 */
export async function readTranscript(
  provider: SessionProvider,
  path: string,
  previous: { mark: FileMark; state: SessionState } | null,
  { subAgent = false, elsewhere, writtenAt }: ReadOptions = {},
): Promise<ReadResult> {
  let info;
  try {
    info = await stat(path);
  } catch (err) {
    if (isMissing(err)) return { kind: "gone" };
    throw err;
  }
  if (!info.isFile()) return { kind: "gone" };
  const sameFile = previous !== null && previous.mark.ino === info.ino && info.size >= previous.mark.offset;
  if (sameFile && info.size === previous.mark.offset) return { kind: "unchanged" };

  let handle;
  try {
    handle = await open(path, "r");
  } catch (err) {
    if (isMissing(err)) return { kind: "gone" };
    throw err;
  }
  try {
    let offset = 0;
    let state = newSessionState(subAgent);
    if (sameFile && previous.mark.offset > 0) {
      const before = Buffer.alloc(1);
      await handle.read(before, 0, 1, previous.mark.offset - 1);
      if (before[0] === NEWLINE) {
        offset = previous.mark.offset;
        state = structuredClone(previous.state);
      }
    }
    let position = offset;
    offset += await applyAll(provider, state, elsewhere, async (into) => {
      const { bytesRead } = await handle.read(into, 0, into.length, position);
      position += bytesRead;
      return bytesRead;
    });
    const { size, mtimeMs } = await handle.stat();
    endsAt(state, writtenAt?.(size) ?? mtimeMs);
    return { kind: "parsed", mark: { ino: info.ino, offset }, state };
  } finally {
    await handle.close();
  }
}
