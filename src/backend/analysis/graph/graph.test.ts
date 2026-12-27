import { spawn, type ChildProcess } from "node:child_process";
import { appendFile, chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readFolder, writeChange } from "./folder.ts";
import { INDEX_FILE, openKnowledgeGraph, type KnowledgeGraph, type Written } from "./graph.ts";
import { lockGraph } from "./lock.ts";
import { lineFor } from "./shape.ts";
import { EDGES, NODES, OLD_SESSION, SESSION, edge, find, nameOf, piece, putGraph, signal, textOf, textsIn } from "./test-rig.ts";

let root: string;
let folder: string;
let stateDir: string;
let graph: KnowledgeGraph;

const open = (path = folder, waitMs = 300): KnowledgeGraph => openKnowledgeGraph({ folder: () => ({ ok: true, path }), workspace: join(root, "ws"), stateDir, waitMs });
const written = async (handIn: unknown, on = graph): Promise<Written> => {
  const answer = await on.write(handIn);
  if (!answer.ok) throw new Error(answer.problems.join("\n"));
  return answer.value;
};
const problemsOf = async (handIn: unknown): Promise<string[]> => {
  const answer = await graph.write(handIn);
  return answer.ok ? [] : answer.problems;
};
const linesOf = (text: string): string[] => text.trimEnd().split("\n");
const parsed = (line: string | undefined): Record<string, unknown> => JSON.parse(line ?? "null") as Record<string, unknown>;

const READ_ALOUD = "Questions should be read aloud before Nora sees the answers of a quiz.";
const FOREIGN = "The lamp in the hall turns green when a delivery arrives.";

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-graph-")));
  folder = join(root, "ws/graph");
  stateDir = join(root, "state");
  graph = open();
});
afterEach(async () => {
  graph.stop();
  await rm(root, { recursive: true, force: true });
});

describe("the folder", () => {
  const FIRST = { pieces: [piece([find("s1", FOREIGN)], { entities: [{ id: "quizlab", name: "QuizLab", type: "app", note: "a quiz app" }] })] };

  it.each(["missing", "empty"])("starts a new graph in one that is %s, with the first thing written", async (kind) => {
    if (kind === "empty") {
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, ".DS_Store"), "x");
    }
    expect(await graph.state()).toEqual({ state: "new", counts: { signals: 0, entities: 0, links: 0 } });
    expect(await graph.similar(FIRST.pieces)).toMatchObject({ ok: true, value: { finds: [{ find: nameOf("s1"), mustAnswer: null, similar: [] }] } });
    expect(await graph.write(FIRST, { dryRun: true })).toMatchObject({ ok: true, value: { wrote: false, after: { signals: 1, entities: 2 } } });
    expect(await problemsOf({ pieces: [piece([find("s1", FOREIGN)])] })).toHaveLength(1);
    expect(kind === "empty" ? await readdir(folder) : await stat(folder).catch(() => [".DS_Store"])).toEqual([".DS_Store"]);

    expect(await written(FIRST)).toMatchObject({ wrote: true, finds: [{ outcome: "added", signal: "sig-000001" }], entities: ["quizlab"], sessions: [SESSION] });
    expect((await readdir(folder)).filter((name) => !name.startsWith("."))).toEqual(["edges.jsonl", "graph.json", "nodes.jsonl"]);
    expect(await readFile(join(folder, "graph.json"), "utf8")).toBe('{"shape": 1}\n'.replace(": ", ":"));
    const { nodes, edges } = await textsIn(folder);
    expect(linesOf(nodes).map(parsed)).toEqual([
      { id: "quizlab", class: "entity", entity_type: "app", name: "QuizLab", note: "a quiz app" },
      { id: SESSION, class: "entity", entity_type: "session", name: "Session 22222222 (quizlab, 2026-12-20)", agent: "claude", source_pipeline: "pomade-agents", date: "2026-12-20" },
      { id: "sig-000001", class: "signal", signal_type: "fact", value: FOREIGN, confidence: "high", recurrence: 1, sources: [nameOf("s1")], status: "active", vault_ref: null },
    ]);
    expect(edges).toBe(textOf([edge("sig-000001", "extracted_from", SESSION), edge("sig-000001", "about", "quizlab")]));
    expect(await open().state()).toEqual({ state: "ready", counts: { signals: 1, entities: 2, links: 2 } });
  });

  it("starts none outside the workspace where even the folder around it is missing", async () => {
    expect(await graph.stateOf(join(root, "disk/graph"))).toEqual({ state: "refused", problem: `There is no folder ${join(root, "disk")} to start a new graph in.` });
    expect(await graph.stateOf(join(root, "graph"))).toMatchObject({ state: "new" });
  });

  it("is refused with the reason and left as it is when it does not match", async () => {
    const cases: [string, Record<string, string>, RegExp][] = [
      ["other", { "letter.txt": "hi" }, /There is no graph in it, and it is not empty \(it holds letter\.txt\)/],
      ["half", { "nodes.jsonl": textOf(NODES) }, /It has no edges\.jsonl/],
      ["torn", { "nodes.jsonl": `${textOf(NODES)}{"id": "sig-0`, "edges.jsonl": textOf(EDGES) }, /nodes\.jsonl line 8: it is not a JSON object/],
      ["later", { "nodes.jsonl": textOf(NODES), "edges.jsonl": textOf(EDGES), "graph.json": '{"shape": 2}' }, /version 2 of the shape/],
    ];
    for (const [name, files, problem] of cases) {
      const path = join(root, "ws", name);
      await mkdir(path, { recursive: true });
      for (const [file, text] of Object.entries(files)) await writeFile(join(path, file), text);
      const other = open(path);
      expect(await other.state()).toEqual({ state: "refused", problem: expect.stringMatching(problem) as string });
      await expect(other.write({ pieces: [piece([find("s1", FOREIGN)])] })).rejects.toThrow(problem);
      await expect(other.similar([piece([find("s1", FOREIGN)])])).rejects.toThrow(problem);
      expect((await readdir(path)).sort()).toEqual(Object.keys(files).sort());
      for (const [file, text] of Object.entries(files)) expect(await readFile(join(path, file), "utf8")).toBe(text);
      other.stop();
    }
    await writeFile(join(root, "ws/file"), "x");
    expect(await graph.stateOf(join(root, "ws/file"))).toEqual({ state: "refused", problem: "It is not a folder." });
    await putGraph(join(root, "ws/latin"));
    await writeFile(join(root, "ws/latin/nodes.jsonl"), Buffer.from([0x7b, 0xe9, 0x7d]));
    expect(await graph.stateOf(join(root, "ws/latin"))).toEqual({ state: "refused", problem: "nodes.jsonl: it is not text in UTF-8." });
    await rm(join(root, "ws/latin/nodes.jsonl"));
    await putGraph(folder);
    await symlink(join(folder, "nodes.jsonl"), join(root, "ws/latin/nodes.jsonl"));
    expect(await graph.stateOf(join(root, "ws/latin"))).toEqual({ state: "refused", problem: "nodes.jsonl: it is not a plain file." });
  });

  it("is read again when it is changed by hand while the app runs", async () => {
    await putGraph(folder);
    expect(await graph.state()).toMatchObject({ state: "ready", counts: { signals: 4 } });
    await putGraph(folder, [...NODES, signal("sig-000009", "Added by hand: the bell rings.")], [...EDGES, edge("sig-000009", "about", "nora"), edge("sig-000009", "extracted_from", OLD_SESSION)]);
    expect(await graph.state()).toMatchObject({ counts: { signals: 5 } });
    expect(await graph.similar([piece([find("s1", "added by hand: the bell rings")])])).toMatchObject({ value: { finds: [{ exact: "sig-000009" }] } });
    expect(await written({ pieces: [piece([find("s1", FOREIGN)])] })).toMatchObject({ finds: [{ signal: "sig-000010" }] });
    await appendFile(join(folder, "edges.jsonl"), "oops\n");
    expect(await graph.state()).toMatchObject({ state: "refused", problem: expect.stringMatching(/edges\.jsonl line \d+: it is not a JSON object/) as string });
    const { edges } = await textsIn(folder);
    await writeFile(join(folder, "edges.jsonl"), edges.replace("oops\n", ""));
    expect(await graph.state()).toMatchObject({ state: "ready", counts: { signals: 6 } });
  });
});

