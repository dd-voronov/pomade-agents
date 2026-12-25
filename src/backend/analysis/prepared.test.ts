// The text the streams read: where it is cut, what each stream takes, and that a session that went on keeps the text it had.

import { describe, expect, it } from "vitest";

import { STREAMS, type Piece } from "../../shared/analysis.ts";
import { linesOf } from "./lines.ts";
import { PIECE_MAX, textTokens } from "./pieces.ts";
import { prepare } from "./prepared.ts";
import { claude, inChunks, read, textOf, type Rec } from "./test-transcripts.ts";

const { typed, says, uses, result, user, compacted } = claude;

/** A text of about `tokens` tokens, in paragraphs; no two are alike. */
const long = (tokens: number, of: string): string => {
  let text = "";
  for (let i = 0; text.length < tokens * 2.5; i += 1) text += `${of} paragraph ${i}, which says something about the cards of the quiz.${i % 5 === 4 ? "\n\n" : " "}`;
  return text.trim();
};
const pieces = async (records: readonly Rec[], from = 0): Promise<Piece[]> => {
  const { reading, lines } = await read(records);
  return prepare(reading, lines, "knowledge", from);
};
const shape = (all: readonly Piece[]): unknown[] => all.map(({ number, cut, from, through }) => [number, cut, from, through]);
const clear = user("<command-name>/clear</command-name>\n<command-args></command-args>");

describe("pieces", () => {
  it("are one for a session of a usual length, compacted or not", async () => {
    expect(shape(await pieces([typed("Go"), says("Done."), ...compacted("x"), says("More.")]))).toEqual([[1, "end", 1, 5]]);
    expect(await pieces([])).toEqual([]);
  });

  it("end at compactions and /clear, short stretches joined", async () => {
    const all = await pieces([typed("Go"), says(long(40_000, "a")), ...compacted("x"), says(long(40_000, "b")), clear, says(long(30_000, "c")), ...compacted("y"), says(long(30_000, "d"))]);
    // 40,000 and 40,000 are nearer to 70,000 together than apart; the third does not fit with them.
    expect(shape(all)).toEqual([
      [1, "context", 1, 5],
      [2, "end", 6, 10],
    ]);
    expect(all[1]?.text).toMatch(/^== 2026-11-20 \(UTC\) ==\nL6 09:06 CONTEXT CLEARED by the user\n/);
    for (const { tokens, text } of all) expect(tokens).toBe(textTokens(text));
  });

  it("end before a turn when a stretch is too long, and say so", async () => {
    const turns = [1, 2, 3, 4, 5].flatMap((n) => [typed(`Turn ${n}`), says(long(32_000, `t${n}`))]);
    const all = await pieces(turns);
    expect(shape(all)).toEqual([
      [1, "turn", 1, 4],
      [2, "turn", 5, 8],
      [3, "end", 9, 10],
    ]);
    expect(all[0]?.text).toMatch(/\n-- cut here, before a turn: .*--\n$/);
    expect(all[2]?.text).not.toContain("-- cut here");
  });

  it("end inside a turn only when it is too long itself, and inside a text only when that is, and lose nothing", async () => {
    const turn = await pieces([typed("Go"), says(long(60_000, "a"), "tool_use"), says(long(60_000, "b"), "tool_use")]);
    expect(turn.map(({ cut }) => cut)).toEqual(["entry", "end"]);
    const text = long(250_000, "a");
    const all = await pieces([typed("Go"), says(text), says("Done.")]);
    expect(all.map(({ cut }) => cut)).toEqual(["text", "text", "end"]);
    for (const { tokens } of [...turn, ...all]) expect(tokens).toBeLessThanOrEqual(PIECE_MAX);
    const plain = (from: string): string => from.replace(/^(?:== .*|-- cut .*|L\d+ \(goes on\))$/gm, "").replace(/\s+/g, " ");
    expect(plain(all.map((piece) => piece.text).join("\n"))).toContain(plain(text));
    expect(all[1]?.text).toMatch(/\nL2 \(goes on\)\n [^\s]/);
  });
});

