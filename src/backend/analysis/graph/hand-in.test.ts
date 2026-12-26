import { describe, expect, it } from "vitest";

import { readHandIn, readPieces } from "./hand-in.ts";
import { SESSION, find, nameOf, piece } from "./test-rig.ts";

const problemsOf = (value: unknown): string[] => {
  const read = readHandIn(value);
  return read.ok ? [] : read.problems;
};
const ofFind = (more: object): string[] => problemsOf({ pieces: [piece([find("s1", "A.", more)])] });
const ofVerdict = (verdict: object): string[] => problemsOf({ pieces: [piece([find("s1", "A.")])], verdicts: [{ find: nameOf("s1"), ...verdict }] });

describe("the form of a hand-in", () => {
  it("takes finds alone, and fills in what may be left out", () => {
    const read = readHandIn({ pieces: [piece([find("s1", " A. ", { confidence: "medium", involves: ["nora", "quizlab"], projects: [] })])] });
    expect(read).toEqual({
      ok: true,
      value: {
        pieces: [{ session: { id: SESSION, agent: "claude", date: "2026-12-20", project: "quizlab" }, piece: 1, run: 1, finds: [{ id: "s1", type: "fact", text: "A.", confidence: "med", about: ["quizlab"], involves: ["nora"], projects: [] }], entities: [] }],
        verdicts: [],
        entities: [],
        links: [],
      },
    });
    expect(ofVerdict({ verdict: "new", reason: "because", about: ["nora"], supports: ["sig-000001"] })).toEqual([]);
  });

  it("takes the reason, what was refused and one occasion, and leaves out those that say nothing", () => {
    const groundsOf = (more: object): object => {
      const read = readPieces([piece([find("s1", "A.", { type: "question", ...more })])]);
      if (!read.ok) throw new Error(read.problems.join());
      const { why, refused, once } = read.value[0]?.finds[0] ?? {};
      return { why, refused, once };
    };
    expect(groundsOf({ why: " Trains have no network. ", refused: ["a cloud ", "a cloud"], once: true })).toEqual({ why: "Trains have no network.", refused: ["a cloud"], once: true });
    expect(groundsOf({ why: null, refused: [], once: null })).toEqual({});
  });

  it("tells every problem at once, each with its place", () => {
    const problems = problemsOf({
      pieces: [piece([find("s1", ""), find("s1", "B.", { type: "rumour", about: [] })], { session: { id: SESSION, agent: "claude" } })],
      verdicts: [{ find: "s1", verdict: "maybe" }],
      links: [{ from: "nora", to: "quizlab", rel: "Likes", evidence: "sig-000001" }],
      extras: 1,
    });
    expect(problems).toEqual([
      expect.stringMatching(/^The hand-in has an unknown key "extras"; it takes pieces, verdicts, entities, links$/),
      expect.stringMatching(/^pieces\[0\]\.finds\[0\] \(s1\) needs text/),
      expect.stringMatching(/^pieces\[0\]\.finds\[1\] \(s1\) needs about/),
      expect.stringMatching(/^pieces\[0\]\.finds\[1\] \(s1\) needs type, one of preference, .*remark; it has "rumour"$/),
      "pieces[0] has two finds with the id s1",
      "pieces[0].session needs date, a date like 2026-12-20; it has none",
      expect.stringMatching(/^verdicts\[0\] \(s1\) needs find, the name of a find like 7b5c3451-s01:s8; it has "s1"$/),
      expect.stringMatching(/^verdicts\[0\] \(s1\) needs verdict, one of new, repeat, replaces, contradicts/),
      expect.stringMatching(/^links\[0\] needs rel/),
      expect.stringMatching(/^links\[0\] needs evidence, the name of the find/),
    ]);
  });

  it.each([
    [{ said: "last week" }, /needs said, a date/],
    [{ quote: "x".repeat(2001) }, /has a quote of 2001 characters; it takes 2000/],
    [{ why: " " }, /has an empty why: leave it out when no reason was told/],
    [{ why: ["a"] }, /needs why, a text/],
    [{ why: "x".repeat(2001) }, /has a why of 2001 characters/],
    [{ refused: "a cloud" }, /has refused that is not a list/],
    [{ refused: ["a", ""] }, /has refused that is not a list of texts/],
    [{ refused: ["x".repeat(2001)] }, /has a text of 2001 characters in refused/],
    [{ once: false }, /has once that is false: it is true, or left out/],
    [{ about: "quizlab" }, /has about that is not a list/],
    [{ resembles: "that one" }, /needs resembles to be the id of a signal/],
    [{ confidence: "sure" }, /needs confidence, one of high, med, low; it has "sure"/],
  ])("refuses a find with %j", (more, problem) => {
    expect(ofFind(more)[0]).toMatch(problem);
  });

  it.each([
    [{ verdict: "repeat" }, /needs target, the signal or find it repeats/],
    [{ verdict: "replaces" }, /needs target, the signal or find it replaces/],
    [{ verdict: "new", target: "sig-000001" }, /is new and has a target/],
    [{ verdict: "repeat", target: "sig-000001", about: ["nora"] }, /is a repeat and has about/],
    [{ verdict: "new", involves: ["nora"] }, /has involves without about/],
    [{ verdict: "repeat", target: "sig-1" }, /needs target to be the id of a signal/],
  ])("refuses the verdict %j", (verdict, problem) => {
    expect(ofVerdict(verdict)[0]).toMatch(problem);
  });

  it("refuses what is no hand-in, the same piece twice, and too many finds", () => {
    for (const value of [null, [], "x"]) expect(problemsOf(value)[0]).toBe("The hand-in is not an object");
    expect(problemsOf({})).toEqual(["pieces is not a list"]);
    expect(problemsOf({ pieces: [piece([]), piece([])] })).toEqual(["pieces[1] is the same piece and run of the session as one before it"]);
    expect(readPieces([piece(Array.from({ length: 501 }, (_, i) => find(`s${i + 1}`, "A.")))])).toMatchObject({ ok: false, problems: [expect.stringMatching(/hold 501 finds; at most 500/)] });
  });
});