describe("a write", () => {
  beforeEach(() => putGraph(folder));

  it("does what each verdict says, and leaves every other line and file as it was", async () => {
    await writeFile(join(folder, "entity-registry.md"), "| id |\n");
    // As a hand left it: other spacing, no line break at the end.
    const before = { nodes: textOf(NODES).trimEnd().replace('{"id": "nora", ', '{ "id":"nora", '), edges: textOf(EDGES) };
    await writeFile(join(folder, "nodes.jsonl"), before.nodes);
    await chmod(join(folder, "nodes.jsonl"), 0o600);
    const result = await written({
      pieces: [
        piece(
          [
            find("s1", FOREIGN, { said: "2026-12-20", quote: "green, please", projects: ["quizlab"], type: "remark", confidence: "medium", vaultRef: "notes.md" }),
            find("s2", READ_ALOUD),
            find("s3", "The questions of QuizLab are kept in Postgres now.", { involves: ["nora"] }),
            find("s4", "QuizLab is released on Mondays."),
            find("s5", "Lamps turn green in the hall."),
          ],
          { entities: [{ id: "hall", name: "The hall", type: "place" }, { id: "attic", name: "The attic", type: "place" }] },
        ),
      ],
      verdicts: [
        { find: nameOf("s1"), verdict: "new", about: ["hall"], involves: ["nora"], supports: ["sig-000005"] },
        { find: nameOf("s2"), verdict: "repeat", target: "sig-000001" },
        { find: nameOf("s3"), verdict: "replaces", target: "sig-000002" },
        { find: nameOf("s4"), verdict: "contradicts", target: "sig-000003" },
        { find: nameOf("s5"), verdict: "repeat", target: nameOf("s1") },
      ],
      links: [{ from: "hall", to: "quizlab", rel: "part_of", evidence: nameOf("s5") }],
    });
    expect(result).toEqual({
      finds: [
        { find: nameOf("s1"), outcome: "added", signal: "sig-000006" },
        { find: nameOf("s2"), outcome: "repeated", signal: "sig-000001" },
        { find: nameOf("s3"), outcome: "added", signal: "sig-000007", replaces: "sig-000002" },
        { find: nameOf("s4"), outcome: "added", signal: "sig-000008", contradicts: "sig-000003" },
        { find: nameOf("s5"), outcome: "repeated", signal: "sig-000006" },
      ],
      entities: ["hall"],
      sessions: [SESSION],
      links: 1,
      unused: ["attic"],
      wrote: true,
      before: { signals: 4, entities: 3, links: 10 },
      after: { signals: 7, entities: 5, links: 23 },
    });

    const after = await textsIn(folder);
    const nodes = linesOf(after.nodes);
    const old = linesOf(before.nodes);
    expect(nodes.slice(0, old.length).flatMap((line, at) => (line === old[at] ? [] : [at]))).toEqual([3, 4]);
    expect(nodes[3]).toBe(lineFor({ ...NODES[3], recurrence: 2, sources: ["11111111:s1", nameOf("s2")] }));
    expect(nodes[4]).toBe(lineFor({ ...NODES[4], status: "superseded" }));
    expect(parsed(nodes.find((line) => line.includes('"id": "sig-000006"')))).toEqual({
      id: "sig-000006",
      class: "signal",
      signal_type: "remark",
      value: FOREIGN,
      confidence: "med",
      recurrence: 2,
      sources: [nameOf("s1"), nameOf("s5")],
      status: "active",
      vault_ref: "notes.md",
      said: "2026-12-20",
      quote: "green, please",
      projects: ["quizlab"],
    });
    expect(after.edges.startsWith(before.edges)).toBe(true);
    expect(after.edges.slice(before.edges.length)).toBe(
      textOf([
        edge("sig-000006", "extracted_from", SESSION),
        edge("sig-000006", "about", "hall"),
        edge("sig-000006", "involves", "nora"),
        edge("sig-000006", "supports", "sig-000005"),
        edge("sig-000007", "extracted_from", SESSION),
        edge("sig-000007", "about", "quizlab"),
        edge("sig-000007", "involves", "nora"),
        edge("sig-000007", "supersedes", "sig-000002"),
        edge("sig-000008", "extracted_from", SESSION),
        edge("sig-000008", "about", "quizlab"),
        edge("sig-000008", "contradicts", "sig-000003"),
        edge("sig-000001", "extracted_from", SESSION),
        edge("hall", "part_of", "quizlab", "sig-000006"),
      ]),
    );
    expect((await stat(join(folder, "nodes.jsonl"))).mode & 0o777).toBe(0o600);
    // A graph that names no version is not given one.
    expect((await readdir(folder)).sort()).toEqual([".index", "edges.jsonl", "entity-registry.md", "nodes.jsonl"]);
    expect(await readFile(join(folder, "entity-registry.md"), "utf8")).toBe("| id |\n");
    expect(await readdir(join(folder, ".index"))).toEqual(["merge.lock"]);
  });

  it("does nothing the second time, whatever became of the graph in between", async () => {
    const handIn = {
      pieces: [piece([find("s1", FOREIGN, { about: ["hall"] }), find("s2", READ_ALOUD)], { entities: [{ id: "hall", name: "The hall", type: "place" }] })],
      verdicts: [{ find: nameOf("s2"), verdict: "repeat", target: "sig-000001" }],
      links: [{ from: "hall", to: "quizlab", rel: "part_of", evidence: nameOf("s1") }],
    };
    await written(handIn);
    const [first, stats] = [await textsIn(folder), await stat(join(folder, "nodes.jsonl"))];
    expect(await written(handIn)).toMatchObject({ wrote: false, finds: [{ outcome: "already", signal: "sig-000006" }, { outcome: "already", signal: "sig-000001" }], entities: [], sessions: [], links: 0, unused: [] });
    expect(await textsIn(folder)).toEqual(first);
    expect((await stat(join(folder, "nodes.jsonl"))).mtimeMs).toBe(stats.mtimeMs);
    expect(await graph.similar(handIn.pieces)).toMatchObject({ value: { finds: [{ already: "sig-000006", mustAnswer: null, similar: [] }, { already: "sig-000001" }] } });

    // The entity renamed, another session with the same eight characters: the finds are still known.
    await writeFile(join(folder, "nodes.jsonl"), first.nodes.replace('"The hall"', '"The lobby"'));
    const twin = { id: "22222222-1111-4000-8000-000000000003", agent: "codex", date: "2026-12-21" };
    expect(await written({ pieces: [piece([find("s1", "Cards are blue on Sundays, say the twins.")], { session: twin })] })).toMatchObject({ finds: [{ find: "22222222-1111-s01:s1", outcome: "added" }] });
    expect(await written(handIn)).toMatchObject({ wrote: false });
    // The same name with other words: told, not written.
    expect(await written({ pieces: [piece([find("s1", "Something else.")])] })).toMatchObject({ wrote: false, finds: [{ outcome: "already", differs: true }] });
  });

  it("asks for a verdict on a find much like something known, and takes a reason for new", async () => {
    const pieces = [piece([find("s1", "QuizLab keeps its questions in one SQLite file beside the settings!"), find("s2", READ_ALOUD), find("s3", FOREIGN, { resembles: "sig-000005" }), find("s4", "In the hall the lamp turns green when a delivery arrives.")])];
    const problems = await problemsOf({ pieces });
    expect(problems).toEqual([
      expect.stringMatching(/^22222222-s01:s1 needs a verdict: it says the same as sig-000002, “QuizLab keeps/),
      expect.stringMatching(/^22222222-s01:s2 needs a verdict: it is much like sig-000001, “Nora wants.*Compare the two and answer repeat, replaces or contradicts with that target, or new with a reason$/),
      expect.stringMatching(/s3 needs a verdict: it was marked as resembling sig-000005/),
      expect.stringMatching(/s4 needs a verdict: it is much like the find 22222222-s01:s3/),
    ]);
    const { value } = (await graph.similar(pieces)) as { value: { finds: { mustAnswer: string | null }[]; signals: Record<string, unknown> } };
    expect(value.finds.map(({ mustAnswer }) => mustAnswer !== null)).toEqual([true, true, true, true]);
    expect(value.signals["sig-000001"]).toEqual({ signal_type: "fact", value: expect.any(String) as string, status: "active", recurrence: 1, entities: ["quizlab", "nora"] });
    // New without a reason is no answer.
    expect(await problemsOf({ pieces, verdicts: ["s1", "s2", "s3", "s4"].map((id) => ({ find: nameOf(id), verdict: "new" })) })).toEqual(problems);
    expect(await textsIn(folder)).toEqual({ nodes: textOf(NODES), edges: textOf(EDGES) });
    expect((await written({ pieces, verdicts: ["s1", "s2", "s3", "s4"].map((id) => ({ find: nameOf(id), verdict: "new", reason: "narrower" })) })).after.signals).toBe(8);
  });

  it("takes the graph's entity for one a piece offers under its id or its name, for whoever hands the piece in did not offer it", async () => {
    const offers = [
      { id: "nora", name: "Nora the robot", type: "tool" },
      { id: "quiz-laboratory", name: "Quiz laboratory", type: "app" },
      { id: "hall", name: "The hall", type: "place" },
    ];
    const pieces = [
      piece(
        [
          find("s1", FOREIGN, { about: ["quiz-laboratory", "quizlab", "hall"], involves: ["nora"], projects: ["quiz-laboratory"] }),
          find("s2", "Cards are blue on Sundays.", { projects: ["quiz-laboratory"] }),
        ],
        { entities: offers },
      ),
    ];
    const links = [{ from: "quiz-laboratory", to: "hall", rel: "runs_on", evidence: nameOf("s1") }];
    const told = await written({ pieces, links, verdicts: [{ find: nameOf("s2"), verdict: "repeat", target: nameOf("s1") }] });
    expect(told).toMatchObject({ entities: ["hall"], links: 1, unused: [], finds: [{ outcome: "added" }, { outcome: "repeated" }] });
    const id = told.finds[0]?.signal ?? "";
    const { nodes, edges } = await textsIn(folder);
    expect(linesOf(nodes).map(parsed).find((node) => node.id === id)).toMatchObject({ projects: ["quizlab"], recurrence: 2 });
    const ends = linesOf(edges).map(parsed).filter(({ from, rel }) => from === id && (rel === "about" || rel === "involves"));
    expect(ends.map(({ rel, to }) => [rel, to])).toEqual([["about", "quizlab"], ["about", "hall"], ["involves", "nora"]]);
    expect(edges).toContain('"from": "quizlab", "to": "hall", "rel": "runs_on"');
    expect(nodes).not.toMatch(/robot|quiz-laboratory/);
  });

  it("says what is wrong with entities and targets, so that it can be mended", async () => {
    const at = nameOf("s1");
    const one = (more: object, rest: object = {}): Promise<string[]> => problemsOf({ pieces: [piece([find("s1", FOREIGN, more)])], ...rest });
    expect(await one({ about: ["quiz-lab"] })).toEqual([`${at} names quiz-lab, and there is no such entity; there is quizlab (QuizLab, app). Use the id of one there is, or hand it in under entities`]);
    expect(await one({ projects: ["mars"] })).toEqual([expect.stringMatching(/under projects, names mars, and there is no such entity\. Use/)]);
    expect(await one({ about: ["quiz-laboratory"] }, { entities: [{ id: "quiz-laboratory", name: "Quiz laboratory", type: "app" }] })).toEqual([expect.stringMatching(/is there already as quizlab: use that id/)]);
    expect(await one({ about: ["nora"] }, { entities: [{ id: "nora", name: "Nora the robot", type: "tool" }] })).toEqual([expect.stringMatching(/the new entity nora \(Nora the robot\) has the id of Nora \(persona\)/)]);
    // A piece's own offer of the same id does not stand in the way of the refusal.
    const robot = { id: "nora", name: "Nora the robot", type: "tool" };
    expect(await problemsOf({ pieces: [piece([find("s1", FOREIGN, { about: ["nora"] })], { entities: [robot] })], entities: [robot] })).toHaveLength(1);
    const verdict = (more: object): Promise<string[]> => one({}, { verdicts: [{ find: at, ...more }] });
    expect(await verdict({ verdict: "repeat", target: "sig-000099" })).toEqual([`${at} names sig-000099, and the graph has no such signal`]);
    expect(await verdict({ verdict: "repeat", target: "22222222-s02:s1" })).toEqual([`${at} names 22222222-s02:s1, which is none of the finds handed in`]);
    expect(await verdict({ verdict: "replaces", target: at })).toEqual([`${at} replaces itself`]);
    expect(await problemsOf({ pieces: [piece([find("s1", FOREIGN)])], verdicts: [{ find: nameOf("s7"), verdict: "new" }] })).toEqual([`verdicts[0] is on ${nameOf("s7")}, which is none of the finds handed in`]);
    expect(await one({}, { links: [{ from: "nora", to: "quizlab", rel: "about", evidence: at }] })).toEqual([expect.stringMatching(/has the rel about, which only a signal has/)]);
    expect(await one({}, { links: [{ from: "nora", to: "mars", rel: "lives_on", evidence: at }] })).toEqual([expect.stringMatching(/links\[0\] names mars/)]);

    const two = piece([find("s1", FOREIGN), find("s2", "Cards are blue on Sundays.")]);
    const ring = (kind: string): Promise<string[]> => problemsOf({ pieces: [two], verdicts: [{ find: at, verdict: kind, target: nameOf("s2") }, { find: nameOf("s2"), verdict: kind, target: at }] });
    expect((await ring("repeat"))[0]).toMatch(/leads round in a ring/);
    expect((await ring("replaces"))[0]).toMatch(/replaces what replaces it/);
    await written({ pieces: [piece([find("s1", FOREIGN)])], verdicts: [{ find: at, verdict: "replaces", target: "sig-000003" }] });
    expect(await problemsOf({ pieces: [piece([find("s1", "Cards are blue on Sundays.")], { run: 2 })], verdicts: [{ find: "22222222-s01-002:s1", verdict: "replaces", target: "sig-000003" }] })).toEqual([
      "22222222-s01-002:s1 replaces sig-000003, which is replaced already by sig-000006: compare it with that one",
    ]);
  });

  it("widens the projects a signal holds for with a repeat, where they were told", async () => {
    const run = (n: number, text: string, more: object, verdicts: object[] = []): Promise<Written> => written({ pieces: [piece([find("s1", text, more)], { run: n })], verdicts });
    const repeat = (n: number): object[] => [{ find: `22222222-s01-00${n}:s1`, verdict: "repeat", target: "sig-000006" }];
    const projects = async (): Promise<unknown> => ((await graph.node("sig-000006"))?.node as { projects?: string[] }).projects;
    await run(1, FOREIGN, { projects: ["quizlab"] });
    await run(2, FOREIGN, {}, repeat(2));
    expect(await projects()).toEqual(["quizlab"]);
    await run(3, FOREIGN, { projects: ["nora"] }, repeat(3));
    expect(await projects()).toEqual(["quizlab", "nora"]);
    await run(4, FOREIGN, { projects: [] }, repeat(4));
    expect(await projects()).toEqual([]);
    await run(5, READ_ALOUD, { projects: ["quizlab"] }, [{ find: "22222222-s01-005:s1", verdict: "repeat", target: "sig-000001" }]);
    expect((await graph.node("sig-000001"))?.node).not.toHaveProperty("projects");
  });
});

