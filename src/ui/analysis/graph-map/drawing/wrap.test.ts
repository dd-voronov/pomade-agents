import { describe, expect, it } from "vitest";

import { linesOf } from "./wrap.ts";

const measure = (text: string): number => text.length * 6;

describe("the lines of a text", () => {
  it("breaks between words, and says that there is more", () => {
    expect(linesOf("Rows keep their order", 80, 3, measure)).toEqual(["Rows keep", "their order"]);
    expect(linesOf("One two three four five six, seven eight", 60, 2, measure)).toEqual(["One two", "three four…"]);
    expect(linesOf("Nora said so, and that was all of it", 80, 1, measure)).toEqual(["Nora said so…"]);
  });

  it("cuts a word that is longer than a line", () => {
    const [line] = linesOf("/Users/me/projects/quizlab/src/very/long/path.ts", 90, 3, measure);
    expect(line).toMatch(/^\/Users\/me.*…$/);
    expect(measure(line ?? "")).toBeLessThanOrEqual(90);
  });
});
