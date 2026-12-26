// Before a session is resumed, its files are where its agent looks for them: when its transcript is gone, they are put
// back from the app's copy. One from a folder the user added is not resumed: no agent looks there. This is the one place the app writes a session's files into an agent's folder.

import { stat } from "node:fs/promises";

import { HostError } from "pomade-kit/sdk";

import type { SessionSummary } from "../../shared/sessions.ts";
import { DamagedCopyError, isMissing, message } from "./copy-file.ts";
import { AgentFolderGoneError, type CopyStore } from "./copy-store.ts";

/** Resolves once the session's transcript is there, or when there is no copy to put back; rejects with the reason (`HostError`) when putting back fails. */
export type BringBack = (id: string) => Promise<void>;

/** Short, so that the toast, one line, shows them whole; what the system said follows on hover. */
const REASONS: Readonly<Record<string, string>> = {
  ENOSPC: "the disk is full",
  EDQUOT: "the disk is full",
  EROFS: "the disk is read-only",
  EACCES: "the app may not write there",
  EPERM: "the app may not write there",
};

function reasonOf(err: unknown): string {
  if (err instanceof DamagedCopyError) return "their copy is damaged";
  if (err instanceof AgentFolderGoneError) return "the agent’s folder is gone";
  return REASONS[(err as NodeJS.ErrnoException).code ?? ""] ?? message(err);
}

const isThere = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile();
  } catch (err) {
    if (isMissing(err)) return false;
    throw err;
  }
};

/** `summaryOf`: the session as the stores know it; `null`: no workspace is open, so no copies are kept. */
export function createBringBack(copies: Pick<CopyStore, "get" | "putBack"> | null, summaryOf: (id: string) => SessionSummary | undefined, log: (line: string) => void): BringBack {
  return async (id) => {
    const known = summaryOf(id);
    if (known !== undefined && known.addedFolder !== null) {
      throw new HostError("not-ready", `Its transcript is in ${known.addedFolder}, a folder you added; no agent looks there, so it cannot be resumed.`);
    }
    if (copies === null) return;
    try {
      if (known !== undefined && (await isThere(known.transcript))) return;
      const copy = await copies.get(id);
      if (copy === null || copy.sourceThere) return;
      const { written } = await copies.putBack(id);
      if (written.length > 0) log(`transcripts: ${id} put back, ${written.length} files`);
    } catch (err) {
      log(`transcripts: ${id} could not be put back: ${message(err)}`);
      throw new HostError("io-error", `Its files could not be put back: ${reasonOf(err)} — ${message(err)}`);
    }
  };
}