describe("the reason, what was refused and one occasion", () => {
  const CLOUD = ["a cloud database: it needs a network"];
  const run = (n: number, more: object, target?: string): Promise<Written> =>
    written({ pieces: [piece([find("s1", FOREIGN, more)], { run: n })], ...(target === undefined ? {} : { verdicts: [{ find: n === 1 ? nameOf("s1") : `22222222-s01-00${n}:s1`, verdict: "repeat", target }] }) });
  const line = async (id: string): Promise<Record<string, unknown>> => parsed(linesOf((await textsIn(folder)).nodes).find((one) => one.includes(`"id": "${id}"`)));
  beforeEach(() => putGraph(folder));

  it("are written with a find that has them, and told with a signal like another find", async () => {
    await run(1, { type: "question", why: "It has to work on a train.", refused: CLOUD, once: true });
    expect(await line("sig-000006")).toMatchObject({ signal_type: "question", value: FOREIGN, why: "It has to work on a train.", refused: CLOUD, once: true });
    const answer = await graph.similar([piece([find("s1", FOREIGN)], { run: 2 })]);
    if (!answer.ok) throw new Error(answer.problems.join());
    expect(answer.value.signals["sig-000006"]).toMatchObject({ why: "It has to work on a train.", refused: CLOUD, once: true });
    // By the text alone it must be answered, as before: its reason makes a find like nothing.
    const other = await graph.similar([piece([find("s1", "Zebras graze.", { why: "It has to work on a train." })], { run: 2 })]);
    expect(other).toMatchObject({ value: { finds: [{ mustAnswer: null, similar: [] }] } });
  });

  it("are filled in by a repeat where there is none, and stay where there is one", async () => {
    const { nodes: before } = await textsIn(folder);
    await run(1, {}, "sig-000001");
    expect(Object.keys(await line("sig-000001"))).toEqual(Object.keys(parsed(linesOf(before)[3])));
    await run(2, { refused: CLOUD }, "sig-000001");
    await run(3, { why: "Nora learns by ear.", refused: ["another thing"] }, "sig-000001");
    await run(4, { why: "Another reason.", refused: ["a third"] }, "sig-000001");
    expect(await line("sig-000001")).toMatchObject({ recurrence: 5, why: "Nora learns by ear.", refused: CLOUD });
    // An empty one is none.
    await putGraph(folder, NODES.map((node) => ("id" in node && node.id === "sig-000002" ? { ...node, why: null, refused: [] } : node)));
    await run(5, { why: "It needs no server.", refused: CLOUD }, "sig-000002");
    expect(await line("sig-000002")).toMatchObject({ why: "It needs no server.", refused: CLOUD });
  });

  it("said again without the mark of one occasion it is a rule; a rule said for one occasion stays one", async () => {
    await run(1, { once: true });
    await run(2, { once: true }, "sig-000006");
    expect(await line("sig-000006")).toMatchObject({ recurrence: 2, once: true });
    await run(3, {}, "sig-000006");
    await run(4, { once: true }, "sig-000006");
    expect(await line("sig-000006")).toMatchObject({ recurrence: 4 });
    expect(await line("sig-000006")).not.toHaveProperty("once");
  });
});

