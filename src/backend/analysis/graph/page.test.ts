// The graph looked through: what each read tells of a made-up graph that lacks things, of one that is new or refused, and of one that changes
// between two pages.

import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GraphFound, GraphLately, GraphLatelyParams, GraphSearchParams } from "../../../shared/graph-page.ts";
import { analysisDatabase, type AnalysisDatabase } from "../database.ts";
import { openKnowledgeGraph, type KnowledgeGraph } from "./graph.ts";
import { LATELY_PIECES, LATELY_SIGNALS, PageMarkError, SESSIONS_MAX, createGraphReads, type GraphReads, type SessionKnown } from "./page.ts";
import { edge, putGraph, signal } from "./test-rig.ts";
import { watchGraph } from "./watch.ts";

const [OLD, NAMED, KNOWN, BARE] = ["11111111-0000-4000-8000-000000000001", "22222222-0000-4000-8000-000000000002", "33333333-0000-4000-8000-000000000003", "bare-session"];
const entity = (id: string, entity_type: string, name: string, more: object = {}): object => ({ id, class: "entity", entity_type, name, ...more });
const from = (id: string, session: string, ...about: string[]): object[] => [edge(id, "extracted_from", session), ...about.map((topic) => edge(id, "about", topic))];

const NODES: object[] = [
  entity("nora", "persona", "Nora"),
  entity("quizlab", "app", "QuizLab", { aka: ["Quiz Laboratory"], note: "a quiz app" }),
  entity("sqlite", "tool", "SQLite"),
  entity(BARE, "session", "A talk"),
  entity(OLD, "session", "Session 11111111 (quizlab, 2026-08-20)"),
  entity(NAMED, "session", "Session 22222222 (Workspace, 2026-09-01)", { date: "2026-09-02", agent: "codex" }),
  entity(KNOWN, "session", "Session 33333333"),
  signal("sig-000001", "Nora wants every quiz question to be read aloud by the app."),
  signal("sig-000002", "QuizLab keeps its questions in one SQLite file beside the settings.", { said: "2026-09-02T10:00Z", quote: "one file for all questions", projects: ["quizlab", "gone-project"] }),
  signal("sig-000003", "Questions are kept in many small files.", { status: "superseded" }),
  signal("sig-000004", "The lamp in the hall turns green.", { signal_type: "decision", projects: [] }),
  signal("sig-000005", "A quiz question is never read aloud by the app.", { status: "disputed" }),
  signal("sig-000006", "Reading aloud every question of the quiz costs time.", { signal_type: "decision" }),
  signal("sig-000007", "Two talks said the same of the café lamp."),
];
const EDGES: object[] = [
  ...from("sig-000001", OLD, "quizlab", "nora"),
  ...from("sig-000003", OLD, "quizlab"),
  ...from("sig-000002", NAMED, "quizlab", "sqlite"),
  ...from("sig-000004", BARE, "nora"),
  ...from("sig-000005", KNOWN, "quizlab"),
  ...from("sig-000006", KNOWN, "quizlab"),
  edge("sig-000001", "extracted_from", KNOWN),
  edge("sig-000002", "supersedes", "sig-000003"),
  edge("sig-000005", "contradicts", "sig-000001"),
  edge("sig-000006", "contradicts", "sig-000001"),
  // Put together of two others: its sessions are theirs.
  edge("sig-000007", "about", "nora"),
  edge("sig-000007", "supersedes", "sig-000003"),
  // The same link twice, once by a signal that is gone.
  edge("nora", "uses", "quizlab", "sig-000099"),
  edge("nora", "uses", "quizlab", "sig-000001"),
  edge("quizlab", "built_with", "sqlite", "sig-000098"),
];

let root: string;
let folder: string;
let graph: KnowledgeGraph;
let database: AnalysisDatabase;
let reads: GraphReads;
const known: Record<string, SessionKnown> = {
  [KNOWN]: { name: "Reading aloud", agent: "claude", startedAt: "2026-10-05T23:30:00.000Z", project: { id: "p-1", name: "letters" }, listed: true },
  [OLD]: { name: null, agent: "claude", startedAt: null, project: null, listed: false },
};
/** The names Pomade shows projects by. */
const shownAs: Record<string, string> = {};
const ids = (rows: { id: string }[]): string[] => rows.map(({ id }) => id);
type By<K> = Extract<GraphLately, { by: K }>;
const bySession = async (params: GraphLatelyParams = {}): Promise<By<"session">> => (await reads.lately({ by: "session", ...params })) as By<"session">;
const byProject = async (params: GraphLatelyParams = {}): Promise<By<"project">> => (await reads.lately({ by: "project", ...params })) as By<"project">;
const oneList = async (params: GraphLatelyParams = {}): Promise<By<null>> => (await reads.lately(params)) as By<null>;
const search = (params: GraphSearchParams): Promise<GraphFound> => reads.search(params);

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-graph-page-")));
  folder = join(root, "graph");
  await mkdir(join(root, "data"));
  database = analysisDatabase(join(root, "data"));
  graph = openKnowledgeGraph({ folder: () => ({ ok: true, path: folder }), workspace: root, stateDir: join(root, "state"), waitMs: 300 });
  reads = createGraphReads({ graph, shown: (path) => path.replace(`${root}/`, ""), database, sessionKnown: (id) => known[id] ?? null, projectShown: (id) => shownAs[id] ?? null });
  await putGraph(folder, NODES, EDGES);
});
afterEach(async () => {
  reads.stop();
  graph.stop();
  await rm(root, { recursive: true, force: true });
});

/** The finds of a session as the pipeline leaves them. */
function keep(session: string, at: string, finds: [signal: string, verdict: string, target?: string][], { piece: number = 1, of = folder }: { piece?: number; of?: string } = {}): void {
  database.use((db) => {
    const piece = db.prepare("INSERT INTO pieces (source_kind, source_id, stream, number, read_from, read_through, rules, version, part, parts, line_from, line_through, tokens, made_at, done_at) VALUES ('session', ?, 'knowledge', ?, 0, 9, 1, 'v1', 1, 1, 1, 9, 10, ?, ?)").run(session, number, at, at).lastInsertRowid;
    for (const [i, [id, verdict, target]] of finds.entries()) {
      db.prepare("INSERT INTO finds (piece, find, type, text, quote, line, details, verdict, verdict_target, signal, graph, found_at) VALUES (?, ?, 'fact', 'x', 'x', 1, '{}', ?, ?, ?, ?, ?)").run(piece, `s${i}`, verdict, target ?? null, id, of, at);
    }
  });
}

