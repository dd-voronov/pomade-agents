import { describe, expect, it } from "vitest";

import { foundOptions } from "./filter-model.ts";

describe("the search in a filter's menu", () => {
  const options = ["Quiz Lab", "Bike repair", "Allotment list"].map((label) => ({ id: label, label }));
  const found = (query: string): string[] => foundOptions(options, query).map((option) => option.label);

  it("finds a label by its words, in any order and case", () => {
    expect(found("lab quiz")).toEqual(["Quiz Lab"]);
    expect(found(" LI ")).toEqual(["Allotment list"]);
    expect(found("quiz bike")).toEqual([]);
  });

  it("leaves all without words", () => {
    expect(found("")).toHaveLength(3);
    expect(found("  ")).toHaveLength(3);
  });
});