describe("a write cut short", () => {
  const added = signal("sig-000006", FOREIGN, { sources: [nameOf("s1")] });
  const lines = [edge("sig-000006", "about", "quizlab"), edge("sig-000006", "extracted_from", OLD_SESSION)];
  const leave = async (nodes: object[], edges: object[]): Promise<void> => {
    await putGraph(folder, nodes, edges);
    await mkdir(join(folder, ".index/pomade-write"), { recursive: true });
    await writeFile(join(folder, ".index/pomade-write/write.json"), JSON.stringify({ nodes: [{ id: "sig-000006", sources: [nameOf("s1")] }], edges: lines.map(lineFor) }));
  };
  const cleared = async (): Promise<void> => expect(await readdir(join(folder, ".index"))).toEqual(["merge.lock"]);

  it("before the first file did nothing, and is forgotten", async () => {
    await leave(NODES, EDGES);
    expect(await graph.state()).toMatchObject({ state: "ready", counts: { signals: 4, links: 10 } });
    await cleared();
  });

  it("before the first file, a repeat, leaves no link of it", async () => {
    await putGraph(folder);
    await mkdir(join(folder, ".index/pomade-write"), { recursive: true });
    await writeFile(join(folder, ".index/pomade-write/write.json"), JSON.stringify({ nodes: [{ id: "sig-000001", sources: ["11111111:s1", nameOf("s1")] }], edges: [lineFor(edge("sig-000001", "about", "nora"))] }));
    expect(await graph.state()).toMatchObject({ state: "ready" });
    expect(await textsIn(folder)).toEqual({ nodes: textOf(NODES), edges: textOf(EDGES) });
    await cleared();
  });

  it("between the two files is brought to its end", async () => {
    await leave([...NODES, added], EDGES);
    expect(await graph.state()).toMatchObject({ state: "ready", counts: { signals: 5, links: 12 } });
    expect((await textsIn(folder)).edges).toBe(textOf([...EDGES, ...lines]));
    await cleared();
  });

  it("is brought to its end around what someone else wrote since", async () => {
    await leave([...NODES, added], [...EDGES, edge("quizlab", "made_for", "nora", "sig-000001"), lines[0] ?? {}]);
    expect(await graph.state()).toMatchObject({ state: "ready", counts: { links: 13 } });
    await cleared();
  });

  it("loses nothing told as written, and leaves no half, while two processes write and are killed", { timeout: 60_000 }, async () => {
    const running = new Set<ChildProcess>();
    const told: string[] = [];
    const problems: string[] = [];
    const start = (session: string): ChildProcess => {
      const child = spawn(process.execPath, ["--no-warnings", join(import.meta.dirname, "killed-writing.ts"), folder, join(root, session), session], { stdio: ["ignore", "pipe", "pipe"] });
      running.add(child);
      child.on("exit", () => running.delete(child));
      child.stdout.on("data", (text: Buffer) => told.push(...text.toString("utf8").split("\n").filter((line) => line !== "")));
      child.stderr.on("data", (text: Buffer) => problems.push(text.toString("utf8")));
      return child;
    };
    const watching = open(folder, 10_000);
    try {
      await mkdir(folder, { recursive: true });
      for (let round = 0; round < 6; round += 1) {
        const children = ["aaaaaaaa-0000-4000-8000-000000000001", "bbbbbbbb-0000-4000-8000-000000000002"].map(start);
        const enough = told.length + 12;
        await vi.waitFor(() => expect(told.length, problems.join("")).toBeGreaterThan(enough), { timeout: 20_000, interval: 3 });
        for (const child of children) child.kill("SIGKILL");
        await vi.waitFor(() => expect(running.size).toBe(0));
        const state = await watching.state();
        expect(state).toMatchObject({ state: "ready" });
        const sources = linesOf((await textsIn(folder)).nodes).flatMap((line) => (parsed(line).sources as string[] | undefined) ?? []);
        expect(new Set(sources).size).toBe(sources.length);
        for (const name of told) expect(sources).toContain(name);
      }
      expect(problems).toEqual([]);
    } finally {
      for (const child of running) child.kill("SIGKILL");
      watching.stop();
    }
  });
});

