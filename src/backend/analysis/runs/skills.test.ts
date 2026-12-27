// The skills of the steps against the steps: the JSON each shows is taken as it stands, and each key and word it names is one there is.

import { readFileSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { JsonValue } from "pomade-kit/protocol";
import { afterEach, beforeEach, expect, it } from "vitest";

import { LANGUAGE_TYPES } from "../../../shared/language.ts";
import { STRENGTHS } from "../../../shared/suggestions.ts";
import { VERDICTS } from "../../../shared/graph-page.ts";
import { ENTITY_TYPES, SIGNAL_TYPES } from "../graph/shape.ts";
import { EDGES, NODES, edge, putGraph, signal } from "../graph/test-rig.ts";
import { claude, minute, type Rec } from "../test-transcripts.ts";
import { FIND_KEYS } from "./language.ts";
import { ID, OTHER, doAll, given, openRig, session, type Rig } from "./test-rig.ts";

const skill = (name: string): string => readFileSync(new URL(`../../../../public/skills/analysis-${name}/SKILL.md`, import.meta.url), "utf8");
/** The result a skill shows. */
const shown = (name: string): JsonValue => JSON.parse(/```json\n([\s\S]*?)```/.exec(skill(name))?.[1] ?? "") as JsonValue;
/** The words a skill puts in code marks where it says what is in the material. */
const named = (name: string): string[] => [...(/## 1\. Get the work([\s\S]*?)\n## 2/.exec(skill(name))?.[1] ?? "").matchAll(/`([a-z][A-Za-z_]+)`/g)].map(([, word]) => word ?? "");
/** The words in the first column of the table with this header. */
const column = (name: string, header: string): string[] => (skill(name).split(`\n| ${header} |`)[1]?.split("\n\n")[0]?.split("\n").slice(2) ?? []).map((row) => /^\| `?([a-z]+)`?/.exec(row)?.[1] ?? "");

function keysOf(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const one of value) keysOf(one, keys);
  else if (typeof value === "object" && value !== null) for (const [key, inner] of Object.entries(value)) keysOf(inner, keys.add(key));
  return keys;
}

const find = (id: string, text: string, more: object = {}): { id: string } & Record<string, unknown> => ({ id, type: "fact", text, confidence: "high", about: ["quizlab"], quote: "one local file, no cloud", ...more });
const FINDS = [
  find("s1", "QuizLab keeps its cards in one local file.", { why: "It has to work on a train.", refused: ["a cloud database"], once: true }),
  find("s2", "QuizLab is released on Tuesdays.", { projects: ["quizlab"] }),
  find("s3", "The colours of QuizLab come from one table."),
  find("s4", "The phone version of QuizLab has no menu."),
  find("s5", "Nobody answers mails on a weekend."),
  find("s6", "QuizLab uses CardSync to send decks.", { about: ["cardsync"] }),
];
const ENTITIES = [{ id: "cardsync", name: "CardSync", type: "tool" }];

let root: string;
let rig: Rig;
let run: number;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-skill-steps-")));
  rig = openRig(root);
  const known = ["sig-000040", "sig-000077", "sig-000123"].map((id, i) => signal(id, ["QuizLab is released on Fridays.", "The web version of QuizLab has a menu.", "The cards of QuizLab are in one local file."][i] ?? "", { said: "2026-08-20", projects: ["quizlab"] }));
  await putGraph(rig.graphFolder, [...NODES, ...known], [...EDGES, ...known.flatMap((node) => ["extracted_from", "about"].map((rel) => edge((node as { id: string }).id, rel, rel === "about" ? "quizlab" : "11111111-0000-4000-8000-000000000001")))]);
  await rig.put(ID, [claude.typed("We take one local file, no cloud database, because it has to work on a train."), claude.says("Then one local file it is.")]);
  ({ run } = await rig.service.start({ sources: [session(ID)] }));
});
afterEach(async () => {
  rig.service.stop();
  rig.graph.stop();
  await rm(root, { recursive: true, force: true });
});

