// The text of a document of the user's, or why it cannot be read. Text and Markdown are read as they are; Word, RTF and OpenDocument through
// macOS's own `textutil`, a PDF through its PDFKit: neither needs anything installed.

import { readFile } from "node:fs/promises";
import { extname } from "node:path";

import { ProgramError, runProgram } from "../../core/run-program.ts";

/** A larger file is no text somebody wrote. */
export const FILE_MAX = 10 * 1024 * 1024;
/** About 400,000 tokens. */
export const TEXT_MAX = 1_000_000;
const PROGRAM_MS = 30_000;

const PLAIN = new Set([".txt", ".text", ".md", ".markdown"]);
/** What a file of the kind begins with; `textutil` would take any other file for plain text. */
const OFFICE: ReadonlyMap<string, string> = new Map([
  [".docx", "PK"],
  [".odt", "PK"],
  [".doc", "\u00d0\u00cf\u0011\u00e0"],
  [".rtf", "{\\rtf"],
]);
export const EXTENSIONS: readonly string[] = [...PLAIN, ...OFFICE.keys(), ".pdf"];

const READ_PDF = `function run([path]) {
  ObjC.import("PDFKit");
  const pdf = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(path));
  if (pdf.isNil()) return "damaged";
  if (pdf.isLocked) return "locked";
  return "text" + pdf.string.js;
}`;

export type DocumentText = { ok: true; text: string } | { ok: false; reason: string };
const no = (reason: string): DocumentText => ({ ok: false, reason });

/** Why a file of this name is not read; `null`: it is. */
export function unknownKind(name: string): string | null {
  const extension = extname(name).toLowerCase();
  if (EXTENSIONS.includes(extension)) return null;
  return `${extension === "" ? "a file without an extension" : `a file of the kind ${extension}`} is not readable yet; the app reads ${EXTENSIONS.join(", ")}`;
}

function decoded(bytes: Buffer): string | null {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
  try {
    const text = new TextDecoder(wide ?? "utf-8", { fatal: true }).decode(bytes);
    return text.includes("\0") ? null : text;
  } catch {
    return null;
  }
}

async function printed(program: string, args: readonly string[]): Promise<string | null> {
  const { code, stdout } = await runProgram(program, args, { env: { LANG: "en_US.UTF-8" }, timeoutMs: PROGRAM_MS });
  return code === 0 ? stdout : null;
}

/** Read the file at `path`, whose kind its `name` says. */
export async function documentText(path: string, name: string): Promise<DocumentText> {
  const unknown = unknownKind(name);
  if (unknown !== null) return no(unknown);
  const extension = extname(name).toLowerCase();
  const bytes = await readFile(path);
  if (bytes.length > FILE_MAX) return no(`it is too large: at most ${FILE_MAX / 1024 / 1024} MB`);
  let text: string | null;
  try {
    if (PLAIN.has(extension)) {
      text = decoded(bytes);
      if (text === null) return no("it is not text in UTF-8");
    } else if (extension === ".pdf") {
      const answer = await printed("/usr/bin/osascript", ["-l", "JavaScript", "-e", READ_PDF, path]);
      if (answer?.startsWith("locked") === true) return no("it is locked with a password");
      text = answer?.startsWith("text") === true ? answer.slice("text".length) : null;
      if (text === null) return no("it is damaged, or no PDF");
    } else {
      const begins = bytes.subarray(0, 8).toString("latin1").startsWith(OFFICE.get(extension) ?? "");
      text = begins ? await printed("/usr/bin/textutil", ["-convert", "txt", "-stdout", "-encoding", "UTF-8", path]) : null;
      if (text === null) return no(`it is damaged, or no ${extension} file`);
    }
  } catch (err) {
    if (!(err instanceof ProgramError)) throw err;
    return no(err.kind === "not-started" ? `a file of the kind ${extension} is only read on macOS` : `it could not be read: ${err.message}`);
  }
  text = text.replace(/\r\n?|[\u2028\u2029\f]/g, "\n").replace(/^\ufeff/, "");
  if (text.trim() === "") return no(extension === ".pdf" ? "there is no text in it: is it a scan?" : "it is empty");
  if (text.length > TEXT_MAX) return no(`it is too long: at most ${TEXT_MAX.toLocaleString("en-US")} characters`);
  return { ok: true, text };
}
