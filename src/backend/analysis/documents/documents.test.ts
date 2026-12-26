// The documents' folder and what the analysis makes of it: which files are read, once per version, and what is said beside them.

import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, truncate, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DOCUMENT_MAX_BYTES, type DocumentTold } from "../../../shared/language.ts";
import { AGENTS_AT_A_TIME, FIRST_MODELS } from "../../../shared/analysis-models.ts";
import { analysisDatabase, type AnalysisDatabase } from "../database.ts";
import { readAgain, readingsOf } from "../runs/again.ts";
import { languageStream } from "../runs/language.ts";
import { rows } from "../runs/rows.ts";
import { createAnalysisRuns, type AnalysisRuns } from "../runs/runs.ts";
import { documentsFolder } from "./folder.ts";
import { documentsSource, type Documents } from "./source.ts";

const LETTER = "Dear Nora,\n\nI write you because of the quiz.\n\nHe go home every day.\n";
const OLD = new Date("2026-11-01T10:00:00.000Z");

let root: string;
let database: AnalysisDatabase;
let documents: Documents;
let runs: AnalysisRuns;
const at = (name: string): string => join(root, "documents", name);
/** Put a file there as one that has been there a while. */
const put = async (name: string, content: string | Buffer, when = OLD): Promise<void> => {
  await writeFile(at(name), content);
  await utimes(at(name), when, when);
};
const find = async (name: string): Promise<DocumentTold | undefined> => (await documents.list()).find((one) => one.name === name);
const states = async (): Promise<Record<string, string>> => Object.fromEntries((await documents.list()).map(({ name, state }) => [name, state]));

const open = async (): Promise<void> => {
  const folder = documentsFolder(root);
  await folder.prepare();
  database = analysisDatabase(root);
  documents = documentsSource({ folder, database, now: () => new Date("2026-11-21T00:00:00.000Z") });
  runs = createAnalysisRuns({ database, streams: [languageStream({ sources: [documents.source], said: (piece) => documents.said(piece), about: () => Promise.resolve({}) })], spentOnWork: () => Promise.resolve(new Map()), skillPath: (name) => `/skills/${name}/SKILL.md`, projectOf: () => null, settings: () => ({ models: FIRST_MODELS, agents: AGENTS_AT_A_TIME }), now: () => new Date("2026-11-21T00:00:00.000Z"), log: () => undefined });
};
/** One run over what waits; the texts that were given, and what each hand-in answered. */
const read = async (finds: unknown[] = []): Promise<{ texts: string[]; answers: unknown[] }> => {
  const { run } = await runs.start({});
  const done = { texts: [] as string[], answers: [] as unknown[] };
  for (let next = await runs.next({ run }); next.then === "do"; next = await runs.next({ run })) {
    for (const { work } of next.assignments.flatMap(({ works }) => works)) {
      done.texts.push((await runs.work(work)).files["text.txt"] ?? "");
      done.answers.push(await runs.handIn({ work, result: { finds } as never }));
    }
  }
  runs.end(run);
  return done;
};
const HE_GO = { type: "mistake", language: "en", quote: "He go home", finding: "He goes home", habit: "third person s" };

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-documents-")));
  await open();
});
afterEach(async () => {
  runs.stop();
  await rm(root, { recursive: true, force: true });
});

