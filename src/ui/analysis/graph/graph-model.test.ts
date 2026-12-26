import { describe, expect, it } from "vitest";

import type { Neighbours, SignalNamed } from "../../../shared/graph-page.ts";
import { NO_FILTERS, aroundPiece, aroundTopic, changeText, emptyText, graphName, listParams, listTitle, piecesText, projectsText, stampText, typeText, type Look } from "./graph-model.ts";
import { walkBack, walkTo, walkedBefore } from "./look.ts";

const NOW = new Date(2026, 2, 1, 0, 30);
const look = (set: Partial<Look> = {}): Look => ({ ...NO_FILTERS, group: null, ...set });

describe("what the page asks for", () => {
  it("is all by its last change, what was replaced too", () => {
    expect(listParams(look(), NOW)).toEqual({ replaced: true, order: "changed" });
  });

  it("puts every filter together", () => {
    expect(listParams(look({ query: " oboe ", project: { id: "kiln", name: "Kiln" }, type: "idea", period: "yesterday", wrong: true, orphans: true, group: "session" }), NOW)).toEqual({
      replaced: true, order: "changed", text: "oboe", project: "kiln", types: ["idea"], from: "2026-02-28", disputed: "only", orphans: true, by: "session",
    });
  });

  it("counts a period in days of the user's calendar, today among them", () => {
    expect(listParams(look({ period: "week" }), NOW).from).toBe("2026-02-23");
    expect(listParams(look({ period: "month" }), NOW).from).toBe("2026-01-31");
    expect(listParams(look({ period: "none" }), NOW)).toEqual({ replaced: true, order: "changed", undated: true });
  });
});

describe("words", () => {
  it("say what the list is", () => {
    const heads: [Partial<Look>, string, string][] = [
      [{}, "Added or changed last", "Nothing in the graph matches."],
      [{ group: "project" }, "Added or changed last", "Nothing in the graph matches."],
      [{ query: "x" }, "Found", "Nothing in the graph matches."],
      [{ type: "idea" }, "Found", "Nothing in the graph matches."],
      [{ wrong: true }, "Marked as wrong", "Nothing is marked as wrong."],
      [{ wrong: true, query: "x" }, "Marked as wrong", "Nothing in the graph matches."],
      [{ orphans: true }, "Orphans", "Everything is linked to something."],
      [{ orphans: true, type: "idea" }, "Orphans", "Nothing in the graph matches."],
      [{ orphans: true, wrong: true }, "Orphans marked as wrong", "Nothing in the graph matches."],
    ];
    for (const [set, title, empty] of heads) expect([listTitle(look(set)), emptyText(look(set))], JSON.stringify(set)).toEqual([title, empty]);
  });

  it("name types, folders, days and projects", () => {
    expect(["preference", "not_accurate", "x-ray"].map(typeText)).toEqual(["Preference", "Not accurate", "X ray"]);
    expect(["/a/Graphs/Test", "/a/Main/", "/a/Notes", null].map(graphName)).toEqual(["Test graph", "Main graph", "Graph", "Graph"]);
    expect([null, [], [{ id: "a", name: "Kiln" }, { id: "b", name: "Choir" }]].map((one) => projectsText(one as never))).toEqual([null, "Everywhere", "Kiln, Choir"]);
    expect(stampText(null, NOW)).toBe("No date");
  });

  it("sum up a topic's pieces in one order, unknown types last", () => {
    expect(piecesText([{ type: "habit", signals: 2 }, { type: "technical", signals: 3 }, { type: "preference", signals: 1 }])).toBe("6 pieces: 1 preference, 3 technical, 2 habits");
    expect(piecesText([])).toBe("0 pieces");
  });

  it("tell what happened to a piece last", () => {
    const session = { id: "s", name: "A talk", date: null, inApp: true };
    const change = (what: string, more: object = {}): string => changeText({ change: { what, at: null, atFrom: null }, outcome: null, session, ...more } as never);
    expect(["added", "repeated", "replaced", "marked"].map((what) => change(what))).toEqual(["New", "Said again", "Replaced by a newer one", "Marked as wrong"]);
    expect([change("added", { session: null }), change("added", { outcome: { verdict: "replaces" } })]).toEqual(["From before", "Replaced an older one"]);
  });
});

