// The language stream of the analysis as the UI, the command and other apps know it (docs/contracts/analysis.md "Language"): what was found in how the
// user writes, the documents they drop to be read, and the switch per project.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import type { LanguageFind, SourceKind, SourceRef } from "./analysis-runs.ts";

/** The kinds of document the app reads, by the file's extension, and its size at most: a larger one is no text somebody wrote. */
export const DOCUMENT_EXTENSIONS: readonly string[] = [".txt", ".text", ".md", ".markdown", ".docx", ".odt", ".doc", ".rtf", ".pdf"];
export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

/** What a find is: five kinds of what a native speaker would write another way, and the user's own style. */
export const LANGUAGE_TYPES = ["mistake", "not-natural", "not-accurate", "could-be-richer", "structure", "style"] as const;
export type LanguageType = (typeof LANGUAGE_TYPES)[number];
/** What the user did to an agent's words made the text better, worse, or only their own. */
export const DRAFT_CHANGES = ["better", "worse", "neither"] as const;
export type DraftChange = (typeof DRAFT_CHANGES)[number];

/** Answers `LanguageFinds` for `LanguageFindsParams`. */
export const ANALYSIS_LANGUAGE_METHOD = "analysis.language";
/** Answers `DocumentsTold`. */
export const ANALYSIS_DOCUMENTS_METHOD = "analysis.documents";
/** Puts a document into the folder; answers `AddDocumentResult`. */
export const ANALYSIS_ADD_DOCUMENT_METHOD = "analysis.addDocument";
/** Writes for whom a document was and in what situation; answers `DocumentTold`. */
export const ANALYSIS_SET_DOCUMENT_METHOD = "analysis.setDocument";
/** Answers `LanguageSettings`. */
export const SETTINGS_LANGUAGE_METHOD = "settings.language";
/** Switches the stream on or off for projects; answers `LanguageSettings`. */
export const SETTINGS_SET_LANGUAGE_METHOD = "settings.setLanguage";

export type LanguageFindsParams = {
  types?: LanguageType[];
  /** Of the quote: `en`. */
  language?: string;
  habit?: string;
  /** Words that all stand in the situation, or in what is said beside the document. */
  situation?: string;
  /** Of these only: `session` or `document`, or one source. */
  kind?: SourceKind;
  source?: SourceRef;
  /** Of this reading of each source, by its number (`ReadingTold.number`); absent: the last one. */
  reading?: number;
  /** A project's stable id; what belongs to none is the Workspace's (`__workspace__`). */
  project?: string;
  /** Days, `YYYY-MM-DD` in UTC, both counted in. */
  from?: string;
  to?: string;
  /** With those the user marked as wrong. */
  wrong?: boolean;
  /** Absent: 200. */
  limit?: number;
};

export type LanguageCount = { finds: number; /** Each find by how often it was there. */ times: number };

export type LanguageFindTold = LanguageFind & { source: SourceRef; title: string | null; project: string | null };

export type LanguageFinds = {
  /** The newest first, `limit` of them; what follows counts all of them. */
  finds: LanguageFindTold[];
  total: LanguageCount;
  byType: Record<LanguageType, LanguageCount>;
  /** What was named as one habit, the most frequent first. */
  habits: ({ habit: string; type: LanguageType; lastAt: string | null } & LanguageCount)[];
  /** The user's own words that the stream has read in the same sources and days: type, language, habit and situation do not narrow them. */
  words: { all: number; latin: number; cyrillic: number; other: number };
  /** With `source` or `reading`: every reading of the sources that fit, so that two of them can be asked for and put side by side. */
  readings?: LanguageReading[];
};
export type LanguageReading = {
  source: SourceRef;
  title: string | null;
  /** From 1. */
  reading: number;
  begunAt: string | null;
  /** `null`: it is not at its end. */
  endedAt: string | null;
  /** As the agents' transcripts name them; empty: not known. */
  models: string[];
  /** The versions of the skill. */
  skills: string[];
  finds: number;
};

export type DocumentTold = {
  /** The file's name, which is its id as a source. */
  name: string;
  /** `waiting` to be read, or read in part; `analysed`; `not-read`: `reason` says why. */
  state: "waiting" | "analysed" | "not-read";
  reason: string | null;
  for: string | null;
  situation: string | null;
  /** Why the answers beside it cannot be read. */
  aboutProblem: string | null;
  words: number;
  /** When the file was last changed, ISO 8601. */
  writtenAt: string;
};
export type DocumentsTold = {
  /** The folder, absolute and workspace-relative. */
  folder: string;
  shown: string;
  documents: DocumentTold[];
};

export type AddDocumentParams = {
  /** The file's name with its extension; absent: that of `path`. */
  name?: string;
  /** One of the three: the text; the file's bytes; an absolute path of a file to copy. */
  text?: string;
  base64?: string;
  path?: string;
  /** For whom it was written, and in what situation. */
  for?: string;
  situation?: string;
  /** When it was written, ISO 8601; absent: the file's own time, else now. */
  writtenAt?: string;
};
export type AddDocumentResult =
  | { ok: true; document: DocumentTold; /** The folder had the same words already, and no file was added. */ already?: true }
  | { ok: false; /** Plain sentences; nothing was added. */ reason: string };

/** `null` takes an answer away, an absent one stays. */
export type SetDocumentParams = { name: string; for?: string | null; situation?: string | null };

export type LanguageSettings = {
  /** Why the switches cannot be changed now; the stream reads no session then. `null`: they can. */
  off: string | null;
  /** The projects it is switched off for, by stable id; `__workspace__`: sessions without a project. It is on for every other. */
  switchedOff: string[];
};
/** `project`: one or several; of several all are changed, or none. */
export type SetLanguageParams = { project: string | string[]; on: boolean };
