// The knowledge graph looked through (T-089), over the built backend: what was added lately, search, a node with its neighbours and the change notice,
// of a graph in the usual folder that another program then changes.

import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { BUILT_COMMAND } from "../harness/app.ts";
import { runCommand, shimEnv, shimHome } from "../harness/command-process.ts";
import { isContradictions, isGraphFound, isGraphLately, isGraphNodeAnswer } from "../src/shared/analysis-answers.ts";
import { ANALYSIS_CONTRADICTIONS_METHOD, ANALYSIS_MARK_METHOD, ANALYSIS_SETTLE_METHOD, type Contradictions } from "../src/shared/analysis-runs.ts";
import { GRAPH_CHANGED_EVENT, GRAPH_LATELY_METHOD, GRAPH_NODE_METHOD, GRAPH_SEARCH_METHOD, type GraphFound, type GraphLately, type GraphNodeAnswer } from "../src/shared/graph-page.ts";
import { DEFAULT_GRAPH_FOLDER } from "../src/shared/graph-settings.ts";
import { SESSIONS_GET_METHOD } from "../src/shared/sessions.ts";
import { apiServed, expect, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const TALK = "0c090000-0000-4000-8000-0000000000f1";
const GONE = "0c090000-0000-4000-8000-0000000000f2";
const AT = "2026-11-12T10:00:00.000Z";
const signal = (id: string, value: string, more: object = {}): object => ({ id, class: "signal", signal_type: "fact", value, confidence: "high", recurrence: 1, sources: [`0c090000-s01:s${Number(id.slice(4))}`], status: "active", ...more });
const link = (from: string, rel: string, to: string): object => ({ from, to, rel, evidence: null });
const NODES = [
  { id: "quizlab", class: "entity", entity_type: "app", name: "QuizLab" },
  { id: "nora", class: "entity", entity_type: "persona", name: "Nora" },
  { id: TALK, class: "entity", entity_type: "session", name: "Session 0c090000 (quizlab, 2026-11-12)" },
  { id: GONE, class: "entity", entity_type: "session", name: "An old talk" },
  signal("sig-000001", "Every question of the quiz is read aloud."),
  signal("sig-000002", "No question is read aloud, because Nora reads faster."),
  signal("sig-000003", "The release goes out on Fridays.", { said: "2026-11-01", quote: "on Fridays, never before", why: "Support is there on weekends.", refused: ["Mondays"], once: true }),
];
const EDGES = [
  link("sig-000001", "extracted_from", TALK),
  link("sig-000002", "extracted_from", TALK),
  link("sig-000003", "extracted_from", GONE),
  ...["sig-000001", "sig-000002", "sig-000003"].map((id) => link(id, "about", "quizlab")),
  link("sig-000002", "involves", "nora"),
  link("sig-000002", "contradicts", "sig-000001"),
];
const lines = (all: object[]): string => all.map((one) => `${JSON.stringify(one)}\n`).join("");

test.use({
  seed: {
    async into(sandbox) {
      const cwd = projectFolder(sandbox, "alpha");
      await claudeSession(sandbox, TALK, prompt("Read the questions aloud", AT, cwd) + answer({ model: "claude-opus-5-6", input: 10, at: AT, cwd, text: "Done." }));
      const folder = join(sandbox.workspace, DEFAULT_GRAPH_FOLDER);
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, "nodes.jsonl"), lines(NODES));
      await writeFile(join(folder, "edges.jsonl"), lines(EDGES));
    },
  },
});

