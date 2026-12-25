// `node killed-writing.ts <graph folder> <state folder> <session>`: writes one find after another into the graph, telling each once it
// is written, until it is killed. For `graph.test.ts`.

import { openKnowledgeGraph } from "./graph.ts";

const [folder = "", stateDir = "", session = ""] = process.argv.slice(2);
const graph = openKnowledgeGraph({ folder: () => ({ ok: true, path: folder }), workspace: null, stateDir });
for (let run = 1; run < 1000; run += 1) {
  const written = await graph.write({
    pieces: [{ session: { id: session, agent: "claude", date: "2026-12-20" }, piece: 1, run, finds: [{ id: "s1", type: "fact", text: `${session} run${run} word${run}`, confidence: "low", about: ["quizlab"] }] }],
    verdicts: [{ find: `${session.slice(0, 8)}-s01${run === 1 ? "" : `-${String(run).padStart(3, "0")}`}:s1`, verdict: "new", reason: "each is its own" }],
    entities: [{ id: "quizlab", name: "QuizLab", type: "app" }],
  });
  process.stdout.write(written.ok ? `${written.value.finds[0]?.find ?? ""}\n` : `refused: ${written.problems.join("; ")}\n`);
}