describe("what the user says of signals", () => {
  const contradicting = [...EDGES, edge("sig-000003", "contradicts", "sig-000001"), edge("sig-000001", "contradicts", "sig-000003"), edge("sig-000002", "contradicts", "sig-000005")];
  const statusOf = async (id: string): Promise<unknown> => linesOf((await textsIn(folder)).nodes).map(parsed).find((node) => node.id === id)?.status;

  it("lists each pair that contradicts itself once, until one side is settled, disputed or replaced", async () => {
    await putGraph(folder, NODES, contradicting);
    const pairs = async (): Promise<string[]> => (await graph.contradictions()).map(([a, b]) => `${a.id} ${b.id}`);
    expect(await pairs()).toEqual(["sig-000003 sig-000001", "sig-000002 sig-000005"]);
    expect((await graph.contradictions())[0]?.[1]).toMatchObject({ value: expect.stringContaining("read aloud") as string, entities: [{ id: "quizlab" }, { id: "nora" }], sessions: [{ id: OLD_SESSION }] });

    const before = await textsIn(folder);
    expect(await graph.settle("sig-000001", "sig-000003")).toEqual({ ok: true, value: { wrote: true } });
    const after = await textsIn(folder);
    expect(after.edges).toBe(`${before.edges}${lineFor(edge("sig-000001", "supersedes", "sig-000003"))}\n`);
    expect(linesOf(after.nodes).filter((line, i) => line !== linesOf(before.nodes)[i])).toHaveLength(1);
    expect(await statusOf("sig-000003")).toBe("superseded");
    expect(await graph.settle("sig-000001", "sig-000003")).toEqual({ ok: true, value: { wrote: false } });
    expect(await graph.settle("sig-000003", "sig-000001")).toMatchObject({ ok: false, problems: ["sig-000003 was replaced already by sig-000001"] });
    expect(await graph.settle("sig-000001", "sig-000002")).toMatchObject({ ok: false, problems: ["sig-000001 and sig-000002 do not contradict each other"] });
    expect(await graph.settle("sig-000001", "sig-000099")).toMatchObject({ ok: false, problems: ["the graph has no signal sig-000099"] });

    expect(await graph.dispute("sig-000005", true)).toEqual({ ok: true, value: { wrote: true, status: "disputed" } });
    expect(await pairs()).toEqual([]);
  });

  it("lists a pair no more of which both hold, over later writes, until that is taken back", async () => {
    await putGraph(folder, NODES, contradicting);
    const before = await textsIn(folder);
    const pairs = async (): Promise<string[]> => (await graph.contradictions()).map(([a, b]) => `${a.id} ${b.id}`);
    expect(await graph.bothHold(["sig-000001", "sig-000003"], true)).toEqual({ ok: true, value: { wrote: true } });
    expect(await graph.bothHold(["sig-000003", "sig-000001"], true)).toEqual({ ok: true, value: { wrote: false } });
    expect(await pairs()).toEqual(["sig-000002 sig-000005"]);
    const after = await textsIn(folder);
    expect(after.nodes).toBe(before.nodes);
    expect(linesOf(after.edges).filter((line, i) => line !== linesOf(before.edges)[i])).toEqual(
      [edge("sig-000003", "contradicts", "sig-000001"), edge("sig-000001", "contradicts", "sig-000003")].map((link) => lineFor({ ...link, settled: "both_hold" })),
    );

    // A merge that repeats one of the two leaves it settled, for a reader that knows nothing of it too.
    await written({ pieces: [piece([find("s1", READ_ALOUD)])], verdicts: [{ find: nameOf("s1"), verdict: "repeat", target: "sig-000001" }] });
    const other = open();
    expect((await other.contradictions()).map(([a, b]) => [a.id, b.id])).toEqual([["sig-000002", "sig-000005"]]);
    other.stop();
    expect([await statusOf("sig-000001"), await statusOf("sig-000003")]).toEqual(["active", "active"]);

    expect(await graph.bothHold(["sig-000001", "sig-000003"], false)).toEqual({ ok: true, value: { wrote: true } });
    expect((await textsIn(folder)).edges.startsWith(before.edges)).toBe(true);
    expect(await pairs()).toHaveLength(2);
    expect(await graph.bothHold(["sig-000001", "sig-000002"], true)).toMatchObject({ ok: false, problems: ["sig-000001 and sig-000002 do not contradict each other"] });
    expect(await graph.bothHold(["sig-000001", "sig-000099"], true)).toMatchObject({ ok: false, problems: ["the graph has no signal sig-000099"] });
    // Who says later that one of them holds after all may.
    await graph.bothHold(["sig-000001", "sig-000003"], true);
    expect(await graph.settle("sig-000001", "sig-000003")).toEqual({ ok: true, value: { wrote: true } });
  });

  it("keeps a disputed signal out of what is similar, but tells of it where it would come in again", async () => {
    await putGraph(folder);
    const before = await textsIn(folder);
    await graph.dispute("sig-000001", true);
    const same = await graph.similar([piece([find("s1", READ_ALOUD), find("s2", "Nora wants every quiz question to be read aloud by the app before the answers show."), find("s3", FOREIGN)])]);
    if (!same.ok) throw new Error(same.problems.join());
    expect(same.value.finds[1]?.mustAnswer).toContain("disputed: the user marked it as wrong");
    for (const one of same.value.finds.slice(0, 2)) {
      expect(one).toMatchObject({ exact: null, disputed: [{ id: "sig-000001" }] });
      expect(one.similar.map(({ id }) => id)).not.toContain("sig-000001");
    }
    expect(same.value.finds[2]).toMatchObject({ disputed: [], mustAnswer: null });
    expect(same.value.signals["sig-000001"]).toMatchObject({ status: "disputed" });
    expect(await graph.dispute("sig-000001", true)).toMatchObject({ value: { wrote: false } });
    await graph.dispute("sig-000001", false);
    expect(await textsIn(folder)).toEqual(before);
    expect(await graph.dispute("sig-000099", true)).toMatchObject({ ok: false });
  });

  it("is brought to its end only when the node is in place, though its id and sources were there before", async () => {
    const link = lineFor(edge("sig-000001", "supersedes", "sig-000003"));
    const leave = async (nodes: object[]): Promise<void> => {
      await putGraph(folder, nodes, contradicting);
      await mkdir(join(folder, ".index/pomade-write"), { recursive: true });
      await writeFile(join(folder, ".index/pomade-write/write.json"), JSON.stringify({ nodes: [{ id: "sig-000003", sources: ["11111111:s3"], status: "superseded" }], edges: [link] }));
    };
    await leave(NODES);
    expect(await graph.contradictions()).toHaveLength(2);
    expect((await textsIn(folder)).edges).not.toContain("supersedes");
    await leave(NODES.map((node) => ("id" in node && node.id === "sig-000003" ? { ...node, status: "superseded" } : node)));
    expect(await graph.contradictions()).toHaveLength(1);
    expect((await textsIn(folder)).edges).toContain(link);
  });

  it("finds the first run over a piece the graph has no finds of", async () => {
    await putGraph(folder);
    expect(await graph.freeRun(SESSION, 1)).toBe(1);
    await written({ pieces: [piece([find("s1", FOREIGN)])] });
    expect([await graph.freeRun(SESSION, 1), await graph.freeRun(SESSION, 2), await graph.freeRun(OLD_SESSION, 1)]).toEqual([2, 1, 1]);
  });
});

