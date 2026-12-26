import { describe, expect, it } from "vitest";

import { titleFrom, withoutPasteTags } from "./session-title.ts";

const paste = (text: string): string => `<pasted_content id="d113">\n${text}\n</pasted_content id="d113">`;

describe("titleFrom", () => {
  it("is the first message as one line", () => {
    expect(titleFrom("  Read the\n\nquestions   aloud ")).toBe("Read the questions aloud");
  });

  it("is the pasted text without its tags, alone or among typed words", () => {
    expect(titleFrom(paste("Notes of the\nchoir evening"))).toBe("Notes of the choir evening");
    expect(titleFrom(`Look at this:\n${paste("Error 12")}\nand fix it`)).toBe("Look at this: Error 12 and fix it");
    expect(titleFrom("<pasted_content>\nold tags\n</pasted_content>")).toBe("old tags");
  });

  it("keeps a paste that was cut before its end, and tags of anything else", () => {
    expect(titleFrom('<pasted_content id="1">\nA very long letter…')).toBe("A very long letter…");
    expect(titleFrom("Why does <pasted> stay in <b>?")).toBe("Why does <pasted> stay in <b>?");
  });

  it("is null without a word", () => {
    for (const none of [null, undefined, "", " \n", paste("")]) expect(titleFrom(none)).toBeNull();
  });
});

describe("withoutPasteTags", () => {
  it("keeps the lines", () => {
    expect(withoutPasteTags(`${paste("one\ntwo")}\nthree`)).toBe("one\ntwo\n\nthree");
  });
});
