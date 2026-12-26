import { describe, expect, it } from "vitest";

import { decisions } from "./decisions.ts";

describe("what waits for a decision", () => {
  it("is suggestions and contradictions together, whichever is known", () => {
    expect(decisions(3, 2)).toBe(5);
    expect(decisions(3, null)).toBe(3);
    expect(decisions(null, 2)).toBe(2);
    expect(decisions(0, 0)).toBe(0);
    expect(decisions(null, null)).toBeNull();
  });
});