describe("a document", () => {
  it("is read once, by paragraphs with their lines, and its words are the user's", async () => {
    await put("letter.md", LETTER);
    expect(await find("letter.md")).toEqual({ name: "letter.md", state: "waiting", reason: null, for: null, situation: null, aboutProblem: null, words: 14, writtenAt: OLD.toISOString() });
    const { texts, answers } = await read([HE_GO]);
    expect(texts).toEqual(["L1 Dear Nora,\nL3 I write you because of the quiz.\nL5 He go home every day.\n"]);
    expect(answers).toEqual([{ ok: true, told: { finds: 1 } }]);
    expect(database.use((db) => rows(db, "SELECT source_id, line, said_at FROM language_finds"))).toEqual([{ source_id: "letter.md", line: 5, said_at: OLD.toISOString() }]);
    expect(database.use((db) => rows(db, "SELECT day, script, words FROM language_words"))).toEqual([{ day: "2026-11-01", script: "latin", words: 14 }]);
    expect((await find("letter.md"))?.state).toBe("analysed");
    expect((await read()).texts).toEqual([]);
  });

  it("that changed is read again, but what was in it before is not judged again", async () => {
    await put("letter.md", LETTER);
    await read([HE_GO]);
    await put("letter.md", `${LETTER}\nShe go home too.\n`);
    expect((await find("letter.md"))?.state).toBe("waiting");
    const { texts, answers } = await read([HE_GO]);
    expect(texts[0]).toContain("L5 [read before] He go home every day.\nL7 She go home too.\n");
    expect(answers).toEqual([{ ok: false, problems: ["finds[0] quotes what was read before (L5)"] }]);
    // Given again by the next run, as it was.
    expect((await read([{ ...HE_GO, quote: "She go home" }])).answers).toEqual([{ ok: true, told: { finds: 1 } }]);
    expect(database.use((db) => rows(db, "SELECT sum(words) AS n FROM language_words"))).toEqual([{ n: 14 + 4 }]);
    // An older version comes back: it was read.
    await put("letter.md", LETTER);
    expect((await find("letter.md"))?.state).toBe("analysed");
    expect((await read()).texts).toEqual([]);
  });

  it("read once more is read whole, its words of now and nothing marked as read, once", async () => {
    const again = (): Promise<unknown> => readAgain({ database, streams: runs.streams, now: () => OLD }, { sources: [{ kind: "document", id: "letter.md" }] });
    await put("letter.md", LETTER);
    expect(await again()).toMatchObject({ sources: [{ asked: [], why: "language: it was not read yet" }] });
    await read([HE_GO]);
    await put("letter.md", LETTER.replace("Dear Nora", "Dear all"));
    await read();
    expect(await again()).toMatchObject({ sources: [{ asked: ["language"], why: null }] });
    expect((await find("letter.md"))?.state).toBe("waiting");
    // What stands for a reading goes with the document to a new name.
    await rename(at("letter.md"), at("invitation.md"));
    expect((await find("invitation.md"))?.state).toBe("waiting");
    const { texts, answers } = await read([HE_GO]);
    expect(texts).toEqual(["L1 Dear all,\nL3 I write you because of the quiz.\nL5 He go home every day.\n"]);
    expect(answers).toEqual([{ ok: true, told: { finds: 1 } }]);
    expect((await find("invitation.md"))?.state).toBe("analysed");
    expect((await read()).texts).toEqual([]);
    expect(database.use((db) => readingsOf(db, { kind: "document", id: "invitation.md" }))).toMatchObject([{ number: 1, pieces: { from: 1, through: 2 } }, { number: 2, pieces: { from: 3, through: 3 } }]);
    // A change after it is judged by itself again.
    await put("invitation.md", LETTER.replace("Dear Nora", "Dear both"));
    expect((await read()).texts).toEqual(["L1 Dear both,\nL3 [read before] I write you because of the quiz.\nL5 [read before] He go home every day.\n"]);
  });

  it("under a new name is the same one with all that came of it, and a copy of one is not read", async () => {
    await put("letter.md", LETTER);
    await read([HE_GO]);
    await rename(at("letter.md"), at("to-nora.md"));
    expect(await states()).toEqual({ "to-nora.md": "analysed" });
    for (const table of ["progress", "pieces", "run_sources", "language_finds"]) expect(database.use((db) => rows(db, `SELECT DISTINCT source_id FROM ${table}`)), table).toEqual([{ source_id: "to-nora.md" }]);
    // The same words in another kind of file.
    await put("copy.txt", LETTER.replaceAll("\n\n", "\n"));
    expect(await find("copy.txt")).toMatchObject({ state: "not-read", reason: "it says the same as to-nora.md" });
    expect((await read()).texts).toEqual([]);
  });

  it("is read as it was when an agent got it, whatever became of the file", async () => {
    await put("letter.md", LETTER);
    const { run } = await runs.start({});
    const { assignments } = await runs.next({ run });
    await put("letter.md", "Something else.");
    await documents.list();
    expect(await runs.handIn({ work: assignments[0]?.works[0]?.work ?? 0, result: { finds: [HE_GO] } })).toMatchObject({ ok: true });
    expect((await find("letter.md"))?.state).toBe("waiting");
  });

  it("hides a secret in it", async () => {
    await put("note.md", "My password: hunter2hunter2 is not strong enough.");
    expect((await read()).texts[0]).not.toContain("hunter2");
  });

  it("asked for by hand says why it is not read", async () => {
    await put("letter.md", LETTER);
    const ask = async (id: string): Promise<string | null | undefined> => (await runs.ask({ sources: [{ kind: "document", id }] })).sources[0]?.why;
    expect(await ask("letter.md")).toBeNull();
    await read();
    expect(await ask("letter.md")).toBe("language: it was read, and nothing is new in it");
    expect(await ask("gone.md")).toContain("there is no gone.md");
  });
});

