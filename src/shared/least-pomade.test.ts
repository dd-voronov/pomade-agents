import { expect, it } from "vitest";

import pkg from "../../package.json" with { type: "json" };
import { LEAST_POMADE, olderThan } from "./least-pomade.ts";

it("is what package.json says", () => {
  expect(pkg.engines.pomade).toBe(`>=${LEAST_POMADE}`);
});

it("compares versions by their numbers, a pre-release below its release", () => {
  expect(["0.5.12", "0.6.0-rc.1", "0.6.0", "0.10.0", "1.0.0"].map((version) => olderThan(version, "0.6.0"))).toEqual([true, true, false, false, false]);
  expect(olderThan("dev", "0.6.0")).toBe(false);
});
