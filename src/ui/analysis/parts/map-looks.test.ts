import { describe, expect, it } from "vitest";

import { lookIn } from "./map-looks.ts";

describe("the look that is drawn", () => {
  it("is the theme's with Auto, and else the one that was picked", () => {
    expect([lookIn("auto", "dark"), lookIn("auto", "light")]).toEqual(["night", "ink"]);
    for (const theme of ["dark", "light"] as const) expect([lookIn("night", theme), lookIn("ink", theme)]).toEqual(["night", "ink"]);
  });
});
