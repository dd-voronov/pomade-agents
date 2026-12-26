// A dropped file before it is sent.

import { DOCUMENT_EXTENSIONS, DOCUMENT_MAX_BYTES } from "../../../shared/language.ts";

/** A name in a sentence that has one line. */
export const short = (name: string, most = 32): string => (name.length > most ? `${name.slice(0, most - 1).trimEnd()}…` : name);

/** Why a file is not taken, in plain words; `null`: it is sent. The app looks into it once more. */
export function fileProblem({ name, size }: { name: string; size: number }): string | null {
  const dot = name.lastIndexOf(".");
  const extension = dot < 1 ? "" : name.slice(dot).toLowerCase();
  if (!DOCUMENT_EXTENSIONS.includes(extension)) return `“${short(name)}” was not added: only Word, RTF, ODT, PDF, Markdown and text files are read.`;
  if (size > DOCUMENT_MAX_BYTES) return `“${short(name)}” was not added: it is larger than ${DOCUMENT_MAX_BYTES / 1024 / 1024} MB.`;
  return size === 0 ? `“${short(name)}” was not added: it is empty.` : null;
}
