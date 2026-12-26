// A stream or a step more is a definition alone: the language stream with documents beside sessions, and one over a whole project in a run apart,
// go through the same frame as the knowledge stream, which knows nothing of them.

import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

import { analysisDatabase, type AnalysisDatabase } from "../database.ts";
import { run as execute, rows } from "./rows.ts";
import { createAnalysisRuns, type AnalysisRuns } from "./runs.ts";
import type { SourceDef, StreamDef } from "./streams.ts";

let folder: string;
let database: AnalysisDatabase;
let runs: AnalysisRuns;
beforeEach(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), "pa-streams-")));
  database = analysisDatabase(folder);
  runs = createAnalysisRuns({ database, streams: [language, work], spentOnWork: () => Promise.resolve(new Map()), skillPath: () => null, now: () => new Date("2026-11-21T00:00:00.000Z"), log: () => undefined });
});
afterEach(async () => {
  runs.stop();
  await rm(folder, { recursive: true, force: true });
});

const source = (kind: SourceDef["kind"], ids: string[], readyAt: string | null = "2026-11-20T00:00:00.000Z"): SourceDef => ({
  kind,
  candidates: () => Promise.resolve(ids.map((id) => ({ id, version: "1", readyAt }))),
  ask: (id) => Promise.resolve(ids.includes(id) ? null : "there is none"),
  text: (id, _stream, from) => Promise.resolve({ rules: 1, through: 20, pieces: [[1, 10], [11, 20]].flatMap(([a = 0, b = 0]) => (b <= from ? [] : [{ from: a, through: b, tokens: 5, text: `${id} ${a}-${b}` }])) }),
});

const language: StreamDef = {
  stream: "language",
  sources: [source("session", ["one"]), source("document", ["letter.md"])],
  steps: [
    {
      step: "language",
      skill: "analysis-language",
      material: async (context) => ({ material: {}, files: { "text.txt": await context.text() } }),
      accept: ({ piece }, result) =>
        Promise.resolve(
          Array.isArray(result)
            ? { ok: true, value: { told: { finds: result.length }, keep: (db) => result.forEach((quote) => execute(db, "INSERT INTO language_finds (piece, source_kind, source_id, type, language, quote, finding, found_at) VALUES (?, ?, ?, 'mistake', 'en', ?, 'x', 'now')", piece.id, piece.source.kind, piece.source.id, String(quote))) } }
            : { ok: false, problems: ["the result is a list"] },
        ),
    },
  ],
  counts: () => new Map(),
};
const work: StreamDef = {
  stream: "work",
  alone: true,
  sources: [source("project", ["quizlab"], null)],
  steps: [
    { step: "look", skill: "analysis-look", material: ({ options }) => Promise.resolve({ material: { ...options }, files: {} }), accept: () => Promise.resolve({ ok: true, value: {} }) },
    { step: "suggest", skill: "analysis-suggest", material: () => Promise.resolve({ material: {}, files: {} }), accept: () => Promise.resolve({ ok: true, value: {} }) },
  ],
  counts: () => new Map(),
};

it("gives each piece of a session and of a document to the step of a stream that has only one", async () => {
  const { run, streams, waiting } = await runs.start({});
  expect([streams, waiting]).toEqual([["language"], 2]);
  const texts: string[] = [];
  for (let answer = await runs.next(run); answer.then !== "end"; answer = await runs.next(run)) {
    const id = answer.assignment?.work ?? 0;
    texts.push((await runs.work(id)).files["text.txt"] ?? "");
    expect(await runs.handIn({ work: id, result: "no" })).toEqual({ ok: false, problems: ["the result is a list"] });
    expect(await runs.handIn({ work: id, result: ["a quote"] })).toEqual({ ok: true, told: { finds: 1 } });
  }
  expect(texts).toEqual(["one 1-10", "one 11-20", "letter.md 1-10", "letter.md 11-20"]);
  expect(database.use((db) => rows(db, "SELECT source_kind, count(*) AS n FROM language_finds GROUP BY 1"))).toEqual([{ source_kind: "document", n: 2 }, { source_kind: "session", n: 2 }]);
  expect(database.use((db) => rows(db, "SELECT source_id, state, read_through FROM progress ORDER BY 1"))).toEqual([{ source_id: "letter.md", state: "read", read_through: 20 }, { source_id: "one", state: "read", read_through: 20 }]);
});

it("runs a stream apart only when it is named, over a project, with what it is started for", async () => {
  const { run } = await runs.start({ streams: ["work"], sources: [{ kind: "project", id: "quizlab" }], options: { optimiseFor: "tokens" } });
  const { assignment } = await runs.next(run);
  expect(assignment).toMatchObject({ stream: "work", step: "look", skill: "analysis-look", source: { kind: "project", id: "quizlab" } });
  expect(await runs.work(assignment?.work ?? 0)).toMatchObject({ options: { optimiseFor: "tokens" }, material: { optimiseFor: "tokens" } });
  await runs.handIn({ work: assignment?.work ?? 0, result: {} });
  expect((await runs.next(run)).assignment).toMatchObject({ step: "suggest", piece: { part: 1 } });
  await expect(runs.start({ streams: ["knowledge"] })).rejects.toThrow("The app has no steps for the stream knowledge; it has language, work");
});