describe("added lately, by session", () => {
  it("goes by session, newest first, with the days sessions have and none where there is none", async () => {
    const answer = await bySession({});
    expect(answer).toMatchObject({ folder: { path: folder, shown: "graph" }, state: "ready", problem: null, signals: 7, entities: 7, total: 4, next: null, startedOver: false, databaseProblem: null });
    expect(answer.sessions.map(({ session, addedAt, signals }) => [session?.name, session?.date, session?.agent, session?.inApp, addedAt, ids(signals)])).toEqual([
      ["Reading aloud", "2026-10-05", "claude", true, null, ["sig-000005", "sig-000006", "sig-000001"]],
      ["Session 22222222 (Workspace, 2026-09-01)", "2026-09-02", "codex", false, null, ["sig-000002"]],
      ["Session 11111111 (quizlab, 2026-08-20)", "2026-08-20", "claude", false, null, ["sig-000001", "sig-000003", "sig-000007"]],
      ["A talk", null, null, false, null, ["sig-000004"]],
    ]);
    expect(answer.sessions.flatMap(({ signals }) => signals.map(({ outcome }) => outcome))).toEqual(Array(8).fill(null));
  });

  it("says what became of each find the database knows, and orders by when it was added", async () => {
    keep(OLD, "2026-12-01T03:00:00.000Z", [["sig-000001", "repeat"], ["sig-000001", "new"], ["sig-000003", "contradicts", "11111111-s01:s9"]]);
    keep(NAMED, "2026-12-02T03:00:00.000Z", [["sig-000002", "replaces", "sig-000003"]]);
    const { sessions } = await bySession({});
    expect(sessions.map(({ session, addedAt }) => [session?.id, addedAt])).toEqual([[NAMED, "2026-12-02T03:00:00.000Z"], [OLD, "2026-12-01T03:00:00.000Z"], [KNOWN, null], [BARE, null]]);
    expect(sessions.slice(0, 2).map(({ signals }) => signals.map(({ outcome }) => outcome))).toEqual([[{ verdict: "replaces", target: "sig-000003" }], [{ verdict: "new", target: null }, { verdict: "contradicts", target: null }, null]]);
  });

  it("goes on page by page, and starts over when the list became another one", async () => {
    const first = await bySession({ limit: 3 });
    const last = await bySession({ limit: 3, after: first.next ?? "" });
    expect([first.sessions.length, last.sessions.map(({ session }) => session?.id), last.next, last.startedOver]).toEqual([3, [BARE], null, false]);
    await writeFile(join(folder, "nodes.jsonl"), `${await readFile(join(folder, "nodes.jsonl"), "utf8")}${JSON.stringify(entity("s-new", "session", "New", { date: "2026-12-24" }))}\n${JSON.stringify(signal("sig-000008", "Something new."))}\n`);
    await writeFile(join(folder, "edges.jsonl"), `${await readFile(join(folder, "edges.jsonl"), "utf8")}${from("sig-000008", "s-new", "nora").map((one) => `${JSON.stringify(one)}\n`).join("")}`);
    expect(await bySession({ limit: 3, after: first.next ?? "" })).toMatchObject({ startedOver: true, total: 5, sessions: [{ session: { id: "s-new" } }, {}, {}] });
    await expect(bySession({ after: "3" })).rejects.toThrow(PageMarkError);
  });

  it("bounds the signals of one session and counts the rest", async () => {
    const many = Array.from({ length: LATELY_SIGNALS + 5 }, (_, i) => `sig-${String(i + 1).padStart(6, "0")}`);
    await putGraph(folder, [entity("nora", "persona", "Nora"), entity(BARE, "session", "A talk"), ...many.map((id) => signal(id, `Text ${id}`))], many.flatMap((id) => from(id, BARE, "nora")));
    const { sessions } = await bySession({});
    expect([sessions[0]?.signals.length, sessions[0]?.more]).toEqual([LATELY_SIGNALS, 5]);
    expect((await search({ topic: BARE })).total).toBe(LATELY_SIGNALS + 5);
  });

  it("does without the database when it cannot be used, and says so", async () => {
    await writeFile(join(root, "data/analysis.sqlite"), "no database at all, but long enough to be looked at".repeat(40));
    const answer = await bySession({});
    expect([answer.sessions.length, answer.databaseProblem]).toEqual([4, expect.stringContaining("is damaged")]);
    expect(await reads.node({ id: "sig-000001" })).toMatchObject({ node: { id: "sig-000001", mark: null }, databaseProblem: expect.stringContaining("is damaged") });
  });
});

