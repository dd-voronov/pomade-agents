import { describe, expect, it } from "vitest";

import { aboutFind, compared } from "./words.ts";

describe("the user's words beside the better ones", () => {
  const changed = (yours: string, better: string): string[][] => Object.values(compared(yours, better)).map((words) => words.filter((word) => word.changed).map(({ text }) => text));
  it("marks what is not in both", () => {
    expect(changed("The tiles is still grey when I am go offline.", "The tiles are still grey when I go offline.")).toEqual([["is", "am"], ["are"]]);
    expect(compared("Please control it", "Please check it").better).toEqual([{ text: "Please ", changed: false }, { text: "check", changed: true }, { text: " it", changed: false }]);
  });
  it("marks a word that stayed amid a change with it", () => {
    expect(changed("I want to say big thanks to everybody who helped.", "A big thank you to everybody who helped.")).toEqual([["I want to say big thanks"], ["A big thank you"]]);
    expect(changed("I want discuss this today", "I want to discuss this today")).toEqual([[], ["to"]]);
  });
  it("marks nothing in another sentence, an empty or an endless one", () => {
    expect(changed("Blurry is fine, and the button is strange", "First tell me the size")).toEqual([[], []]);
    expect(changed("", "Something")).toEqual([[], []]);
    expect(changed("a ".repeat(500), "b ".repeat(500))).toEqual([[], []]);
  });
});

it("says what a find is a case of, and what the user changed of an agent's words", () => {
  const of = { habit: "preposition after a verb", situation: "to an agent", draft: { text: "It depends on you", change: "worse" as const, at: null } } as unknown as Parameters<typeof aboutFind>[0];
  expect(aboutFind(of)).toEqual(["Preposition after a verb · To an agent", "The agent wrote “It depends on you”, and the agent’s was better"]);
  expect(aboutFind({ habit: null, situation: "", draft: null })).toEqual([]);
});