describe("one writer at a time", () => {
  beforeEach(() => putGraph(folder));

  it("writes nothing over a file changed since it was read", async () => {
    const read = await readFolder(folder);
    if (!read.ok) throw new Error(read.problem);
    await appendFile(join(folder, "edges.jsonl"), "\n");
    const lock = await lockGraph(folder, 0);
    const change = { before: read.graph, changed: new Map([[0, "{}"]]), addedNodes: [], addedEdges: [], nodes: [] };
    expect(await writeChange(folder, read.stamp, change, lock)).toBe(false);
    lock.release();
    expect(await textsIn(folder)).toEqual({ nodes: textOf(NODES), edges: `${textOf(EDGES)}\n` });
    expect(await readdir(join(folder, ".index"))).toEqual(["merge.lock"]);
  });

  it("takes writes of two at once one after the other", async () => {
    const other = open(folder, 5000);
    const mine = open(folder, 5000);
    const results = await Promise.all(
      [mine, other, mine, other].map((on, i) => written({ pieces: [piece([find("s1", `one${i} two${i} three${i} four${i}`)], { piece: i + 1 })] }, on)),
    );
    expect(new Set(results.map(({ finds }) => finds[0]?.signal))).toEqual(new Set(["sig-000006", "sig-000007", "sig-000008", "sig-000009"]));
    expect(await graph.state()).toMatchObject({ state: "ready", counts: { signals: 8 } });
    mine.stop();
    other.stop();
  });

  it("keeps to the flock the Python tools take, and keeps them out in turn", async () => {
    await mkdir(join(folder, ".index"));
    const lock = join(folder, ".index/merge.lock");
    // flock(2), as fcntl.flock of Python makes it.
    const holder = spawn("/usr/bin/perl", ["-e", 'use Fcntl ":flock"; $| = 1; open(F, ">", $ARGV[0]); flock(F, LOCK_EX); print F "tools pid=1\n"; F->flush if F->can("flush"); print "held"; <STDIN>; flock(F, LOCK_UN); unlink $ARGV[0];', lock], { stdio: ["pipe", "pipe", "ignore"] });
    await new Promise((resolve) => holder.stdout.once("data", resolve));
    const handIn = { pieces: [piece([find("s1", FOREIGN)])] };
    try {
      await expect(graph.write(handIn)).rejects.toThrow(/The graph is being written by another process.*Try again/);
      expect(await textsIn(folder)).toEqual({ nodes: textOf(NODES), edges: textOf(EDGES) });
      const patient = open(folder, 5000);
      const waiting = written(handIn, patient);
      holder.stdin.end("go\n");
      expect(await waiting).toMatchObject({ wrote: true });
      patient.stop();
    } finally {
      holder.kill("SIGKILL");
    }
  });
});

