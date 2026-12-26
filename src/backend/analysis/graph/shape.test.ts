import { describe, expect, it } from "vitest";

import { isDate, lineFor, readGraph, versionProblem } from "./shape.ts";
import { EDGES, NODES, OLD_SESSION, edge, signal, textOf } from "./test-rig.ts";

const problemOf = (nodes: string, edges: string): string | null => {
  const read = readGraph(nodes, edges);
  return read.ok ? null : read.problem;
};
const withNode = (node: object): string | null => problemOf(textOf([...NODES, node]), textOf(EDGES));
const withEdge = (line: object): string | null => problemOf(textOf(NODES), textOf([...EDGES, line]));

describe("the shape of a graph", () => {
  it("takes a graph with unknown keys, unknown types of signal, a link there twice and an evidence that is gone", () => {
    expect(problemOf(textOf(NODES), textOf(EDGES))).toBeNull();
    expect(withEdge(edge("sig-000001", "about", "quizlab"))).toBeNull();
    expect(withEdge(edge("quizlab", "made_by", "nora", "sig-000999"))).toBeNull();
    expect(problemOf("", "")).toBeNull();
    // Written by hand: a blank line, Windows' line ends, no line break at the end.
    expect(problemOf(`${textOf(NODES).trimEnd().replaceAll("\n", "\r\n")}`, `\n${textOf(EDGES)}`)).toBeNull();
  });

  it("takes the optional keys of a signal", () => {
    const nodes = [...NODES, signal("sig-000006", "New.", { said: "2026-12-20", quote: "new", projects: ["quizlab"] })];
    const edges = [...EDGES, edge("sig-000006", "about", "quizlab"), edge("sig-000006", "supersedes", "sig-000001")];
    expect(problemOf(textOf(nodes), textOf(edges))).toMatch(/sig-000001 is superseded by an edge, and its status is active/);
    expect(problemOf(textOf(nodes.map((node) => ("id" in node && node.id === "sig-000001" ? { ...node, status: "superseded" } : node))), textOf(edges))).toBeNull();
  });

  it("takes the reason, what was refused and the mark of one occasion, and each of them empty", () => {
    const links = [edge("sig-000006", "about", "quizlab"), edge("sig-000006", "extracted_from", OLD_SESSION)];
    for (const more of [{ why: "It has to work on a train.", refused: ["a cloud database: it needs a network"], once: true }, { why: null, refused: [], once: false }, { refused: null, once: null }]) {
      expect(problemOf(textOf([...NODES, signal("sig-000006", "New.", { signal_type: "question", ...more })]), textOf([...EDGES, ...links])), JSON.stringify(more)).toBeNull();
    }
  });

  it.each([
    ["{", /nodes\.jsonl line 8: it is not a JSON object$/],
    [lineFor(signal("sig-7", "Short id.")), /cannot be the id of a signal/],
    [lineFor(signal("sig-000001", "Again.")), /line 8: the id sig-000001 is there already/],
    [lineFor(signal("sig-000007", " ")), /has no value/],
    [lineFor(signal("sig-000007", "A.", { recurrence: "1" })), /recurrence of sig-000007/],
    [lineFor(signal("sig-000007", "A.", { status: "old" })), /status of sig-000007 is none of active, superseded, disputed/],
    [lineFor(signal("sig-000007", "A.", { said: "yesterday" })), /said of sig-000007 is not a date/],
    [lineFor(signal("sig-000007", "A.", { projects: "quizlab" })), /projects of sig-000007/],
    [lineFor(signal("sig-000007", "A.", { why: 5 })), /why of sig-000007 is not a text/],
    [lineFor(signal("sig-000007", "A.", { refused: "a cloud database" })), /refused of sig-000007 is not a list of texts/],
    [lineFor(signal("sig-000007", "A.", { once: "yes" })), /once of sig-000007 is not true/],
    [lineFor(signal("sig-000007", "A.")), /sig-000007 is about nothing \(no edge about\) \(and 1 more\)/],
    ['{"id": "x", "class": "thing"}', /class of x is neither signal nor entity/],
    ['{"id": "x", "class": "entity", "entity_type": "app"}', /x has no name/],
  ])("refuses the node %s", (line, problem) => {
    expect(problemOf(`${textOf(NODES)}${line}\n`, textOf(EDGES))).toMatch(problem);
  });

  it.each([
    [edge("sig-000001", "about", "mars"), /edges\.jsonl line 11: it names mars, which is no node/],
    [edge("sig-000001", "extracted_from", "nora"), /no such link leaves a signal/],
    [edge("sig-000001", "supports", "nora"), /no such link leaves a signal/],
    [edge("nora", "about", "sig-000001", "sig-000001"), /from an entity to a signal/],
    [edge("nora", "Uses it", "quizlab", "sig-000001"), /no relation between entities/],
    [edge("nora", "likes", "quizlab"), /names the signal it comes from in evidence/],
    [{ from: "nora", to: "quizlab" }, /it lacks from, to or rel/],
  ])("refuses the edge %j", (line, problem) => {
    expect(withEdge(line)).toMatch(problem);
  });

  it("knows one version, and names another", () => {
    expect(versionProblem('{"shape": 1}')).toBeNull();
    expect(versionProblem('{"shape": 2}')).toMatch(/has version 2 of the shape, and this app knows version 1/);
    expect(versionProblem("{}")).toMatch(/names no version/);
    expect(withNode({ id: "a b", class: "entity", entity_type: "app", name: "A" })).toMatch(/cannot be the id of an entity/);
  });

  it("writes a line as the present files have it", () => {
    expect(lineFor({ a: "ü “q” \"x\"\n", b: [1, "2"], c: null, d: undefined, e: {}, f: [] })).toBe('{"a": "ü “q” \\"x\\"\\n", "b": [1, "2"], "c": null, "e": {}, "f": []}');
  });

  it("tells a date", () => {
    for (const date of ["2026-12-20", "2026-12-20T10:00:00Z", "2026-12-20T10:00:00.5+02:00"]) expect(isDate(date), date).toBe(true);
    for (const date of ["2026-02-30", "20 Dec", "2026-12-20T99:00", "", 5]) expect(isDate(date), String(date)).toBe(false);
  });
});