describe("added or changed lately", () => {
  const changes = (answer: By<null>): unknown[] => answer.pieces.map(({ id, outcome, change: { what, at, atFrom, session, by } }) => [id, what, at, atFrom, session?.id ?? null, by?.id ?? null, outcome?.verdict ?? null]);

  it("goes by the session's day where nothing else is known, and says so; what has no day comes last", async () => {
    const answer = await oneList();
    expect(answer).toMatchObject({ by: null, state: "ready", total: 7, next: null, startedOver: false, databaseProblem: null });
    expect(changes(answer)).toEqual([
      ["sig-000001", "repeated", "2026-10-05", "session", KNOWN, null, null],
      ["sig-000006", "added", "2026-10-05", "session", KNOWN, null, null],
      ["sig-000005", "added", "2026-10-05", "session", KNOWN, null, null],
      ["sig-000002", "added", "2026-09-02", "session", NAMED, null, null],
      ["sig-000003", "replaced", "2026-09-02", "session", NAMED, "sig-000002", null],
      ["sig-000007", "added", "2026-08-20", "session", OLD, null, null],
      ["sig-000004", "added", null, null, BARE, null, null],
    ]);
  });

  it("goes by when the app wrote each find, and by the user's marks", async () => {
    keep(OLD, "2026-12-01T03:00:00.000Z", [["sig-000001", "repeat"], ["sig-000001", "new"]]);
    keep(NAMED, "2026-12-02T03:00:00.000Z", [["sig-000002", "replaces", "sig-000003"]]);
    keep(KNOWN, "2026-12-03T03:00:00.000Z", [["sig-000001", "repeat"], ["sig-000005", "contradicts", "sig-000001"]]);
    const marked = (id: string, at: string, of = folder): unknown => database.use((db) => db.prepare("INSERT INTO marks (kind, id, graph, marked_at) VALUES ('signal', ?, ?, ?)").run(id, of, at));
    marked("sig-000005", "2026-12-04T09:00:00.000Z");
    marked("sig-000006", "2026-12-04T09:00:00.000Z", "/another/graph");
    const answer = await oneList();
    expect(changes(answer)).toEqual([
      ["sig-000005", "marked", "2026-12-04T09:00:00.000Z", "app", null, null, null],
      ["sig-000001", "repeated", "2026-12-03T03:00:00.000Z", "app", KNOWN, null, "repeat"],
      ["sig-000002", "added", "2026-12-02T03:00:00.000Z", "app", NAMED, null, "replaces"],
      ["sig-000003", "replaced", "2026-12-02T03:00:00.000Z", "app", NAMED, "sig-000002", null],
      ["sig-000006", "added", "2026-10-05", "session", KNOWN, null, null],
      ["sig-000007", "added", "2026-08-20", "session", OLD, null, null],
      ["sig-000004", "added", null, null, BARE, null, null],
    ]);
    // The row's own session stays the first one it comes from.
    expect(answer.pieces[1]).toMatchObject({ session: { id: OLD }, sessionCount: 2, change: { session: { name: "Reading aloud" } } });
    expect(answer.pieces[2]).toMatchObject({ outcome: { verdict: "replaces", target: "sig-000003" }, projects: [{ id: "quizlab" }, { id: "gone-project" }] });
  });

  it("takes the app's time for what the app added, also where the session's day is a later one, as east of Greenwich", async () => {
    keep(KNOWN, "2026-10-04T22:30:00.000Z", [["sig-000006", "new"]]);
    expect((await oneList()).pieces.find(({ id }) => id === "sig-000006")?.change).toMatchObject({ what: "added", at: "2026-10-04T22:30:00.000Z", atFrom: "app" });
  });

  it("does not guess when a contradiction was settled", async () => {
    expect(await graph.settle("sig-000006", "sig-000001")).toMatchObject({ ok: true });
    expect((await oneList()).pieces.find(({ id }) => id === "sig-000001")).toMatchObject({ status: "superseded", change: { what: "repeated", at: "2026-10-05", by: null } });
  });

  it("tells a piece the app read again in an old session as repeated, and what it once replaced as of that session", async () => {
    keep(NAMED, "2026-12-02T03:00:00.000Z", [["sig-000002", "repeat"]]);
    const answer = await oneList();
    expect(changes(answer).slice(0, 1)).toEqual([["sig-000002", "repeated", "2026-12-02T03:00:00.000Z", "app", NAMED, null, "repeat"]]);
    expect(answer.pieces.find(({ id }) => id === "sig-000003")?.change).toMatchObject({ what: "replaced", at: "2026-09-02", atFrom: "session", by: { id: "sig-000002" } });
  });

  it("goes on page by page, and starts over when anything changed", async () => {
    const first = await oneList({ limit: 4 });
    const last = await oneList({ limit: 4, after: first.next ?? "" });
    expect([...ids(first.pieces), ...ids(last.pieces)]).toEqual(ids((await oneList()).pieces));
    expect(last.next).toBeNull();
    keep(BARE, "2026-12-02T03:00:00.000Z", [["sig-000004", "new"]]);
    expect(await oneList({ limit: 4, after: first.next ?? "" })).toMatchObject({ startedOver: true, pieces: [{ id: "sig-000004" }, {}, {}, {}] });
  });

  it("goes by project, a piece in each it holds for, and each group can be paged through", async () => {
    const answer = await byProject();
    expect(answer.projects.map(({ project, group, pieces, more }) => [project === null || typeof project === "string" ? project : project.id, group, ids(pieces), more])).toEqual([
      ["quizlab", "quizlab", ["sig-000001", "sig-000002", "sig-000003", "sig-000007"], 0],
      ["p-1", "p-1", ["sig-000006", "sig-000005"], 0],
      ["gone-project", "gone-project", ["sig-000002"], 0],
      ["everywhere", "for all", ["sig-000004"], 0],
    ]);
    expect(answer).toMatchObject({ by: "project", total: 4 });
    expect((await byProject({ limit: 1 })).next).not.toBeNull();
    for (const { group, pieces } of answer.projects) expect(ids((await oneList({ group })).pieces)).toEqual(ids(pieces));
    expect(await oneList({ group: "nothing" })).toMatchObject({ pieces: [], total: 0 });

    const many = Array.from({ length: LATELY_PIECES + 5 }, (_, i) => `sig-${String(i + 1).padStart(6, "0")}`);
    await putGraph(folder, [entity("nora", "persona", "Nora"), entity(BARE, "session", "A talk"), ...many.map((id) => signal(id, `Text ${id}`))], many.flatMap((id) => from(id, BARE, "nora")));
    const [only] = (await byProject()).projects;
    expect([only?.project, only?.pieces.length, only?.more]).toEqual([null, LATELY_PIECES, 5]);
    expect((await oneList({ group: only?.group ?? "" })).total).toBe(LATELY_PIECES + 5);
  });

  it("goes by the days alone while the database cannot be used, and says so", async () => {
    await writeFile(join(root, "data/analysis.sqlite"), "no database at all, but long enough to be looked at".repeat(40));
    expect(await oneList()).toMatchObject({ total: 7, databaseProblem: expect.stringContaining("is damaged"), pieces: [{ change: { atFrom: "session" } }, {}, {}, {}, {}, {}, {}] });
  });

  it("has an empty list of the kind that was asked for when there is no graph", async () => {
    await rm(folder, { recursive: true });
    expect([await oneList(), await byProject(), await bySession()]).toMatchObject([{ by: null, pieces: [], total: 0 }, { by: "project", projects: [] }, { by: "session", sessions: [] }]);
  });
});

describe("a row", () => {
  it("says where its date and its projects are from, or that there are none", async () => {
    const rows = Object.fromEntries((await search({ replaced: true, disputed: true })).items.map((one) => [one.id, one]));
    const quizlab = { id: "quizlab", name: "QuizLab", inGraph: true };
    expect(Object.entries(rows).sort().map(([id, { date, dateFrom, projects, projectsFrom, sessionCount, quote }]) => [id, date, dateFrom, projects, projectsFrom, sessionCount, quote])).toEqual([
      ["sig-000001", "2026-08-20", "session", [quizlab], "session", 2, null],
      ["sig-000002", "2026-09-02T10:00Z", "said", [quizlab, { id: "gone-project", name: "gone-project", inGraph: false }], "signal", 1, "one file for all questions"],
      ["sig-000003", "2026-08-20", "session", [quizlab], "session", 1, null],
      ["sig-000004", null, null, [], "signal", 1, null],
      ["sig-000005", "2026-10-05", "session", [{ id: "p-1", name: "letters", inGraph: false }], "session", 1, null],
      ["sig-000006", "2026-10-05", "session", [{ id: "p-1", name: "letters", inGraph: false }], "session", 1, null],
      ["sig-000007", "2026-08-20", "session", [quizlab], "session", 1, null],
    ]);
    expect(rows["sig-000001"]?.topics).toEqual([{ id: "quizlab", name: "QuizLab", type: "app" }, { id: "nora", name: "Nora", type: "persona" }]);
  });

  it("shows a project the graph has no entity for by Pomade's name, wherever it learned of it", async () => {
    Object.assign(shownAs, { "p-1": "Letters to Nora", "gone-project": "The old quiz", quizlab: "Quiz laboratory" });
    try {
      const { items, choices } = await search({ replaced: true, disputed: true });
      const named = Object.fromEntries(items.map(({ id, projects }) => [id, projects?.map(({ name }) => name)]));
      expect([named["sig-000002"], named["sig-000005"]]).toEqual([["QuizLab", "The old quiz"], ["Letters to Nora"]]);
      expect(choices.projects.map(({ id, name }) => [id, name])).toEqual([["quizlab", "QuizLab"], ["p-1", "Letters to Nora"], ["gone-project", "The old quiz"]]);
    } finally {
      for (const id of Object.keys(shownAs)) delete shownAs[id];
    }
  });

  it("takes the project from what it is about when its session has none", async () => {
    await putGraph(folder, [entity("quizlab", "app", "QuizLab"), entity(BARE, "session", "A talk"), signal("sig-000001", "One.")], from("sig-000001", BARE, "quizlab"));
    expect((await search({})).items[0]).toMatchObject({ projects: [{ id: "quizlab" }], projectsFrom: "about" });
  });
});