describe("the picture", () => {
  const named = (id: string, status: SignalNamed["status"] = "active"): SignalNamed => ({ id, text: `Text ${id}`, type: "fact", date: null, status }) as SignalNamed;
  const linked = (id: string, relations: string[], more: object = {}): object => ({ ...named(id), relations, bothHold: false, ...more });
  const topic = (id: string): object => ({ id, name: id.toUpperCase(), type: "app", rels: ["about"], signals: 3 });
  const alike = (id: string, shared: string): object => ({ ...named(id), shared: [{ id: shared, name: shared.toUpperCase(), type: "app" }] });
  const around = (more: object): Neighbours => ({ linked: { items: [], more: 0 }, topics: { items: [], more: 0 }, alike: { items: [], more: 0 }, latest: { items: [], more: 0 }, links: [], ...more }) as unknown as Neighbours;
  const ids = (side: { id: string }[]): string[] => side.map(({ id }) => id);

  it("has linked pieces left and topics right, the relation read from the piece in the middle", () => {
    const { left, right, foot } = aroundPiece({ status: "active" }, around({
      linked: { items: [linked("a", ["replaced"]), linked("b", ["contradicts"]), linked("c", ["supports"]), linked("d", [], { status: "disputed" })], more: 0 },
      topics: { items: [topic("t")], more: 0 }, alike: { items: [alike("x", "t"), alike("y", "u")], more: 0 },
    }));
    expect(left.map(({ rel, clash }) => [rel, clash])).toEqual([["replaces", false], ["contradicts", true], ["supported by", false]]);
    expect(right.map(({ id, kind, rel }) => [id, kind, rel])).toEqual([["t", "topic", "about"], ["x", "alike", "also about T"]]);
    expect(foot).toBe("Linked to 3 pieces.");
  });

  it("does not warn of a contradiction that is settled", () => {
    const clash = (status: "active" | "superseded", more: object): boolean | undefined => aroundPiece({ status }, around({ linked: { items: [linked("a", ["contradicts"], more)], more: 0 } })).left[0]?.clash;
    expect([clash("active", {}), clash("active", { bothHold: true }), clash("superseded", {}), clash("active", { status: "superseded" })]).toEqual([true, false, false, false]);
  });

  it("without a linked piece has a topic on each side, and never more than three", () => {
    const { left, right, foot } = aroundPiece({ status: "active" }, around({ topics: { items: ["t", "u", "v", "w", "z"].map(topic), more: 0 }, alike: { items: [alike("x", "t"), alike("y", "u")], more: 0 } }));
    expect([left.length, right.length]).toEqual([3, 3]);
    expect([left[0]?.id, right[0]?.id]).toEqual(["t", "u"]);
    expect(foot).toBe("Not linked to another piece.");
  });

  it("shows nothing around a piece that shares only its session", () => {
    const { left, right } = aroundPiece({ status: "active" }, around({ alike: { items: [{ ...named("x"), shared: [{ id: "s", name: "A talk", type: "session" }] }], more: 0 } }));
    expect([left, right]).toEqual([[], []]);
  });

  it("says when more is linked than there is room for, and never shows one twice", () => {
    const { left, right, foot } = aroundPiece({ status: "active" }, around({ linked: { items: ["a", "b", "c", "d", "e", "f", "g"].map((id) => linked(id, ["supports"])), more: 4 } }));
    expect([...ids(left), ...ids(right)]).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(foot).toBe("Linked to 11 pieces, 6 of them here.");
  });

  it("of a topic has other topics left and its latest pieces around", () => {
    const { left, right, foot } = aroundTopic({ id: "t", type: "app", signals: { active: 9, replaced: 0, disputed: 0 } }, around({
      topics: { items: [topic("u"), topic("v"), topic("w")], more: 0 }, latest: { items: ["a", "b", "c", "d"].map((id) => named(id)), more: 5 },
      links: [{ from: "t", to: "u", rel: "runs_on" }, { from: "v", to: "t", rel: "part_of" }, { from: "w", to: "t", rel: "helps" }],
    }), NOW);
    expect(left.map(({ rel }) => rel)).toEqual(["runs on", "its part", "helps this"]);
    expect(ids(right)).toEqual(["a", "b", "c"]);
    expect(right[0]?.rel).toBe("Fact · no date");
    expect(foot).toBe("The latest 3 of 9 pieces.");
  });

  it("of a topic nothing is about says so", () => {
    const foot = (type: string): string => aroundTopic({ id: "t", type, signals: { active: 0, replaced: 0, disputed: 2 } }, around({}), NOW).foot;
    expect([foot("app"), foot("session")]).toEqual(["No piece is about it directly.", "No piece comes from it."]);
  });
});

it("a walk goes back step by step, and a node opened in another way has none", () => {
  walkTo("a", "b");
  walkTo("b", "c");
  expect(walkedBefore("c")).toEqual(["a", "b"]);
  expect(walkedBefore("x")).toEqual([]);
  expect([walkBack("c"), walkedBefore("b"), walkBack("b"), walkBack("a")]).toEqual(["b", ["a"], "a", null]);
  walkTo("a", "b");
  walkTo("x", "y");
  expect(walkedBefore("y")).toEqual(["x"]);
});
