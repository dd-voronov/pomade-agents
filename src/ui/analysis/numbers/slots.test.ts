import { describe, expect, it } from "vitest";

import type { NumbersWeek } from "../../../shared/numbers.ts";
import { rankedProjects, slotsFor } from "./slots.ts";
import { numbers } from "./test-numbers.ts";

const week = (costs: Record<string, number>): NumbersWeek => ({ monday: "2026-12-14", inPeriod: "whole", parts: Object.entries(costs).map(([key, costUsd]) => ({ key, ...numbers({ costUsd }) })) });

describe("the colors of the projects", () => {
  it("go by what the projects cost in the last twelve weeks, however many are shown", () => {
    const weeks = [week({ old: 900, garden: 1 }), ...Array.from({ length: 11 }, () => week({})), week({ garden: 5, quiz: 9, __workspace__: 99 })];
    expect(rankedProjects(weeks)).toEqual(["quiz", "garden", "old"]);
    expect(rankedProjects(weeks.slice(1))).toEqual(["quiz", "garden"]);
  });

  it("stay with a project whatever its rank becomes, and whether it is shown", () => {
    const first = slotsFor({}, ["a", "b", "c"]);
    expect(first).toEqual({ a: 1, b: 2, c: 3 });
    expect(slotsFor(first, ["c", "d", "a"])).toEqual({ a: 1, b: 2, c: 3, d: 4 });
  });

  it("are six: another among the first six takes that of the last one that is not", () => {
    const six = slotsFor({}, ["a", "b", "c", "d", "e", "f", "g"]);
    expect(Object.keys(six)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(slotsFor(six, ["g", "a", "b", "c", "d", "e", "f"])).toEqual({ a: 1, b: 2, c: 3, d: 4, e: 5, g: 6 });
    // `b`, not shown at all, before `f`, which is.
    expect(slotsFor(six, ["g", "a", "c", "d", "e", "h", "f"])).toMatchObject({ g: 2, h: 6 });
  });
});
