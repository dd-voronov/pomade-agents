import { describe, expect, it } from "vitest";

import { startingMessage } from "./analysis-starting.ts";
import { withoutPasteTags } from "./paste-tags.ts";
import { titleFrom } from "./session-title.ts";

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

  it("says what a session that leads an analysis does, pasted or not; one that only speaks of it keeps its words", () => {
    const reads = startingMessage("Analyze the sessions that are due.\n\n    pomade-agents analysis start");
    const work = startingMessage("Find out how the work could go better.\n\n    pomade-agents analysis start --stream work --project alpha");
    expect([reads, paste(reads), work, paste(work)].map(titleFrom)).toEqual(["Session analysis", "Session analysis", "How we work", "How we work"]);
    expect(titleFrom("Run pomade-agents analysis start --stream work")).toBe("Run pomade-agents analysis start --stream work");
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