describe("search", () => {
  it("finds words by their stems and the last one as it is typed, and tells where", async () => {
    const found = await search({ text: "read questions" });
    expect(ids(found.items).sort()).toEqual(["sig-000001", "sig-000006"]);
    const [text, { matches }] = [found.items[0]?.text ?? "", found.items[0] ?? { matches: { text: [] } }];
    expect(matches.text.map(([a, b]) => text.slice(a, b).toLowerCase()).sort()).toEqual(["question", text.startsWith("Reading") ? "reading" : "read"]);
    for (const typed of ["setti", "settin", "SETTINGS"]) expect(ids((await search({ text: typed })).items), typed).toEqual(["sig-000002"]);
    const begun = (await search({ text: "sett" })).items[0];
    expect(begun?.matches).toEqual({ text: [[58, 66]], quote: [] });
    expect((await search({ text: "all questions" })).items[0]?.matches.quote).toEqual([[13, 16], [17, 26]]);
    expect(ids((await search({ text: "cafe" })).items)).toEqual(["sig-000007"]);
    expect((await search({ text: "read zebra" })).items).toEqual([]);
  });

  it("finds a signal by its reason and by what was refused, tells them, and goes by them for its likes", async () => {
    const grounds = { why: "The tram has no socket.", refused: ["a wall clock: nobody looks up"] };
    await putGraph(
      folder,
      [...NODES, signal("sig-000008", "The lesson ends by a small bell.", { ...grounds, once: true }), signal("sig-000009", "Phones are charged at home.", { why: "A tram never has a socket." }), signal("sig-000010", "Pens are blue.")],
      [...EDGES, ...["sig-000008", "sig-000009", "sig-000010"].flatMap((id) => from(id, BARE, "sqlite"))],
    );
    expect(ids((await search({ text: "socket" })).items).sort()).toEqual(["sig-000008", "sig-000009"]);
    const { items } = await search({ text: "wall clo" });
    expect(items).toMatchObject([{ id: "sig-000008", ...grounds, once: true, matches: { text: [], quote: [] } }]);
    expect((await search({ text: "SQLite file" })).items[0]).toMatchObject({ id: "sig-000002", why: null, refused: [], once: false });
    const { node, neighbours } = await reads.node({ id: "sig-000008" });
    expect(node).toMatchObject({ ...grounds, once: true });
    const [first, ...others] = neighbours?.alike.items ?? [];
    expect(first?.id).toBe("sig-000009");
    expect(first?.likeness).toBeGreaterThan(Math.max(...others.map(({ likeness }) => likeness)));
  });

  it.each(['"', "read AND", "NEAR(read aloud)", "text:read", "a* ^b", "-", "(", "'; DROP TABLE stems; --", "\u0301", "\u0000", "😀", "sig-000999"])("takes %j as text, never as a query", async (text) => {
    expect(await search({ text })).toMatchObject({ state: "ready", startedOver: false });
  });

  it("gives all about a topic by its id, its name and another name, and offers topics for a name begun", async () => {
    for (const text of ["quizlab", "QuizLab", "quiz laboratory"]) {
      const found = await search({ text });
      expect(found.topic, text).toEqual({ id: "quizlab", name: "QuizLab", type: "app" });
      expect(ids(found.items).slice(0, 3), text).toEqual(["sig-000006", "sig-000002", "sig-000001"]);
      expect(found.leftOut, text).toMatchObject({ replaced: 1, disputed: 1 });
    }
    expect(await search({ text: "quizl" })).toMatchObject({ topic: null, topics: [{ id: "quizlab", signals: 4 }], topicsTotal: 1 });
    expect(ids((await search({ topic: "quizlab", text: "file" })).items)).toEqual(["sig-000002"]);
    expect(ids((await search({ topic: NAMED })).items)).toEqual(["sig-000002"]);
    expect(await search({ text: NAMED })).toMatchObject({ topic: { id: NAMED, type: "session" }, items: [{ id: "sig-000002" }] });
    expect(await search({ topic: "gone" })).toMatchObject({ topic: null, items: [], total: 0 });
  });

  it("finds a signal by its id whatever became of it", async () => {
    expect(await search({ text: " SIG-000003 ", types: ["decision"] })).toMatchObject({ total: 1, topic: null, items: [{ id: "sig-000003", status: "superseded" }] });
  });

  it("filters, leaves out what does not hold until asked for, and counts what it left out", async () => {
    expect(await search({})).toMatchObject({ total: 5, leftOut: { replaced: 1, disputed: 1, undated: 0 } });
    expect(ids((await search({ disputed: true, text: "never" })).items)).toEqual(["sig-000005"]);
    expect(ids((await search({ replaced: true, text: "small files" })).items)).toEqual(["sig-000003"]);
    expect(ids((await search({ types: ["decision"] })).items)).toEqual(["sig-000006", "sig-000004"]);
    expect(ids((await search({ project: "quizlab" })).items)).toEqual(["sig-000002", "sig-000007", "sig-000001"]);
    expect(await search({ from: "2026-09-02", to: "2026-10-05" })).toMatchObject({ items: [{ id: "sig-000006" }, { id: "sig-000002" }], leftOut: { replaced: 0, disputed: 1, undated: 1 } });
    expect((await search({})).choices).toEqual({
      types: [{ type: "fact", signals: 3 }, { type: "decision", signals: 2 }],
      projects: [{ id: "quizlab", name: "QuizLab", inGraph: true, signals: 3 }, { id: "gone-project", name: "gone-project", inGraph: false, signals: 1 }, { id: "p-1", name: "letters", inGraph: false, signals: 1 }],
    });
  });

  it("goes on page by page, over a change that leaves the list as it is, and starts over after another", async () => {
    const first = await search({ limit: 2 });
    await graph.dispute("sig-000005", false);
    await graph.dispute("sig-000005", true);
    const second = await search({ limit: 2, after: first.next ?? "" });
    const third = await search({ limit: 2, after: second.next ?? "" });
    expect([first, second, third].map(({ startedOver, next }) => [startedOver, next === null])).toEqual([[false, false], [false, false], [false, true]]);
    expect(new Set([first, second, third].flatMap(({ items }) => ids(items))).size).toBe(5);
    await graph.dispute("sig-000006", true);
    const again = await search({ limit: 2, after: first.next ?? "" });
    expect([again.startedOver, again.total, ids(again.items)]).toEqual([true, 4, ["sig-000002", "sig-000007"]]);
  });

  it("finds what was changed since, and nothing of what is gone", async () => {
    expect((await search({ text: "lamp" })).total).toBe(2);
    await putGraph(folder, NODES.map((node) => ((node as { id: string }).id === "sig-000004" ? signal("sig-000004", "The door turns red.") : node)), EDGES);
    expect(ids((await search({ text: "lamp" })).items)).toEqual(["sig-000007"]);
    expect(ids((await search({ text: "door" })).items)).toEqual(["sig-000004"]);
  });
});

