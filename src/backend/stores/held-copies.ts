// The transcripts the app has copies of (`copies/`), by the place of their originals: what the session store reads
// when an original is gone. Which files a copy holds is known without unpacking it.
//
// A session's copy is one archive for all its files, so the transcripts wanted from it are gathered and read in one
// pass, one archive at a time: the sessions' own first, their sub-agents' when nothing else is left to read.

import { join } from "node:path";

import type { CopiedFile, CopyFacts } from "../copies/copy-file.ts";
import type { CopyStore } from "../copies/copy-store.ts";
import type { FileMark } from "./index-file.ts";
import { addedRoot, rootAt, sessionFileAt, type SessionFile } from "./roots.ts";

/** What the session store needs of the copies. */
export type Copies = Pick<CopyStore, "glance" | "get" | "read" | "onWrite">;

/** A transcript in a copy. */
export interface HeldFile {
  /** The session whose copy it is in. */
  id: string;
  /** Where the original of that session's transcript belongs, absolute. */
  transcript: string;
  /** Its own original's place. */
  file: SessionFile;
  copied: CopiedFile;
}

export interface HeldCopies {
  /** Take what a copy holds now; answers the places of the transcripts it holds or held before. */
  set(facts: CopyFacts): string[];
  at(path: string): HeldFile | null;
  /** The transcripts in the copy of session `id`. */
  of(id: string): HeldFile[];
  ids(): string[];
}

export function createHeldCopies(): HeldCopies {
  const byPath = new Map<string, HeldFile>();
  const byId = new Map<string, HeldFile[]>();
  return {
    set(facts) {
      const before = byId.get(facts.id) ?? [];
      for (const { file } of before) if (byPath.get(file.path)?.id === facts.id) byPath.delete(file.path);
      const root = (facts.added ? addedRoot : rootAt)(facts.folder, facts.provider);
      const transcript = join(facts.folder, facts.transcript);
      const held = facts.files.flatMap((copied): HeldFile[] => {
        const file = sessionFileAt(root, join(facts.folder, copied.path));
        return file === null ? [] : [{ id: facts.id, transcript, file, copied }];
      });
      for (const one of held) byPath.set(one.file.path, one);
      byId.set(facts.id, held);
      return [...new Set([...before, ...held].map(({ file }) => file.path))];
    },
    at: (path) => byPath.get(path) ?? null,
    of: (id) => byId.get(id) ?? [],
    ids: () => [...byId.keys()],
  };
}

/** How far a copied transcript is parsed once it was read: whole. */
export const markOf = ({ sha256 }: CopiedFile, offset: number): FileMark => ({ ino: 0, offset, copy: sha256 });

/** Whether what was parsed up to `mark` is all the copy holds: it was read from it, or the original was read up to
 *  the same size, which a transcript, that only grows, has once. */
export const isAllOf = (mark: FileMark, copied: CopiedFile): boolean => (mark.copy === undefined ? mark.offset === copied.size : mark.copy === copied.sha256);