describe("a session that went on", () => {
  const before = [typed("Read the cards"), says("Let me see.", "tool_use"), uses("t1", "Read", { file_path: "/w/a.ts" }), result("t1", "x"), uses("t2", "Bash", { command: "npm test" })];
  const after = [result("t2", "ok"), uses("t3", "Read", { file_path: "/w/b.ts" }), result("t3", "y"), says("All fine."), typed("Thanks")];

  it.each(STREAMS)("keeps its text for %s, marked as read, and what is new follows", async (stream) => {
    const old = await read(before);
    const grown = await read([...before, ...after]);
    const [read1, ...rest] = prepare(grown.reading, grown.lines, stream, old.lines);
    const [was] = prepare(old.reading, old.lines, stream);
    expect(read1).toEqual({ ...was, read: true });
    expect(rest.map((piece) => [piece.read, piece.from, piece.through])).toEqual([[false, 6, 10]]);
    expect(rest[0]?.text).toContain("AGENT: All fine.");
    // The same again.
    expect(prepare(grown.reading, grown.lines, stream, old.lines)).toEqual([read1, ...rest]);
  });

  it("keeps the pieces of a long one, wherever it was read to", async () => {
    const records = Array.from({ length: 12 }, (_, n) => [typed(`Turn ${n}`), says(long(20_000 + n * 3000, `t${n}`)), ...(n % 5 === 4 ? compacted("4. Errors and fixes:\n  one") : [])]).flat();
    const whole = await read(records);
    for (const at of [1, 7, 12, 20, records.length]) {
      const old = await read(records.slice(0, at));
      const now = prepare(whole.reading, whole.lines, "knowledge", at);
      expect(now.filter((piece) => piece.read).map(({ text }) => text), `read to ${at}`).toEqual(prepare(old.reading, old.lines, "knowledge").map(({ text }) => text));
      expect(now.every(({ tokens }) => tokens <= PIECE_MAX)).toBe(true);
    }
  });

  it("has nothing new when nothing was said since", async () => {
    const { reading, lines } = await read([...before, { type: "file-history-snapshot" }]);
    expect(prepare(reading, lines, "knowledge", before.length).map((piece) => piece.read)).toEqual([true]);
  });

  it("marks what a fork copied from another session as read", async () => {
    const all = await pieces([typed("Old", { forkedFrom: { sessionId: "x" } }), typed("New")]);
    expect(all.map((piece) => [piece.read, piece.text.includes("USER: New")])).toEqual([[true, false], [false, true]]);
  });
});

describe("the streams", () => {
  const records = [
    typed("Fix the import"),
    says("I look at it.", "tool_use"),
    uses("t1", "Bash", { command: "npm test" }),
    { ...result("t1", "Exit code 1", { error: true }), timestamp: "2026-11-20T09:07:30.000Z" },
    { ...says("Fixed."), timestamp: "2026-11-20T09:08:00.000Z" },
    { ...typed("Good"), timestamp: "2026-11-20T10:20:00.000Z" },
  ];

  it("knowledge has everything", async () => {
    expect(await textOf(records)).toBe(
      ["== 2026-11-20 (UTC) ==", "L1 09:01 USER: Fix the import", "L2 09:02 AGENT (while working): I look at it.", "L3 09:03 AGENT did: ran 1 command: npm test", "L4 09:07 FAILED Bash: npm test: Exit code 1", "L5 09:08 AGENT: Fixed.", "L6 10:20 USER: Good", ""].join("\n"),
    );
  });

  it("language has what the user and the agent said, and only a line for an app's text", async () => {
    expect(await textOf(records, "language")).toBe(["== 2026-11-20 (UTC) ==", "L1 09:01 USER: Fix the import", "L2 09:02 AGENT (while working): I look at it.", "L5 09:08 AGENT: Fixed.", "L6 10:20 USER: Good", ""].join("\n"));
    const job = await textOf([typed("Collect the vacancies")], "language", { startedBy: { runnerJob: "Morning", app: null } });
    expect(job).toContain('APP Runner job "Morning": (a text of an app, 21 characters)');
  });

  it("work has everything with seconds, waits and how long tools took", async () => {
    const text = await textOf(records, "work");
    expect(text).toContain("L3 09:03:00 [took 5 min] AGENT did: ran 1 command: npm test");
    expect(text).toContain("L6 10:20:00 [after 1 h 12 min] USER: Good");
  });

  it("names the day whenever it changes", async () => {
    const text = await textOf([typed("One"), typed("Two", { timestamp: "2026-11-21T00:00:01.000Z" })]);
    expect(text.match(/^== .* ==$/gm)).toEqual(["== 2026-11-20 (UTC) ==", "== 2026-11-21 (UTC) =="]);
  });
});

describe("linesOf", () => {
  it("gives whole lines whatever the chunks, and leaves out one still being written", async () => {
    const text = "один\n\nthree 🙂\nfour";
    for (const size of [1, 3, 100]) {
      const lines = [];
      for await (const line of linesOf(inChunks(text, size))) lines.push(line);
      expect(lines).toEqual([{ line: 1, text: "один" }, { line: 2, text: "" }, { line: 3, text: "three 🙂" }]);
    }
  });
});