describe("a file", () => {
  it("that is no document of the user's is told of with the reason, and the rest is read", async () => {
    await put("letter.md", LETTER);
    await put("image.png", "x");
    await put(".draft.md", "x");
    await put(".DS_Store", "x");
    await put("empty.txt", " \n");
    await put("latin.txt", Buffer.from([0x63, 0x61, 0x66, 0xe9]));
    await put("fake.docx", "just text");
    await put("huge.txt", "");
    await truncate(at("huge.txt"), DOCUMENT_MAX_BYTES + 1);
    await mkdir(at("older"));
    await symlink(at("letter.md"), at("link.md"));
    // The clock stands still: on a busy Mac the reading of the others can take longer than a file counts as new.
    const now = Date.now();
    await put("new.md", "Still being wri", new Date(now - 1000));
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const told = Object.fromEntries((await documents.list()).map(({ name, reason }) => [name, reason]));
    clock.mockRestore();
    expect(Object.keys(told).sort()).toEqual([".draft.md", "empty.txt", "fake.docx", "huge.txt", "image.png", "latin.txt", "letter.md", "link.md", "new.md", "older"]);
    expect(told["letter.md"]).toBeNull();
    const parts: Record<string, string> = { ".draft.md": "hidden", "empty.txt": "empty", "fake.docx": "no .docx file", "huge.txt": "too large", "image.png": "not readable yet", "latin.txt": "not text in UTF-8", "link.md": "a link", "new.md": "may still be written", older: "a folder" };
    for (const [name, part] of Object.entries(parts)) expect(told[name], name).toContain(part);
    expect((await read()).texts).toHaveLength(1);
  });

  it.runIf(process.platform === "darwin")("of Word or a PDF is read through macOS", async () => {
    await put("plain.txt", LETTER);
    execFileSync("/usr/bin/textutil", ["-convert", "docx", at("plain.txt"), "-output", at("letter.docx")]);
    await rm(at("plain.txt"));
    await utimes(at("letter.docx"), OLD, OLD);
    // The smallest PDF with a line of text.
    const stream = "BT /F1 12 Tf 72 720 Td (She go home every day.) Tj ET";
    await put("page.pdf", `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length ${stream.length}>>stream\n${stream}\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n`);
    await put("broken.pdf", "%PDF-1.4 nothing");
    expect((await find("broken.pdf"))?.reason).toContain("damaged");
    const { texts } = await read();
    expect(texts.join("")).toContain("He go home every day.");
    expect(texts.join("")).toContain("She go home every day.");
  });
});

describe("what stands beside a document", () => {
  it("is a file that a person can write, and only its two answers are changed", async () => {
    await put("letter.md", LETTER);
    await put("letter.md.about.yaml", "# by hand\nfor: Nora, my manager\nmood: calm\n");
    expect(await find("letter.md")).toMatchObject({ for: "Nora, my manager", situation: null });
    expect(await documents.set({ name: "letter.md", for: null, situation: " a day off " })).toMatchObject({ for: null, situation: "a day off" });
    expect(await readFile(at("letter.md.about.yaml"), "utf8")).toBe("# by hand\nfor: null\nmood: calm\nsituation: a day off\n");
    expect(await documents.set({ name: "gone.md", for: "x" })).toBeNull();
    await put("letter.md.about.yaml", "- a list\n");
    expect(await find("letter.md")).toMatchObject({ state: "waiting", for: null, aboutProblem: expect.stringContaining("letter.md.about.yaml: it is not a list of") as string });
    await expect(documents.set({ name: "letter.md", for: "x" })).rejects.toThrow("cannot be used");
  });
});

describe("a document that is added", () => {
  it("is there at once with its answers, never over another, and once for the same words", async () => {
    const add = (name: string, text: string, more = {}): ReturnType<Documents["add"]> => documents.add({ name, content: { bytes: Buffer.from(text) }, ...more });
    expect(await add("letter.md", LETTER, { for: "Nora", writtenAt: OLD.toISOString() })).toMatchObject({ ok: true, document: { name: "letter.md", state: "waiting", for: "Nora", writtenAt: OLD.toISOString() } });
    expect(await add("letter.md", "Another one.")).toMatchObject({ ok: true, document: { name: "letter 2.md", state: "waiting" } });
    expect(await add("same.txt", LETTER, { situation: "a quiz" })).toMatchObject({ ok: true, already: true, document: { name: "letter.md", for: "Nora", situation: "a quiz" } });
    expect((await readdir(join(root, "documents"))).sort()).toEqual(["letter 2.md", "letter.md", "letter.md.about.yaml"]);
    expect(await readFile(join(root, ".gitignore"), "utf8")).toContain("/documents/\n");
  });

  it("is copied from a path with its own time, and refused with the reason", async () => {
    const outside = join(root, "note.md");
    await writeFile(outside, "A note.");
    await utimes(outside, OLD, OLD);
    expect(await documents.add({ name: "note.md", content: { path: outside } })).toMatchObject({ ok: true, document: { writtenAt: OLD.toISOString() } });
    for (const [name, path, part] of [["note.md", at("note.md"), "folder already"], ["a.png", outside, "not readable yet"], ["../a.md", outside, "cannot be the name"], [".a.md", outside, "cannot be the name"], ["a.md", join(root, "gone.md"), "no such file"], ["a.md", root, "is not a file"]] as const) {
      expect(await documents.add({ name, content: { path } }), name).toEqual({ ok: false, reason: expect.stringContaining(part) as string });
    }
    expect(await readdir(join(root, "documents"))).toEqual(["note.md"]);
  });
});
