import { describe, expect, it } from "vitest";

import { AREAS, areaOf, areaRoute, pageOf, type AreaId } from "./areas-model.ts";
import { viewFor, type TabViewName } from "./routes.ts";

const viewOf = (route: string): TabViewName => viewFor("tab", route) as TabViewName;
const area = (id: AreaId) => AREAS.find((one) => one.id === id) ?? AREAS[0]!;

describe("the areas of the bar", () => {
  it("find the area and the page of every route", () => {
    const cases: [route: string, area: AreaId | null, page: string | null][] = [
      ["", "sessions", "sessions"],
      ["sessions/s1/results", "sessions", "sessions"],
      ["sessions?agent=claude", "sessions", "sessions"],
      ["numbers", "sessions", "numbers"],
      ["roster/claude/skills", "roster", null],
      ["analysis", "analysis", "analysis/suggestions"],
      ["analysis/graph/sig-0012", "analysis", "analysis/graph"],
      ["settings", null, null],
    ];
    for (const [route, id, page] of cases) expect([areaOf(viewOf(route)), pageOf(viewOf(route), route)], route).toEqual([id, page]);
  });

  it("have pages whose routes lead back to them", () => {
    for (const { id, pages } of AREAS) for (const { route } of pages) expect([areaOf(viewOf(route)), pageOf(viewOf(route), route)]).toEqual([id, route]);
  });

  it("open where they were left, without a preset; the Roster at its list", () => {
    expect(areaRoute(area("analysis"), undefined)).toBe("analysis/suggestions");
    expect(areaRoute(area("analysis"), "analysis/graph/sig-0012")).toBe("analysis/graph/sig-0012");
    expect(areaRoute(area("sessions"), "sessions?agent=claude")).toBe("sessions");
    expect(areaRoute(area("roster"), "roster/claude/skills")).toBe("roster");
  });
});