describe("the reads", () => {
  it("gives a node with its links, and the sessions behind an entity", async () => {
    // sig-000006 was put together of two others: its session is theirs.
    await putGraph(
      folder,
      [...NODES.map((node) => ("id" in node && node.id === "sig-000002" ? { ...node, status: "superseded" } : node)), signal("sig-000006", "Both.", { sources: [] })],
      [...EDGES, edge("sig-000006", "about", "quizlab"), edge("sig-000006", "supersedes", "sig-000002")],
    );
    const node = await graph.node("sig-000001");
    expect(node?.node).toEqual(NODES[3]);
    expect(node?.links.map(({ direction, rel, other }) => [direction, rel, other.id])).toEqual([["out", "extracted_from", OLD_SESSION], ["out", "about", "quizlab"], ["out", "involves", "nora"]]);
    expect((await graph.node("nora"))?.links).toContainEqual({ direction: "out", rel: "uses", evidence: "sig-000001", other: NODES[1] });
    expect(await graph.node("mars")).toBeNull();
    expect(await graph.sessionsBehind("quizlab")).toEqual([{ id: OLD_SESSION, name: "Session 11111111 (quizlab, 2026-08-20)", agent: "claude", date: null, signals: ["sig-000001", "sig-000002", "sig-000003", "sig-000006"] }]);
    expect(await graph.sessionsBehind("sig-000001")).toBeNull();
    expect((await graph.entities()).map(({ id }) => id)).toEqual(["nora", "quizlab"]);
  });

  it("names the entities a find lacks, with the nearest there are", async () => {
    await putGraph(folder);
    expect(await graph.similar([piece([find("s1", FOREIGN, { about: ["quiz-lab"], involves: ["mars"] })])])).toMatchObject({
      value: { unknownEntities: [{ id: "quiz-lab", finds: [nameOf("s1")], nearest: [{ id: "quizlab", name: "QuizLab", entity_type: "app" }] }, { id: "mars", nearest: [] }] },
    });
  });
});

