// The folder the user drops documents of their own into, `<workspace>/Apps/pomade-agents/documents/`: what is there, whether it can be read, and
// for whom and in what situation each was written.
//
//     documents/letter.md
//     documents/letter.md.about.yaml      # for: Nora, my manager
//                                         # situation: I ask for a day off
//
// - **The answers are a file beside the document,** which the user may write by hand; the app changes only its two keys.
// - **No file of the user's is ever changed or written over.** A document that comes under a name that is taken gets another one.
// - **Never in git:** a line in the data folder's `.gitignore`. Without that line the folder is not made.

import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { link, lstat, readFile, readdir, realpath, rename, rm, utimes, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";

import { isMap, parseDocument, type Document } from "yaml";

import { DOCUMENT_MAX_BYTES } from "../../../shared/language.ts";
import { keepOutOfGit } from "../database.ts";
import { documentText, unknownKind, type DocumentText } from "./document-text.ts";

export const DOCUMENTS_FOLDER = "documents";
const ABOUT = ".about.yaml";
const ADDING = ".adding-";
/** What macOS, a download or the app itself leaves there. */
const SYSTEM_RE = /^(?:\.DS_Store|\.localized|\._.*|\.adding-.*)$/;
/** A file changed later than this may still be written. */
const SETTLED_MS = 3000;
const NAME_MAX = 200;

const codeOf = (err: unknown): unknown => (err as NodeJS.ErrnoException).code;
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export interface About {
  for: string | null;
  situation: string | null;
  problem: string | null;
}

export interface FoundDocument {
  name: string;
  about: About;
  writtenAt: string;
  /** Its text with a name for these words, whatever the file's kind and name; or why there is none. */
  read: { ok: true; version: string; text: string } | { ok: false; reason: string };
}

export interface NewDocument {
  name: string;
  content: { bytes: Buffer } | { path: string };
  for?: string;
  situation?: string;
  writtenAt?: string;
}
export type Added = { ok: true; name: string; already: boolean } | { ok: false; reason: string };

export interface DocumentsFolder {
  readonly path: string;
  /** Make the folder and keep it out of git. */
  prepare(): Promise<void>;
  /** What is there now, by name. */
  list(): Promise<FoundDocument[]>;
  add(document: NewDocument): Promise<Added>;
  /** Change the answers beside a document; false: there is no such one. */
  answer(name: string, answers: { for?: string | null; situation?: string | null }): Promise<boolean>;
}

/** The same words are the same version, in another kind of file too. */
const versionOf = (text: string): string => createHash("sha256").update(text.replace(/\s+/g, " ").trim()).digest("hex");

/** One spelling of a name: the disk may have an accent as a letter of its own. */
export const nameOf = (file: string): string => file.normalize("NFC");

function aboutIn(text: string | null): About {
  const none = { for: null, situation: null };
  if (text === null) return { ...none, problem: null };
  const doc = parseDocument(text);
  if (doc.errors.length > 0 || (doc.contents !== null && !isMap(doc.contents))) return { ...none, problem: 'it is not a list of "for: …" and "situation: …"' };
  const held = (doc.toJS() ?? {}) as Record<string, unknown>;
  const said = (value: unknown): string | null => (typeof value === "string" || typeof value === "number" ? String(value).trim() || null : null);
  const wrong = (["for", "situation"] as const).filter((key) => held[key] != null && typeof held[key] !== "string" && typeof held[key] !== "number");
  return { for: said(held.for), situation: said(held.situation), problem: wrong.length === 0 ? null : `its ${wrong.join(" and ")} is not a text` };
}

function withAnswers(text: string | null, answers: { for?: string | null; situation?: string | null }): string {
  const doc = parseDocument(text ?? "") as unknown as Document;
  if (doc.contents === null) doc.contents = doc.createNode({}) as Document["contents"];
  for (const key of ["for", "situation"] as const) {
    const value = answers[key];
    // An answer taken away leaves its key: a comment above it would go with it.
    if (value === null || value?.trim() === "") {
      if (doc.has(key)) doc.set(key, null);
    } else if (value !== undefined) doc.set(key, value.trim());
  }
  return doc.toString({ lineWidth: 0 });
}

export function documentsFolder(dataDir: string): DocumentsFolder {
  const path = join(dataDir, DOCUMENTS_FOLDER);
  /** File → how it was when it was read, and what came of it. */
  const known = new Map<string, { mark: string; writtenAt: string; read: FoundDocument["read"] }>();
  /** Files the app wrote itself: they are whole at once. */
  const whole = new Set<string>();

  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const done = last.then(work, work);
    last = done.catch(() => undefined);
    return done;
  };

  const lookAt = async (file: string): Promise<{ mark: string; size: number; at: number; kind: "file" | "folder" | "link" }> => {
    const found = await lstat(join(path, file));
    return { mark: `${found.ino} ${found.size} ${found.mtimeMs}`, size: found.size, at: found.mtimeMs, kind: found.isSymbolicLink() ? "link" : found.isFile() ? "file" : "folder" };
  };

  const readFileOf = async (file: string): Promise<{ writtenAt: string; read: FoundDocument["read"] }> => {
    const seen = await lookAt(file);
    const writtenAt = new Date(Math.min(seen.at, Date.now())).toISOString();
    const no = (reason: string): { writtenAt: string; read: FoundDocument["read"] } => ({ writtenAt, read: { ok: false, reason } });
    if (seen.kind === "folder") return no("it is a folder: put the files themselves here");
    if (seen.kind === "link") return no("it is a link: put the file itself here");
    if (file.startsWith(".")) return no("it is hidden: give it a name that does not begin with a dot");
    const before = known.get(file);
    if (before?.mark === seen.mark) return before;
    if (seen.size > DOCUMENT_MAX_BYTES) return no(`it is too large: at most ${DOCUMENT_MAX_BYTES / 1024 / 1024} MB`);
    const age = Date.now() - seen.at;
    if (age >= 0 && age < SETTLED_MS && !whole.has(seen.mark)) return no("it changed a moment ago and may still be written; it is looked at again");
    let text: DocumentText;
    try {
      text = await documentText(join(path, file), file);
    } catch (err) {
      return no(`it could not be read: ${message(err)}`);
    }
    if ((await lookAt(file)).mark !== seen.mark) return no("it changed while it was read; it is looked at again");
    const read = text.ok ? { ...text, version: versionOf(text.text) } : text;
    const result = { mark: seen.mark, writtenAt, read };
    known.set(file, result);
    return result;
  };

  const files = async (): Promise<{ documents: string[]; abouts: Set<string> }> => {
    let names: string[];
    try {
      names = await readdir(path);
    } catch (err) {
      if (codeOf(err) !== "ENOENT") throw err;
      names = [];
    }
    names = names.filter((name) => !SYSTEM_RE.test(name)).sort();
    return { documents: names.filter((name) => !name.endsWith(ABOUT)), abouts: new Set(names.filter((name) => name.endsWith(ABOUT))) };
  };

  const list = async (): Promise<FoundDocument[]> => {
    const { documents, abouts } = await files();
    for (const file of known.keys()) if (!documents.includes(file)) known.delete(file);
    const found: FoundDocument[] = [];
    for (const file of documents) {
      try {
        const { writtenAt, read } = await readFileOf(file);
        const about = abouts.has(file + ABOUT) ? aboutIn(await readFile(join(path, file + ABOUT), "utf8")) : aboutIn(null);
        found.push({ name: nameOf(file), about: about.problem === null ? about : { ...about, problem: `${file}${ABOUT}: ${about.problem}` }, writtenAt, read });
      } catch (err) {
        // Gone since the folder was read.
        if (codeOf(err) !== "ENOENT") throw err;
      }
    }
    return found;
  };

  const answer = async (name: string, answers: { for?: string | null; situation?: string | null }): Promise<boolean> => {
    const file = (await files()).documents.find((one) => nameOf(one) === nameOf(name));
    if (file === undefined) return false;
    if (answers.for === undefined && answers.situation === undefined) return true;
    const about = join(path, file + ABOUT);
    const text = await readFile(about, "utf8").catch((err: unknown) => {
      if (codeOf(err) === "ENOENT") return null;
      throw err;
    });
    const held = aboutIn(text);
    if (held.problem !== null) throw new Error(`${file}${ABOUT} cannot be used: ${held.problem}. Fix or delete the file.`);
    const next = withAnswers(text, answers);
    if (next === (text ?? "")) return true;
    const temporary = join(path, `${ADDING}${randomUUID()}`);
    await writeFile(temporary, next, { mode: 0o600 });
    await rename(temporary, about);
    return true;
  };

  /** Put the file at `from` under a name that is free, and give that name. */
  const place = async (from: string, name: string): Promise<string> => {
    const extension = extname(name);
    const stem = name.slice(0, name.length - extension.length);
    for (let n = 1; ; n += 1) {
      const file = n === 1 ? name : `${stem} ${n}${extension}`;
      try {
        await link(from, join(path, file));
        return file;
      } catch (err) {
        if (codeOf(err) !== "EEXIST") throw err;
      }
    }
  };

  const prepare = async (): Promise<void> => {
    keepOutOfGit(dataDir, `/${DOCUMENTS_FOLDER}/`);
    mkdirSync(path, { recursive: true, mode: 0o700 });
    for (const name of await readdir(path)) if (name.startsWith(ADDING)) await rm(join(path, name), { force: true });
  };

  return {
    path,
    prepare: () => inTurn(prepare),
    list: () => inTurn(list),
    answer: (name, answers) => inTurn(() => answer(name, answers)),
    add: ({ name, content, writtenAt, ...answers }) =>
      inTurn(async (): Promise<Added> => {
        const no = (reason: string): Added => ({ ok: false, reason: `${reason}.` });
        const file = nameOf(name.trim());
        if (file === "" || file !== basename(file) || file.startsWith(".") || file.length > NAME_MAX || /[\0-\x1f/:]/.test(file) || file.endsWith(ABOUT)) return no(`${JSON.stringify(name)} cannot be the name of a document`);
        const unknown = unknownKind(file);
        if (unknown !== null) return no(`It cannot be read: ${unknown}`);
        let bytes: Buffer;
        let at = writtenAt === undefined ? null : new Date(writtenAt);
        if ("bytes" in content) bytes = content.bytes;
        else {
          try {
            const from = await realpath(content.path);
            const found = await lstat(from);
            if (!found.isFile()) return no(`${content.path} is not a file`);
            if (found.size > DOCUMENT_MAX_BYTES) return no(`It is too large: at most ${DOCUMENT_MAX_BYTES / 1024 / 1024} MB`);
            if (dirname(from) === (await realpath(path).catch(() => path))) return no("It is in the documents’ folder already");
            at ??= found.mtime;
            bytes = await readFile(from);
          } catch (err) {
            return no(`${content.path} cannot be read: ${codeOf(err) === "ENOENT" ? "there is no such file" : message(err)}`);
          }
        }
        await prepare();
        const temporary = join(path, `${ADDING}${randomUUID()}${extname(file)}`);
        try {
          await writeFile(temporary, bytes, { mode: 0o600 });
          const text = await documentText(temporary, file);
          if (!text.ok) return no(`It cannot be read: ${text.reason}`);
          const same = (await list()).find(({ read }) => read.ok && read.version === versionOf(text.text));
          if (same !== undefined) {
            await answer(same.name, answers);
            return { ok: true, name: same.name, already: true };
          }
          if (at !== null) await utimes(temporary, at, at);
          const placed = await place(temporary, file);
          whole.add((await lookAt(placed)).mark);
          await answer(placed, answers);
          return { ok: true, name: nameOf(placed), already: false };
        } finally {
          await rm(temporary, { force: true });
        }
      }),
  };
}
