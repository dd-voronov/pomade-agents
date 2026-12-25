// The knowledge graph's folder (T-081), through the built backend's API: a graph is taken as it is, a folder that is none is refused, and
// none of them is changed.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { snapshotFolder } from "../harness/sandbox.ts";
import { DEFAULT_GRAPH_FOLDER, SETTINGS_GRAPH_METHOD, SETTINGS_SET_GRAPH_FOLDER_METHOD, isGraphSettings, isSetGraphFolderResult } from "../src/shared/graph-settings.ts";
import { expect, test } from "./fixtures.ts";

const NODES = [
  { id: "quizlab", class: "entity", entity_type: "app", name: "QuizLab" },
  { id: "s-one", class: "entity", entity_type: "session", name: "Session one" },
  { id: "sig-000001", class: "signal", signal_type: "fact", value: "QuizLab asks questions.", confidence: "high", recurrence: 1, sources: ["one:s1"], status: "active" },
];
const EDGES = [
  { from: "sig-000001", to: "quizlab", rel: "about" },
  { from: "sig-000001", to: "s-one", rel: "extracted_from" },
];
const text = (lines: object[]): string => lines.map((line) => `${JSON.stringify(line)}\n`).join("");

test("the graph's folder is the usual one until another is named, and no folder is changed by it", async ({ sandbox, pomade, backend }) => {
  const read = async (): Promise<unknown> => pomade.fake.callApi(SETTINGS_GRAPH_METHOD).catch(() => null);
  await expect.poll(read, { message: backend.output(), timeout: 15_000 }).toMatchObject({ folder: { shown: DEFAULT_GRAPH_FOLDER }, usual: true, state: "new", off: null });
  expect(isGraphSettings(await read())).toBe(true);

  const [graph, letters] = [join(sandbox.workspace, "Mine/graph"), join(sandbox.workspace, "Mine/letters")];
  for (const folder of [graph, letters]) await mkdir(folder, { recursive: true });
  await writeFile(join(graph, "nodes.jsonl"), text(NODES));
  await writeFile(join(graph, "edges.jsonl"), text(EDGES));
  await writeFile(join(letters, "letter.txt"), "Dear Nora");
  const before = await snapshotFolder(join(sandbox.workspace, "Mine"));

  expect(await pomade.fake.callApi(SETTINGS_SET_GRAPH_FOLDER_METHOD, { folder: "Mine/letters" })).toEqual({ ok: false, reason: expect.stringContaining("it is not empty (it holds letter.txt)") });
  const set = await pomade.fake.callApi(SETTINGS_SET_GRAPH_FOLDER_METHOD, { folder: graph });
  expect(isSetGraphFolderResult(set)).toBe(true);
  expect(set).toMatchObject({ ok: true, settings: { folder: { shown: "Mine/graph" }, usual: false, state: "ready", problem: null, signals: 1, entities: 2, links: 2 } });
  expect(await snapshotFolder(join(sandbox.workspace, "Mine"))).toEqual(before);
});