describe("a search as the page shows it", () => {
  it("tells what happened to each last, and goes by that when asked", async () => {
    keep(BARE, "2026-12-02T03:00:00.000Z", [["sig-000004", "new"]]);
    const { items } = await search({ replaced: true, order: "changed" });
    const all = (await oneList()).pieces.filter(({ status }) => status !== "disputed");
    expect(items.map(({ id, change, outcome }) => [id, change, outcome])).toEqual(all.map(({ id, change, outcome }) => [id, change, outcome]));
    expect(ids(items)[0]).toBe("sig-000004");
    expect(ids((await search({ replaced: true })).items)[0]).toBe("sig-000006");
  });

  it("finds only what is marked as wrong, a replaced one with a mark too, or only what has no date", async () => {
    database.use((db) => db.prepare("INSERT INTO marks (kind, id, graph, marked_at) VALUES ('signal', 'sig-000003', ?, '2026-12-04T09:00:00.000Z')").run(folder));
    expect(ids((await search({ disputed: "only", order: "changed" })).items)).toEqual(["sig-000003", "sig-000005"]);
    expect(ids((await search({ replaced: true })).items)).not.toContain("sig-000003");
    expect(ids((await search({ undated: true })).items)).toEqual(["sig-000004"]);
  });

  it("says of which a contradiction is open", async () => {
    const open = async (): Promise<string[]> => ids((await search({})).items.filter(({ contradicts }) => contradicts)).sort();
    expect(await open()).toEqual(["sig-000001", "sig-000006"]);
    await graph.bothHold(["sig-000001", "sig-000006"], true);
    expect(await open()).toEqual([]);
  });

  it("goes in groups, each whole and in the order of its first result, over the pages", async () => {
    const params = { replaced: true, order: "changed", by: "project" } as const;
    const whole = await search(params);
    expect(whole.items.map(({ id, group }) => [group, id])).toEqual([
      ["quizlab", "sig-000001"], ["quizlab", "sig-000002"], ["quizlab", "sig-000003"], ["quizlab", "sig-000007"], ["p-1", "sig-000006"], ["gone-project", "sig-000002"], ["for all", "sig-000004"],
    ]);
    expect(whole.total).toBe(6);
    expect(whole.groups.map(({ group, items, session }) => [group, items, session])).toEqual([["quizlab", 4, null], ["p-1", 1, null], ["gone-project", 1, null], ["for all", 1, null]]);
    const first = await search({ ...params, limit: 3 });
    const second = await search({ ...params, limit: 3, after: first.next ?? "" });
    expect([first.groups, second.groups.map(({ group, items }) => [group, items])]).toEqual([[whole.groups[0]], [["quizlab", 4], ["p-1", 1], ["gone-project", 1]]]);

    const bySessions = await search({ ...params, by: "session" });
    expect(bySessions.groups.map(({ session, project, items }) => [session?.id, project === null || typeof project === "string" ? project : project.id, items])).toEqual([[OLD, "quizlab", 3], [KNOWN, "p-1", 1], [NAMED, null, 1], [BARE, "everywhere", 1]]);
    expect((await search({})).items.every(({ group }) => group === null)).toBe(true);
  });

  it("gives all of a person, by name and as a topic, page by page and through the filters, however many", async () => {
    const many = Array.from({ length: 1205 }, (_, i) => `sig-${String(i + 1).padStart(6, "0")}`);
    await putGraph(
      folder,
      [entity("nora", "persona", "Nora"), entity("quizlab", "app", "QuizLab"), entity(BARE, "session", "A talk"), ...many.map((id, i) => signal(id, `Text ${i}`, i % 5 === 0 ? { signal_type: "idea", projects: ["quizlab"], said: "2026-12-01" } : {}))],
      many.flatMap((id) => from(id, BARE, "nora")),
    );
    for (const asked of [{ text: "Nora" }, { topic: "nora" }]) {
      const seen = new Set<string>();
      let after: string | undefined;
      do {
        const page = await search({ ...asked, order: "changed", limit: 200, ...(after === undefined ? {} : { after }) });
        for (const { id } of page.items) seen.add(id);
        after = page.next ?? undefined;
      } while (after !== undefined);
      expect(seen.size, JSON.stringify(asked)).toBe(1205);
      for (const filter of [{ types: ["idea"] }, { project: "quizlab" }, { from: "2026-11-30" }]) expect((await search({ ...asked, ...filter })).total, JSON.stringify([asked, filter])).toBe(241);
    }
    expect((await search({ text: "nor" })).topics).toEqual([{ id: "nora", name: "Nora", type: "persona", signals: 1205 }]);
    // Linked to one person alone is linked.
    expect((await search({ orphans: true })).total).toBe(0);
  });
});

