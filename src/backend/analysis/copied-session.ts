// A session as the analysis reads it: from the app's copy, never from the original, which may be gone or still grow.

import { join } from "node:path";

import type { CopiedFile } from "../copies/copy-file.ts";
import type { CopyStore, TranscriptCopy } from "../copies/copy-store.ts";
import { createFamilies } from "../stores/families.ts";
import { addedRoot, rootAt, sessionFileAt, type SessionFile } from "../stores/roots.ts";
import { parseCopied } from "../stores/transcript-file.ts";
import type { SubAgentRead } from "./facts.ts";
import type { Authorship } from "./reading.ts";
import { watchWork, watched } from "./sub-agent-work.ts";
import { readSession, type SessionRead } from "./session-reader.ts";

export type AnalysisCopies = Pick<CopyStore, "get" | "read">;

export interface CopiedSession extends SessionRead {
  /** The copy's transcript, as it was read. */
  transcript: CopiedFile;
}

/** Read the transcript of `copy`; `null`: the copy went away meanwhile. */
export async function readCopied(copies: AnalysisCopies, copy: TranscriptCopy, authorship: Authorship): Promise<CopiedSession | null> {
  let session: CopiedSession | null = null;
  await copies.read(
    copy.id,
    async (file, content) => {
      session = { ...(await readSession(copy.provider, content, file.mtimeMs, authorship)), transcript: file };
    },
    new Set([copy.transcript]),
  );
  return session;
}

/** The files of `copy` other than its session's transcript of which `find` finds something in the text; by their paths in the copy. */
export async function searchSubAgents<T>(copies: AnalysisCopies, copy: TranscriptCopy, find: (text: string) => T[]): Promise<Map<string, T[]>> {
  const found = new Map<string, T[]>();
  await copies.read(
    copy.id,
    async ({ path }, content) => {
      const chunks: Buffer[] = [];
      for await (const chunk of content) chunks.push(chunk);
      const some = find(Buffer.concat(chunks).toString("utf8"));
      if (some.length > 0) found.set(path, some);
    },
    new Set(copy.files.flatMap(({ path }) => (path === copy.transcript ? [] : [path]))),
  );
  return found;
}

/** How often a sub-agent's transcript is read again because another one turned out to count what it repeats. */
const ROUNDS = 5;

/** Read the transcripts of the sub-agents in `copy`, whose session's own was read into `session`. What one repeats of another counts once, as in the
 *  session store (`families.ts`). */
export async function readSubAgents(copies: AnalysisCopies, copy: TranscriptCopy, session: SessionRead): Promise<SubAgentRead[]> {
  const root = (copy.added ? addedRoot : rootAt)(copy.folder, copy.provider);
  const fileAt = (path: string): SessionFile | null => sessionFileAt(root, join(copy.folder, path));
  const own = fileAt(copy.transcript);
  if (own === null) return [];
  const families = createFamilies();
  families.set(own, session.state);
  const read = new Map<string, SubAgentRead>();
  let wanted = new Set(copy.files.flatMap(({ path }) => (path !== copy.transcript && fileAt(path) !== null ? [path] : [])));
  for (let round = 0; wanted.size > 0 && round < ROUNDS; round += 1) {
    const again = new Set<string>();
    await copies.read(
      copy.id,
      async ({ path, mtimeMs }, content) => {
        const file = fileAt(path);
        if (file === null) return;
        const watch = watchWork(copy.provider);
        const { state } = await parseCopied(copy.provider, watched(content, watch), mtimeMs, { subAgent: file.sessionFolder !== null, elsewhere: (reading, key) => families.countedElsewhere(file, reading, key) });
        const others = families.set(file, state);
        for (const other of others ?? [file.path]) again.add(other.slice(copy.folder.length + 1));
        read.set(path, { id: state.id ?? file.fileId.replace(/^agent-/, ""), path, state, work: watch.done() });
      },
      wanted,
    );
    wanted = again;
  }
  return [...read.entries()].filter(([, { state }]) => state.excluded).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, sub]) => sub);
}
