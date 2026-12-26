import { describe, expect, it } from "vitest";

import { WORKS_MAX, pack, type Packable } from "./packing.ts";

const one = (name: string, tokens: number, project: string | null = "quizlab"): Packable & { name: string } => ({ name, tokens, source: name.slice(0, 1), project });
type One = ReturnType<typeof one>;
const packed = (most: number, all: [One, ...One[]], inOrder?: boolean): [string, boolean] => {
  const { works, full } = pack(all, most, inOrder);
  return [works.map(({ name }) => name).join(" "), full];
};

describe("what one agent gets together", () => {
  it.each<[string, One[], string, boolean]>([
    ["small ones together, with room left", [one("a1", 20), one("b1", 30)], "a1 b1", false],
    ["exactly what fits", [one("a1", 40), one("b1", 50)], "a1 b1", true],
    ["one that is too big by itself, alone", [one("a1", 120), one("b1", 1)], "a1", true],
    ["too big, and nothing else there", [one("a1", 120)], "a1", true],
    ["what does not fit is passed over", [one("a1", 50), one("b1", 60), one("c1", 30)], "a1 c1", true],
    ["pieces of the first source, then its project, then others", [one("a1", 20), one("b1", 20, "photobox"), one("c1", 20), one("a2", 20)], "a1 a2 c1 b1", false],
    ["sessions without a project belong together", [one("a1", 20, null), one("b1", 20), one("c1", 20, null)], "a1 c1 b1", false],
  ])("%s", (_, all, names, full) => {
    expect(packed(90, all as [One, ...One[]])).toEqual([names, full]);
  });

  it("is not many works, however small", () => {
    const many = Array.from({ length: WORKS_MAX + 2 }, (_, i) => one(`${i}`, 1));
    const { works, full } = pack(many as [One, ...One[]], 90);
    expect([works.length, full]).toEqual([WORKS_MAX, true]);
    expect(pack(many.slice(0, WORKS_MAX) as [One, ...One[]], 90).full).toBe(true);
  });

  it("goes no further in a source than what is left out, where the order counts", () => {
    const all: [One, ...One[]] = [one("a1", 50), one("a2", 60), one("a3", 10), one("b1", 20)];
    expect(packed(90, all)).toEqual(["a1 a3 b1", true]);
    expect(packed(90, all, true)).toEqual(["a1 b1", true]);
  });

  it("alone where a step has no limit of its own", () => {
    expect(packed(0, [one("a1", 5), one("b1", 5)])).toEqual(["a1", true]);
  });
});
