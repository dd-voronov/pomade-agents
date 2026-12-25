import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readGraph, type Graph } from "./shape.ts";
import { SIMILAR_MAX, STRONG, openSimilarIndex, sameText, type SimilarIndex } from "./similar.ts";
import { EDGES, NODES, OLD_SESSION, edge, signal, textOf } from "./test-rig.ts";

let dir: string;
let index: SimilarIndex;
const graphOf = (nodes: object[], edges: object[]): Graph => {
  const read = readGraph(textOf(nodes), textOf(edges));
  if (!read.ok) throw new Error(read.problem);
  return read.value;
};
const graph = graphOf(NODES, EDGES);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "pa-graph-similar-"));
  index = openSimilarIndex(join(dir, "state/index.sqlite"));
});
afterEach(async () => {
  index.close();
  await rm(dir, { recursive: true, force: true });
});

describe("the search for similar signals", () => {
  it("finds the signal that says it in other words, and tells the very same text apart", () => {
    const [other, same, foreign] = index.search(graph, [
      { text: "Questions should be read aloud before Nora sees the answers of a quiz.", entities: ["nora"] },
      { text: "quizlab keeps its questions in one “SQLite” file, beside the settings", entities: [] },
      { text: "Zebras graze.", entities: ["quizlab"] },
    ]);
    expect(other?.similar[0]).toMatchObject({ id: "sig-000001", shared: ["nora"] });
    expect(other?.similar[0]?.likeness).toBeGreaterThan(STRONG);
    expect(other?.exact).toBeNull();
    expect(same?.exact).toBe("sig-000002");
    expect(same?.similar[0]?.id).toBe("sig-000002");
    expect(foreign).toMatchObject({ exact: null, similar: [], among: [] });
  });

  it("tells finds that are alike among themselves, and keeps none of them", () => {
    const twins = [{ text: "The timer beeps twice at noon.", entities: [] }, { text: "At noon the timer beeps twice.", entities: [] }];
    expect(index.search(graph, twins).map(({ among }) => among.map(({ at }) => at))).toEqual([[1], [0]]);
    expect(index.search(graph, twins.slice(0, 1))[0]?.among).toEqual([]);
  });

  it("puts a shared entity before a signal as near by its words, and gives twelve at most", () => {
    const many = Array.from({ length: 30 }, (_, i) => `sig-${String(100 + i).padStart(6, "0")}`);
    const big = graphOf(
      [...NODES, ...many.map((id) => signal(id, "The timer beeps at noon."))],
      [...EDGES, ...many.flatMap((id) => [edge(id, "about", id === "sig-000125" ? "nora" : "quizlab"), edge(id, "extracted_from", OLD_SESSION)])],
    );
    const [like] = index.search(big, [{ text: "A timer that beeps", entities: ["nora"] }]);
    expect(like?.similar).toHaveLength(SIMILAR_MAX);
    expect(like?.similar[0]?.id).toBe("sig-000125");
  });

  it("follows the graph, and makes a thrown away or damaged index again", async () => {
    const query = [{ text: "The lamp is green.", entities: [] }];
    expect(index.search(graph, query)[0]?.exact).toBeNull();
    const next = graphOf([...NODES, signal("sig-000006", "The lamp is green.")], [...EDGES, edge("sig-000006", "about", "nora"), edge("sig-000006", "extracted_from", OLD_SESSION)]);
    expect(index.search(next, query)[0]?.similar[0]?.id).toBe("sig-000006");
    for (const damage of [() => rm(join(dir, "state"), { recursive: true }), () => writeFile(join(dir, "state/index.sqlite"), "no database".repeat(1000))]) {
      index.close();
      await damage();
      expect(index.search(next, query)[0]?.similar[0]?.id).toBe("sig-000006");
    }
  });

  it("takes words that mean something to the search, and a text without words", () => {
    expect(index.search(graph, [{ text: 'NOT "quiz" OR (AND) NEAR* ^', entities: [] }, { text: "+ — ?", entities: [] }])).toHaveLength(2);
    expect(sameText("Costs 1.5, not “15”!")).toBe("costs 1.5 not 15");
  });
});