test("a graph is looked through, marked, settled and followed when another program changes it", async ({ backend, pomade, sandbox, manifest }) => {
  const ask = async <T>(method: string, params: object = {}): Promise<T> => (await pomade.fake.callApi(method, params as never)) as T;
  const changes = (): number => pomade.fake.published.filter(({ name }) => name === GRAPH_CHANGED_EVENT).length;
  await apiServed(pomade, () => backend.output());
  await expect.poll(() => pomade.fake.callApi(SESSIONS_GET_METHOD, { id: TALK }).then(() => true, () => false), { message: backend.output(), timeout: 15_000 }).toBe(true);

  const lately = await ask<GraphLately>(GRAPH_LATELY_METHOD, { by: "session" });
  expect(lately).toMatchObject({
    folder: { path: join(sandbox.workspace, DEFAULT_GRAPH_FOLDER), shown: DEFAULT_GRAPH_FOLDER },
    state: "ready",
    databaseProblem: null,
    sessions: [
      { session: { id: TALK, name: "Read the questions aloud", date: "2026-11-12", inApp: true }, signals: [{ id: "sig-000001", dateFrom: "session" }, { id: "sig-000002" }] },
      { session: { id: GONE, name: "An old talk", date: null, inApp: false }, signals: [{ id: "sig-000003", date: "2026-11-01", outcome: null }] },
    ],
  });

  // What the pages ask for is what their guards take.
  for (const by of ["session", "project", undefined]) expect(isGraphLately(await ask(GRAPH_LATELY_METHOD, by === undefined ? {} : { by })), by).toBe(true);
  expect(isGraphFound(await ask(GRAPH_SEARCH_METHOD, { text: "aloud" }))).toBe(true);
  for (const id of ["sig-000002", "quizlab", TALK, "nobody"]) expect(isGraphNodeAnswer(await ask(GRAPH_NODE_METHOD, { id })), id).toBe(true);
  expect(isContradictions(await ask(ANALYSIS_CONTRADICTIONS_METHOD))).toBe(true);

  // The one session has a day, the other none.
  expect(await ask<GraphLately>(GRAPH_LATELY_METHOD)).toMatchObject({
    by: null,
    total: 3,
    pieces: [
      { id: "sig-000002", change: { what: "added", at: "2026-11-12", atFrom: "session", session: { id: TALK }, by: null } },
      { id: "sig-000001" },
      { id: "sig-000003", change: { what: "added", at: null, atFrom: null, session: { id: GONE } } },
    ],
  });

  const found = await ask<GraphFound>(GRAPH_SEARCH_METHOD, { text: "reading alo" });
  expect(found.items.map(({ id }) => id).sort()).toEqual(["sig-000001", "sig-000002"]);
  expect(found.items.flatMap(({ text, matches }) => matches.text.map(([from, to]) => text.slice(from, to)))).toEqual(expect.arrayContaining(["read", "aloud"]));
  expect(await ask<GraphNodeAnswer>(GRAPH_NODE_METHOD, { id: "sig-000001" })).toMatchObject({
    node: { kind: "signal", sessions: [{ id: TALK }], mark: null },
    neighbours: { linked: { items: [{ id: "sig-000002", relations: ["contradicts"] }] }, topics: { items: [{ id: "quizlab" }] }, alike: { items: [{ id: "sig-000003", shared: [{ id: "quizlab" }] }] } },
  });

  const open = async (): Promise<number> => (await ask<Contradictions>(ANALYSIS_CONTRADICTIONS_METHOD)).pairs.length;
  expect(await open()).toBe(1);
  expect(await ask(ANALYSIS_SETTLE_METHOD, { both: ["sig-000001", "sig-000002"] })).toEqual({ wrote: true });
  expect(await open()).toBe(0);
  await expect.poll(changes, { message: backend.output() }).toBe(1);
  await ask(ANALYSIS_MARK_METHOD, { kind: "signal", id: "sig-000003", wrong: true, note: "Any day now" });
  await expect.poll(changes).toBe(2);
  expect(await ask<GraphNodeAnswer>(GRAPH_NODE_METHOD, { id: "sig-000003" })).toMatchObject({ node: { status: "disputed", mark: { note: "Any day now" } } });
  expect(await ask<GraphLately>(GRAPH_LATELY_METHOD, { limit: 1 })).toMatchObject({ pieces: [{ id: "sig-000003", status: "disputed", change: { what: "marked", atFrom: "app" } }], next: expect.any(String) });
  expect(await ask<GraphLately>(GRAPH_LATELY_METHOD, { by: "project" })).toMatchObject({ by: "project", projects: expect.arrayContaining([expect.objectContaining({ project: expect.objectContaining({ id: "quizlab" }) })]) });
  expect(await ask<GraphFound>(GRAPH_SEARCH_METHOD, { text: "fridays" })).toMatchObject({ items: [], leftOut: { disputed: 1 } });

  const command = async (...args: string[]): Promise<unknown> => {
    const { code, stdout, stderr } = await runCommand(BUILT_COMMAND, ["graph", ...args], shimEnv(sandbox, manifest.id, await shimHome(sandbox), null));
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    return JSON.parse(stdout);
  };
  const grounds = { id: "sig-000003", why: "Support is there on weekends.", refused: ["Mondays"], once: true };
  expect(await command("show", "sig-000003")).toMatchObject({ node: grounds });
  expect(await command("search", "support", "weekends", "--disputed")).toMatchObject({ items: [grounds] });
  expect(await command("lately", "--limit", "1")).toMatchObject({ pieces: [grounds] });

  // Another program adds a topic.
  await appendFile(join(sandbox.workspace, DEFAULT_GRAPH_FOLDER, "nodes.jsonl"), lines([{ id: "piano", class: "entity", entity_type: "tool", name: "Piano" }]));
  await expect.poll(changes, { message: backend.output() }).toBe(3);
  expect(await command("show", "piano")).toMatchObject({ entities: 5, node: { kind: "entity", name: "Piano", signals: { active: 0 } } });
});