/** Get the next step, and what it is told. */
const next = async (step: string): Promise<{ work: number; keys: Set<string> }> => {
  const { work, step: got } = await given(rig.service, run);
  expect(got).toBe(step);
  const { material, files } = await rig.service.work(work);
  return { work, keys: keysOf({ material, files }) };
};
const handIn = async (work: number, result: unknown): Promise<void> => expect(await rig.service.handIn({ work, result: result as JsonValue })).toEqual(expect.objectContaining({ ok: true }));

it("extract", async () => {
  const { work, keys } = await next("extract");
  for (const word of named("extract")) expect([...keys, "did", "true", "version", "confidence", "med"], word).toContain(word);
  expect(column("extract", "`type`").sort()).toEqual([...SIGNAL_TYPES].sort());
  for (const type of ENTITY_TYPES) expect(skill("extract")).toContain(`\`${type}\``);
  await handIn(work, shown("extract"));
});

it("review", async () => {
  await handIn((await next("extract")).work, { finds: FINDS.slice(0, 4), entities: ENTITIES });
  const { work, keys } = await next("review");
  for (const word of named("review")) expect([...keys, "nearest", "findings"], word).toContain(word);
  await handIn(work, shown("review"));
});

it("the reviewer sees the known pieces most like each find, and one it is reminded of must be answered", async () => {
  await handIn((await next("extract")).work, { finds: [find("s1", "Cards go into one local file."), find("s2", "On weekends nobody is there, so it ships early in the week.")] });
  const { work } = await given(rig.service, run);
  const { finds, signals } = (await rig.service.work(work)).material as unknown as { finds: { similar: { id: string }[] }[]; signals: Record<string, { value: string }> };
  expect(finds[0]?.similar.map(({ id }) => id)).toContain("sig-000123");
  expect(signals["sig-000123"]?.value).toBe("The cards of QuizLab are in one local file.");
  expect(finds.map(({ similar }) => similar.length)).toEqual([5, 5]);
  expect(Object.keys(signals).sort()).toEqual([...new Set(finds.flatMap(({ similar }) => similar.map(({ id }) => id)))].sort());
  await handIn(work, { decisions: [{ find: "s1", decision: "drop", reason: "It is no use" }, { find: "s2", decision: "keep", changed: { resembles: "sig-000040" } }] });
  const merge = await given(rig.service, run);
  expect((await rig.service.work(merge.work)).material.finds).toMatchObject([{ mustAnswer: expect.stringContaining("it was marked as resembling sig-000040") as string }]);
  expect(await rig.service.handIn({ work: merge.work, result: { verdicts: [] } })).toMatchObject({ ok: false });
});

it("merge", async () => {
  await handIn((await next("extract")).work, { finds: FINDS, entities: ENTITIES });
  await handIn((await next("review")).work, { decisions: FINDS.map(({ id }) => ({ find: id, decision: "keep" })) });
  const { work, keys } = await next("merge");
  for (const word of named("merge")) expect([...keys, "nearest", "null"], word).toContain(word);
  expect(column("merge", "Verdict")).toEqual(["none", ...VERDICTS.filter((verdict) => verdict !== "new")]);
  await handIn(work, shown("merge"));
  expect((await rig.service.results(session(ID))).knowledge.map(({ verdict }) => verdict)).toEqual(["repeat", "replaces", "new", "new", "new", "new"]);
});