describe("a search by session and by what became of the finds", () => {
  // Three sessions, two with a word in common in the names the app shows; the graph's own name of the third is all that is known of it.
  const [FIRST, SECOND, FAR] = ["aaaaaaaa-0000-4000-8000-000000000001", "bbbbbbbb-0000-4000-8000-000000000002", "cccccccc-0000-4000-8000-000000000003"];
  const sig = (n: number): string => `sig-00000${n}`;
  const session = (id: string, day: string, name = `Session ${id.slice(0, 8)}`): object => entity(id, "session", name, { date: day });
  const its = [
    entity("nora", "persona", "Nora"),
    session(FIRST, "2026-10-01"),
    session(SECOND, "2026-10-03"),
    session(FAR, "2026-10-02", "Letters from the lighthouse"),
    signal(sig(1), "The lamp burns oil."),
    signal(sig(2), "The lamp turns once a minute."),
    signal(sig(3), "The lamp turned by hand.", { status: "superseded" }),
    signal(sig(4), "Letters come by boat."),
    signal(sig(5), "The boat has a lamp."),
    signal(sig(6), "The boat is red."),
  ];
  const links = [
    ...from(sig(1), FIRST, "nora"),
    ...from(sig(3), FIRST, "nora"),
    ...from(sig(6), FIRST, "nora"),
    ...from(sig(2), SECOND, "nora"),
    ...from(sig(5), SECOND, "nora"),
    ...from(sig(4), FAR, "nora"),
    // Said again in another session.
    edge(sig(1), "extracted_from", SECOND),
    edge(sig(2), "supersedes", sig(3)),
    edge(sig(5), "contradicts", sig(4)),
  ];
  const found = async (params: GraphSearchParams): Promise<string[]> => ids((await search(params)).items).sort();
  const readAgainAfter = (id: string, piece: number): unknown => database.use((db) => db.prepare("INSERT INTO rereads (source_kind, source_id, stream, after_piece, asked_at) VALUES ('session', ?, 'knowledge', ?, '2026-12-05T00:00:00.000Z')").run(id, piece));

  beforeEach(async () => {
    await putGraph(folder, its, links);
    for (const [id, name] of [[FIRST, "Grilling the plan, step 5"], [SECOND, "grilling: the lamp"]] as const) known[id] = { name, agent: "claude", startedAt: null, project: null, listed: true };
    keep(FIRST, "2026-12-01T03:00:00.000Z", [[sig(1), "new"], [sig(3), "new"], [sig(6), "new"]]);
    // Two finds repeat one piece of the other session, one a piece of its own.
    keep(SECOND, "2026-12-03T03:00:00.000Z", [[sig(1), "repeat", sig(1)], [sig(1), "repeat", sig(1)], [sig(2), "replaces", sig(3)], [sig(5), "contradicts", sig(4)], [sig(5), "repeat", "bbbbbbbb-s01:s3"]]);
  });
  afterEach(() => {
    for (const id of [FIRST, SECOND]) Reflect.deleteProperty(known, id);
  });

  it("finds what comes from one session, what it only repeated too, and says which session it is", async () => {
    const answer = await search({ session: SECOND });
    expect(ids(answer.items).sort()).toEqual([sig(1), sig(2), sig(5)]);
    expect(answer).toMatchObject({ total: 3, sessions: [{ id: SECOND, name: "grilling: the lamp", date: "2026-10-03", inApp: true, signals: 3 }], sessionsTotal: 1 });
    // What was replaced since is left out and counted, as in any search.
    expect(await search({ session: FIRST })).toMatchObject({ total: 2, leftOut: { replaced: 1 }, sessions: [{ signals: 3 }] });
    expect(await found({ session: FIRST, replaced: true })).toEqual([sig(1), sig(3), sig(6)]);
  });

  it("finds what comes from every session with a part of the name, the newest session first", async () => {
    const answer = await search({ sessionName: " GRILLING " });
    expect([ids(answer.items).sort(), answer.total]).toEqual([[sig(1), sig(2), sig(5), sig(6)], 4]);
    expect(answer.sessions.map(({ id }) => id)).toEqual([SECOND, FIRST]);
    expect(await found({ sessionName: "step 5" })).toEqual([sig(1), sig(6)]);
    expect(await found({ sessionName: "grilling", session: FIRST })).toEqual([sig(1), sig(6)]);
    // Only the name that is shown counts, not the one the graph has beside it.
    expect(await search({ sessionName: "aaaaaaaa" })).toMatchObject({ items: [], sessions: [], sessionsTotal: 0 });
  });

  it("finds a session only the graph knows; and none is an empty answer", async () => {
    expect(await search({ sessionName: "lighthouse" })).toMatchObject({ items: [{ id: sig(4) }], sessions: [{ id: FAR, name: "Letters from the lighthouse", inApp: false, signals: 1 }] });
    expect(await found({ session: FAR })).toEqual([sig(4)]);
    for (const params of [{ session: "gone" }, { sessionName: "gone" }, { session: "nora" }]) expect(await search(params), JSON.stringify(params)).toMatchObject({ state: "ready", items: [], total: 0, sessions: [], sessionsTotal: 0, next: null });
    expect(await search({})).toMatchObject({ total: 5, sessions: [], sessionsTotal: 0 });
  });

  it("goes with words, an id, a topic, filters, groups and pages", async () => {
    expect(await found({ session: SECOND, text: "lamp" })).toEqual([sig(1), sig(2), sig(5)]);
    expect(await found({ session: FIRST, text: "lamp" })).toEqual([sig(1)]);
    expect(await found({ session: FIRST, text: "Nora" })).toEqual([sig(1), sig(6)]);
    expect(await found({ session: FIRST, text: sig(5) })).toEqual([]);
    expect(await found({ session: FIRST, text: sig(3) })).toEqual([sig(3)]);
    expect(await found({ session: SECOND, topic: "nora", types: ["decision"] })).toEqual([]);
    expect((await search({ sessionName: "grilling", by: "session" })).groups.map(({ group, items }) => [group, items])).toEqual([[SECOND, 2], [FIRST, 2]]);
    const first = await search({ session: SECOND, limit: 2 });
    const rest = await search({ session: SECOND, limit: 2, after: first.next ?? "" });
    expect([first.items.length, rest.items.length, rest.next, rest.sessions]).toEqual([2, 1, null, first.sessions]);
  });

  it("finds by what became of the finds of these sessions, whatever became of the piece elsewhere", async () => {
    expect(await found({ session: FIRST, outcome: "new", replaced: true })).toEqual([sig(1), sig(3), sig(6)]);
    expect(await found({ session: FIRST, outcome: "repeat" })).toEqual([]);
    // Three finds, two pieces; one of them also contradicts another.
    expect(await found({ session: SECOND, outcome: "repeat" })).toEqual([sig(1), sig(5)]);
    expect(await found({ session: SECOND, outcome: "contradicts" })).toEqual([sig(5)]);
    expect(await found({ session: SECOND, outcome: "replaces" })).toEqual([sig(2)]);
    expect(await found({ session: SECOND, outcome: "new" })).toEqual([]);
    expect(await found({ sessionName: "grilling", outcome: "new" })).toEqual([sig(1), sig(6)]);
    // Without a session, of any; the database knows nothing of the third.
    expect(await found({ outcome: "new" })).toEqual([sig(1), sig(6)]);
    expect(await found({ outcome: "repeat", text: "oil" })).toEqual([sig(1)]);
    expect(await found({ session: FAR, outcome: "new" })).toEqual([]);
  });

  it("counts of a session read twice only the reading whose finds hold", async () => {
    readAgainAfter(FIRST, 1);
    expect(await found({ session: FIRST })).toEqual([sig(1), sig(6)]);
    keep(FIRST, "2026-12-06T03:00:00.000Z", [[sig(1), "repeat", sig(1)]], { piece: 2 });
    expect(await search({ session: FIRST, replaced: true })).toMatchObject({ total: 1, items: [{ id: sig(1) }], sessions: [{ signals: 1 }] });
    expect(await found({ session: FIRST, outcome: "new", replaced: true })).toEqual([]);
    expect(await found({ session: FIRST, outcome: "repeat" })).toEqual([sig(1)]);
    expect(await found({ outcome: "new" })).toEqual([]);
  });

  it("keeps the reading that wrote into this graph when a later one wrote into another", async () => {
    readAgainAfter(FIRST, 1);
    keep(FIRST, "2026-12-06T03:00:00.000Z", [["sig-000001", "new"]], { piece: 2, of: "/another/graph" });
    expect(await found({ session: FIRST, outcome: "new", replaced: true })).toEqual([sig(1), sig(3), sig(6)]);
  });

  it("tells a limited number of the sessions, and how many there are", async () => {
    const days = Array.from({ length: SESSIONS_MAX + 3 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
    await putGraph(folder, [entity("nora", "persona", "Nora"), ...days.map((day) => session(day, day, `Talk of ${day}`)), signal(sig(1), "x")], [edge(sig(1), "about", "nora"), ...days.map((day) => edge(sig(1), "extracted_from", day))]);
    const { sessions, sessionsTotal, total } = await search({ sessionName: "talk" });
    expect([sessions.length, sessions[0]?.date, sessionsTotal, total]).toEqual([SESSIONS_MAX, days.at(-1), SESSIONS_MAX + 3, 1]);
  });

  it("goes by the graph alone while the database cannot be used, and says so", async () => {
    await writeFile(join(root, "data/analysis.sqlite"), "no database at all, but long enough to be looked at".repeat(40));
    expect(await search({ session: SECOND })).toMatchObject({ total: 3, databaseProblem: expect.stringContaining("is damaged") });
    expect(await search({ session: SECOND, outcome: "new" })).toMatchObject({ total: 0, databaseProblem: expect.stringContaining("is damaged") });
  });
});

describe("orphans", () => {
  const LONELY = [
    ...NODES,
    entity("oboe", "tool", "Oboe"),
    entity("kiln", "project", "Kiln"),
    entity("harp", "tool", "Harp"),
    signal("sig-000008", "Somebody hums while reading.", { signal_type: "habit", said: "2026-12-01", projects: ["quizlab"] }),
    signal("sig-000009", "Nobody knows what this lamp is about."),
  ];
  // The two signals are about their own session alone. The harp is linked to one person, the kiln only to itself.
  const LINKS = [...EDGES, ...from("sig-000008", BARE, BARE), ...from("sig-000009", BARE, BARE), edge("nora", "plays", "harp", "sig-000001"), edge("kiln", "part_of", "kiln", "sig-000001")];
  beforeEach(() => putGraph(folder, LONELY, LINKS));

  it("are the signals and entities linked to nothing, the session aside", async () => {
    const found = await search({ orphans: true, order: "changed" });
    expect(ids(found.items).sort()).toEqual(["sig-000008", "sig-000009"]);
    expect(found.topics).toEqual([{ id: "kiln", name: "Kiln", type: "project", signals: 0 }, { id: "oboe", name: "Oboe", type: "tool", signals: 0 }]);
    expect(found).toMatchObject({ total: 2, topicsTotal: 2 });
    // About another session is linked.
    await putGraph(folder, LONELY, [...LINKS, edge("sig-000009", "involves", KNOWN)]);
    expect(ids((await search({ orphans: true })).items)).toEqual(["sig-000008"]);
  });

  it("go with words and every filter; an entity has only its name", async () => {
    expect(await search({ orphans: true, text: "ob" })).toMatchObject({ topics: [{ id: "oboe" }], items: [], topicsTotal: 1 });
    expect(await search({ orphans: true, text: "quizl" })).toMatchObject({ topics: [], topicsTotal: 0 });
    expect(await search({ orphans: true, text: "lamp" })).toMatchObject({ topics: [], total: 1 });
    const filters: [GraphSearchParams, string][] = [[{ project: "quizlab" }, "sig-000008"], [{ types: ["habit"] }, "sig-000008"], [{ from: "2026-11-30" }, "sig-000008"], [{ undated: true }, "sig-000009"]];
    for (const [params, expected] of filters) {
      const found = await search({ orphans: true, ...params });
      expect([ids(found.items), found.topics], JSON.stringify(params)).toEqual([[expected], []]);
    }
    await graph.dispute("sig-000009", true);
    expect(await search({ orphans: true, disputed: "only" })).toMatchObject({ items: [{ id: "sig-000009" }], total: 1, topics: [] });
  });

  it("come page by page, the entities first", async () => {
    const first = await search({ orphans: true, limit: 3 });
    const second = await search({ orphans: true, limit: 3, after: first.next ?? "" });
    expect([first, second].map(({ topics, items, topicsTotal, total }) => [topics.length, items.length, topicsTotal, total])).toEqual([[2, 1, 2, 2], [0, 1, 2, 2]]);
    expect(second.next).toBeNull();
  });

  it("are what was added lately too, as one list and in groups", async () => {
    const list = await oneList({ orphans: true });
    expect([ids(list.pieces).sort(), ids(list.topics), list.total, list.topicsTotal]).toEqual([["sig-000008", "sig-000009"], ["kiln", "oboe"], 2, 2]);
    const sessions = await bySession({ orphans: true });
    expect([sessions.sessions.map(({ signals }) => ids(signals)), sessions.topicsTotal]).toEqual([[["sig-000008", "sig-000009"]], 2]);
    expect((await byProject({ orphans: true })).projects.map(({ group, pieces }) => [group, ids(pieces)])).toEqual([["not known", ["sig-000009"]], ["quizlab", ["sig-000008"]]]);
    expect(await oneList({ orphans: true, group: "quizlab" })).toMatchObject({ pieces: [{ id: "sig-000008" }], topics: [], topicsTotal: 0 });
    expect(await oneList({})).toMatchObject({ topics: [], topicsTotal: 0 });
  });

  it("are found fast in a large graph", async () => {
    const many = Array.from({ length: 20_000 }, (_, i) => `sig-${String(i + 1).padStart(6, "0")}`);
    const topics = Array.from({ length: 2000 }, (_, i) => `topic-${i}`);
    await putGraph(
      folder,
      [entity(BARE, "session", "A talk"), ...topics.map((id) => entity(id, "concept", id)), ...many.map((id, i) => signal(id, `Text ${i} of many`))],
      many.flatMap((id, i) => from(id, BARE, i % 10 === 0 ? BARE : `topic-${i % 1000}`)),
    );
    await oneList({ limit: 1 });
    const began = performance.now();
    expect(await search({ orphans: true, order: "changed", by: "project" })).toMatchObject({ total: 2000, topicsTotal: 1100 });
    // Far above what it takes, for a loaded machine: a walk that is quadratic takes minutes.
    expect(performance.now() - began).toBeLessThan(3000);
  }, 30_000);
});

describe("a node", () => {
  it("is a signal with all of it, what it replaced, its sessions and its note", async () => {
    await graph.dispute("sig-000002", true);
    database.use((db) => db.prepare("INSERT INTO marks (kind, id, graph, note, marked_at) VALUES ('signal', 'sig-000002', ?, 'Not any more', '2026-12-20T10:00:00.000Z')").run(folder));
    expect((await reads.node({ id: "sig-000002" })).node).toMatchObject({
      kind: "signal", status: "disputed", confidence: "high", recurrence: 1, sources: ["11111111:s2"], note: null, document: null,
      sessions: [{ id: NAMED, inApp: false }], replaces: [{ id: "sig-000003" }], replacedBy: [], mark: { note: "Not any more", markedAt: "2026-12-20T10:00:00.000Z" },
    });
    expect((await reads.node({ id: "sig-000003" })).node).toMatchObject({ replacedBy: [{ id: "sig-000002" }, { id: "sig-000007" }], mark: null });
  });

  it("has a signal's neighbours in three groups, and every link among them once", async () => {
    const { neighbours } = await reads.node({ id: "sig-000001" });
    expect(neighbours).toMatchObject({
      linked: { items: [{ id: "sig-000005", status: "disputed", relations: ["contradicts"], bothHold: false }, { id: "sig-000006", relations: ["contradicts"] }], more: 0 },
      topics: { items: [{ id: "quizlab", rels: ["about"] }, { id: "nora", rels: ["about"] }], more: 0 },
      latest: { items: [], more: 0 },
    });
    // Of those that share a topic, neither replaced nor linked already.
    expect(ids(neighbours?.alike.items ?? []).sort()).toEqual(["sig-000002", "sig-000004", "sig-000007"]);
    expect(neighbours?.alike.items.find(({ id }) => id === "sig-000002")?.shared).toEqual([{ id: "quizlab", name: "QuizLab", type: "app" }]);
    expect(neighbours?.links.filter(({ rel }) => rel === "uses")).toEqual([{ from: "nora", to: "quizlab", rel: "uses", evidence: { id: "sig-000001", there: true } }]);
    expect(neighbours?.links).toContainEqual({ from: "sig-000005", to: "sig-000001", rel: "contradicts", evidence: null });
    expect((await reads.node({ id: "sig-000001", limit: 1 })).neighbours).toMatchObject({ linked: { more: 1 }, topics: { more: 1 }, alike: { items: [{}], more: 2 } });
  });

  it("says of a contradiction that both hold", async () => {
    await graph.bothHold(["sig-000001", "sig-000006"], true);
    expect((await reads.node({ id: "sig-000001" })).neighbours?.linked.items.map(({ id, bothHold }) => [id, bothHold])).toEqual([["sig-000005", false], ["sig-000006", true]]);
  });

  it("puts the most alike first", async () => {
    const topics = [entity("nora", "persona", "Nora"), entity("quizlab", "app", "QuizLab"), entity(BARE, "session", "A talk")];
    const texts = ["The quiz reads every question aloud to Nora.", "The release goes out on Fridays.", "Every question of the quiz is read aloud twice.", "Every question of the quiz is read aloud."];
    const all = texts.map((text, i) => signal(`sig-00000${i + 1}`, text));
    await putGraph(folder, [...topics, ...all], [...from("sig-000001", BARE, "quizlab"), ...from("sig-000002", BARE, "quizlab"), ...from("sig-000003", BARE, "quizlab"), ...from("sig-000004", BARE, "nora")]);
    const alike = (await reads.node({ id: "sig-000001" })).neighbours?.alike;
    expect(ids(alike?.items ?? [])).toEqual(["sig-000003", "sig-000002"]);
    expect(alike?.items[0]?.likeness).toBeGreaterThan(alike?.items[1]?.likeness ?? 1);
  });

  it("is a topic with its count, its latest signals and other topics; or a session; or none", async () => {
    expect(await reads.node({ id: "quizlab", limit: 1 })).toMatchObject({
      node: { kind: "entity", type: "app", aka: ["Quiz Laboratory"], note: "a quiz app", signals: { active: 3, replaced: 1, disputed: 1 }, types: [{ type: "fact", signals: 3 }, { type: "decision", signals: 1 }], session: null },
      neighbours: { linked: { items: [] }, alike: { items: [] }, topics: { items: [{ id: "nora", rels: ["uses"] }], more: 1 }, latest: { items: [{ id: "sig-000006", date: "2026-10-05", dateFrom: "session" }], more: 2 } },
    });
    expect((await reads.node({ id: "sqlite" })).neighbours?.links).toContainEqual({ from: "quizlab", to: "sqlite", rel: "built_with", evidence: { id: "sig-000098", there: false } });
    expect(await reads.node({ id: KNOWN })).toMatchObject({ node: { kind: "entity", type: "session", session: { name: "Reading aloud", inApp: true }, signals: { active: 2, disputed: 1 } } });
    expect(await reads.node({ id: "sig-000099" })).toMatchObject({ state: "ready", node: null, neighbours: null });
  });
});

it("answers of a new graph and of a refused one with their state and nothing else", async () => {
  for (const [put, state] of [[(): Promise<void> => rm(folder, { recursive: true }), { state: "new", problem: null }], [async (): Promise<void> => { await mkdir(folder); await writeFile(join(folder, "letter.txt"), "x"); }, { state: "refused", problem: expect.stringContaining("no graph in it") }]] as const) {
    await put();
    const seen = { ...state, folder: { path: folder, shown: "graph" }, signals: 0, entities: 0, links: 0 };
    expect(await reads.lately({})).toMatchObject({ ...seen, pieces: [], total: 0 });
    expect(await reads.search({ text: "read" })).toMatchObject({ ...seen, items: [], total: 0 });
    expect(await reads.node({ id: "nora" })).toMatchObject({ ...seen, node: null });
  }
});

it("reads a graph once for all who ask at the same time", async () => {
  const [a, b] = await Promise.all([graph.look(), graph.look()]);
  expect(a.graph).toBe(b.graph);
});

describe("the change notice", () => {
  it("comes when anybody changes the files, makes or replaces the folder, or another one is named, and else not", async () => {
    let path: string | null = folder;
    const changed = vi.fn();
    const watched = watchGraph({ folder: () => path, changed });
    const told = async (times: number): Promise<void> => {
      await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(times), { timeout: 8000, interval: 20 });
    };
    try {
      await graph.dispute("sig-000001", true);
      await told(1);
      await writeFile(join(folder, "views.html"), "x");
      path = join(root, "other");
      watched.look();
      await told(2);
      // Not there yet when it was named.
      await putGraph(path, NODES, EDGES);
      await told(3);
      await rm(path, { recursive: true });
      await told(4);
      path = null;
      watched.look();
      await told(5);
    } finally {
      watched.stop();
    }
  });
});
