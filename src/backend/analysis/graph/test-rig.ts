// A made-up graph and hand-ins for the graph's tests.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { EDGES_FILE, NODES_FILE } from "./folder.ts";
import { lineFor } from "./shape.ts";

export const OLD_SESSION = "11111111-0000-4000-8000-000000000001";
export const SESSION = "22222222-0000-4000-8000-000000000002";

const entity = (id: string, entity_type: string, name: string, more: object = {}): object => ({ id, class: "entity", entity_type, name, ...more });
export const signal = (id: string, value: string, more: object = {}): object => ({ id, class: "signal", signal_type: "fact", value, confidence: "high", recurrence: 1, sources: [`11111111:s${Number(id.slice(4))}`], status: "active", vault_ref: null, ...more });
export const edge = (from: string, rel: string, to: string, evidence: string | null = null): object => ({ from, to, rel, evidence });

export const NODES: object[] = [
  entity("nora", "persona", "Nora", { note: "learns Portuguese" }),
  entity("quizlab", "app", "QuizLab", { aka: ["Quiz Laboratory"], note: "a quiz app" }),
  entity(OLD_SESSION, "session", "Session 11111111 (quizlab, 2026-08-20)", { agent: "claude" }),
  signal("sig-000001", "Nora wants every quiz question to be read aloud by the app before the answers show."),
  signal("sig-000002", "QuizLab keeps its questions in one SQLite file beside the settings."),
  signal("sig-000003", "The release of QuizLab goes out on Fridays, after the full test run."),
  signal("sig-000005", "Nora’s cards are sorted by the day they were last answered wrongly.", { signal_type: "habit", confidence: "medium", extra: { kept: [1, "ü"] } }),
];
export const EDGES: object[] = [
  ...["sig-000001", "sig-000002", "sig-000003", "sig-000005"].flatMap((id) => [edge(id, "extracted_from", OLD_SESSION), edge(id, "about", id === "sig-000005" ? "nora" : "quizlab")]),
  edge("sig-000001", "involves", "nora"),
  edge("nora", "uses", "quizlab", "sig-000001"),
];
export const textOf = (lines: readonly object[]): string => lines.map((line) => `${lineFor(line)}\n`).join("");

export async function putGraph(folder: string, nodes: readonly object[] = NODES, edges: readonly object[] = EDGES): Promise<void> {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, NODES_FILE), textOf(nodes));
  await writeFile(join(folder, EDGES_FILE), textOf(edges));
}
export const textsIn = async (folder: string): Promise<{ nodes: string; edges: string }> => ({ nodes: await readFile(join(folder, NODES_FILE), "utf8"), edges: await readFile(join(folder, EDGES_FILE), "utf8") });

export const find = (id: string, text: string, more: object = {}): object => ({ id, type: "fact", text, confidence: "high", about: ["quizlab"], ...more });
export const piece = (finds: object[], more: object = {}): object => ({ session: { id: SESSION, agent: "claude", date: "2026-12-20", project: "quizlab" }, piece: 1, finds, ...more });
export const nameOf = (id: string): string => `22222222-s01:${id}`;