it("work", async () => {
  const session = "0c085000-0000-4000-8000-0000000000a1";
  const { typed, says, uses, result } = claude;
  const work = async (): Promise<{ work: number; keys: Set<string> }> => {
    ({ run } = await rig.service.start({ streams: ["work"], options: { optimiseFor: "speed" } }));
    return next("suggest");
  };
  const readFirst = async (): Promise<void> => {
    const { run: its } = await rig.service.start({ streams: ["knowledge"] });
    await doAll(rig.service, its, { extract: { finds: [] } });
    rig.service.end(its);
  };
  rig.service.end(run);
  // The suggestion and the note of an earlier run that the example adds to.
  await rig.put(OTHER, [typed("Mend the list of the cards, please."), uses("t1", "Bash", { command: "npm test" }), { ...result("t1", "ok"), timestamp: minute(9) }]);
  await readFirst();
  const proof = [{ session: OTHER, number: "testMin", value: 7 }];
  await handIn((await work()).work, { suggestions: [{ title: "Say how long it takes", text: "Tell the user in one line how long a command will hold them up.", why: "Nobody knew.", for: "project", strength: "fair", proof }], notes: [{ text: "One helper did the work of three.", for: "project", proof }] });
  rig.service.end(run);
  const helper = { ...(says("Looked.").message as Rec), id: "msg_sub", usage: { input_tokens: 0, output_tokens: 100_000 } };
  await rig.put(
    session,
    [typed("Mend the menu."), says("I will run the tests."), typed("Fine, but only the tests you need, please."), says("All of them, to be sure."), uses("t1", "Bash", { command: "npm test" }), { ...result("t1", "ok"), timestamp: minute(17) }, uses("t2", "Agent", { description: "Look", prompt: "Look at the menu" }), result("t2", "Fine.", { result: { agentId: "a1" } })],
    { subAgents: { a1: [typed("Look at the menu"), { type: "assistant", timestamp: minute(20), message: helper }] } },
  );
  await readFirst();
  const rule = signal("sig-000200", "The user wants only the tests that are needed.", { signal_type: "preference", why: "The whole suite holds them up.", refused: ["the whole suite after every change"], once: true });
  await putGraph(rig.graphFolder, [...NODES, { id: session, class: "entity", entity_type: "session", name: "Session" }, rule], [...EDGES, edge("sig-000200", "extracted_from", session), edge("sig-000200", "about", "quizlab")]);
  const { work: id, keys } = await work();
  for (const word of named("work").filter((one) => !["speed", "effort", "tokens", "null"].includes(one))) expect([...keys, "material", "noNumbers", "refused", "state"], word).toContain(word);
  expect(column("work", "`strength`")).toEqual([...STRENGTHS]);
  await handIn(id, shown("work"));
  expect(rig.service.end(run)).toMatchObject({ suggestions: ["Run the whole test suite once, at the end"], notes: 1, added: { suggestions: 1, notes: 1 } });
});

it("language", async () => {
  const { typed, says } = claude;
  const letter = "I hope this message finds you well, Sam. The quiz is ready for you.";
  rig.language.off = null;
  // Each line the example names holds what it says of it.
  const talk = Array.from({ length: 52 }, (_, i) => says(`Step ${i + 1}.`));
  talk[13] = typed("Make the voice slower: it depends from the size, I think, and it depends from the day.");
  talk[29] = says(letter);
  talk[30] = typed("Hi Sam, short one: the quiz is ready for you.");
  talk[51] = typed('<pasted_content id="1">\nDear Mr. Lang, the heating is broken.\n</pasted_content id="1">');
  await rig.put(OTHER, talk);
  const { run: its } = await rig.service.start({ streams: ["language"], sources: [session(OTHER)] });
  const { work } = await given(rig.service, its);
  const { material, files } = await rig.service.work(work);
  const keys = keysOf({ material, files });
  for (const word of named("language").filter((one) => !["document", "for", "situation", "drafts", "chosen"].includes(one))) expect([...keys], word).toContain(word);
  for (const type of LANGUAGE_TYPES) expect(skill("language")).toContain(`| \`${type}\` |`);
  for (const key of FIND_KEYS) expect(skill("language")).toContain(`"${key}": `);
  await handIn(work, shown("language"));
});

it("run", async () => {
  const [started, given] = [await rig.service.start({}), await rig.service.next({ run })];
  const ended = rig.service.end(run);
  for (const word of ["run", "waiting", "skillNotes", "left", "options", "then", "assignments", "works", "step", "model", "task", "out", "read", "knowledge", "new", "repeat", "replaces", "contradictions", "language", "suggestions", "notes", "added", "failed", "reason"]) {
    expect(skill("run")).toMatch(new RegExp(`\`<?${word}>?\``));
    expect([...keysOf([started, given, { ...ended, failed: [{ reason: "" }] }])]).toContain(word);
  }
  expect(column("run", "`then`")).toEqual(["do", "wait", "end"]);
  expect(given.assignments).toMatchObject([{ skillPath: "/skills/analysis-extract/SKILL.md", model: "opus" }]);
});