describe("a large graph", () => {
  it("of 4,000 signals and 12,000 links is read, searched and written in a moment", async () => {
    const words = Array.from({ length: 900 }, (_, i) => `w${(i * 7919).toString(36)}`);
    const nodes = [...NODES];
    const edges = [...EDGES];
    for (let i = 10; i < 4010; i += 1) {
      const id = `sig-${String(i).padStart(6, "0")}`;
      nodes.push(signal(id, Array.from({ length: 32 }, (_, k) => words[(i * (k + 3) + k * k * 31) % words.length]).join(" ")));
      edges.push(edge(id, "extracted_from", OLD_SESSION), edge(id, "about", "quizlab"), edge(id, "involves", "nora"));
    }
    await putGraph(folder, nodes, edges);
    const before = await textsIn(folder);
    const started = performance.now();
    expect(await graph.state()).toMatchObject({ counts: { signals: 4004, links: 12010 } });
    expect(await graph.similar([piece([find("s1", FOREIGN)])])).toMatchObject({ ok: true });
    expect(await written({ pieces: [piece([find("s1", FOREIGN)])] })).toMatchObject({ finds: [{ signal: "sig-004010" }] });
    // Some 150 ms on a quiet Mac.
    expect(performance.now() - started).toBeLessThan(5000);
    const after = await textsIn(folder);
    expect(after.nodes.startsWith(before.nodes)).toBe(true);
    expect(after.edges.startsWith(before.edges)).toBe(true);
    expect(await readdir(stateDir)).toContain(INDEX_FILE);
  });
});
