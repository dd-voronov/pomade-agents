import { describe, expect, it } from "vitest";

import { MOST_PLACES, chosen, firstPlaces, followed, pageNameOf, shownOf, steppedBack, type Places } from "./places.ts";
import { ALL_PROJECTS_TAB, ALL_SESSIONS, ownChoice, settledRoute } from "./sessions-project.ts";

const OWN = "alpha";
const routes = (places: Places): string[] => places.map(({ route }) => route);
const link = (places: Places, route: string): Places => followed(places, shownOf(places).key, route, OWN);
const from = (...all: [string, ...string[]]): Places => all.slice(1).reduce(link, firstPlaces(all[0], OWN));

describe("the way back", () => {
  it("grows by a link to another page, and is walked back one page at a time", () => {
    const places = from("analysis/runs", "sessions/s1/results", "analysis/graph/sig-1");
    expect(routes(places)).toEqual(["analysis/runs", "sessions/s1/results", "analysis/graph/sig-1"]);
    const once = steppedBack(places);
    expect(shownOf(once)).toBe(places[1]);
    const twice = steppedBack(once);
    expect(twice).toEqual([places[0]]);
    expect(steppedBack(twice)).toBe(twice);
  });

  it("does not grow by a step within a page, which the page before keeps the way to", () => {
    const places = link(from("analysis/runs", "sessions/s1/results"), "sessions/s2");
    expect(routes(places)).toEqual(["analysis/runs", "sessions/s2"]);
    expect(shownOf(places).key).toBe(shownOf(from("analysis/runs", "sessions/s1")).key);
    expect(routes(from("roster", "roster/claude/skills"))).toEqual(["roster/claude/skills"]);
    expect(routes(from("sessions", "numbers"))).toEqual(["sessions", "numbers"]);
  });

  it("ends when a page is chosen; the page that shows stays the same one", () => {
    const places = from("analysis/runs", "sessions/s1");
    expect(routes(chosen(places, "roster", OWN))).toEqual(["roster"]);
    expect(shownOf(chosen(places, "roster", OWN)).key).not.toBe(shownOf(places).key);
    const same = chosen(places, "sessions", OWN);
    expect(routes(same)).toEqual(["sessions"]);
    expect(shownOf(same).key).toBe(shownOf(places).key);
  });

  it("holds the latest pages only", () => {
    const pages = ["analysis/runs", "sessions/s1", "analysis/graph/x", "analysis/suggestions/1"] as const;
    const places = Array.from({ length: 3 * MOST_PLACES }, (_, i) => pages[i % pages.length] ?? "").reduce(link, firstPlaces("roster", OWN));
    expect(places).toHaveLength(MOST_PLACES);
    expect(new Set(places.map(({ key }) => key)).size).toBe(MOST_PLACES);
  });

  it("is not changed by a page that shows no more: it goes on in itself, and leads nowhere", () => {
    const places = from("sessions/s1", "analysis/graph/x");
    const { key } = places[0];
    expect(routes(followed(places, key, "sessions", OWN))).toEqual(["sessions", "analysis/graph/x"]);
    expect(followed(places, key, "settings", OWN)).toBe(places);
    expect(followed(places, 99, "settings", OWN)).toBe(places);
  });

  it("names every page", () => {
    const names = ["", "sessions/s1", "numbers", "roster/claude/skills", "analysis", "analysis/graph/x", "analysis/runs", "settings"].map(pageNameOf);
    expect(names).toEqual(["Sessions", "Sessions", "Numbers", "Roster", "Suggestions", "Graph", "Runs", "Settings"]);
  });
});

describe("whose sessions the list shows", () => {
  it("is the tab's own project at first, all in the Workspace and in the second tab", () => {
    const alpha = { id: "alpha" };
    expect(ownChoice({ project: alpha })).toBe("alpha");
    expect(ownChoice({ project: { id: "__workspace__" } })).toBe(ALL_SESSIONS);
    expect(ownChoice({ project: alpha, key: ALL_PROJECTS_TAB.key })).toBe(ALL_SESSIONS);
    expect(ownChoice({ project: alpha, key: "graph" })).toBe("alpha");
  });

  it("is named by the route, except the tab's own", () => {
    expect(settledRoute("sessions/s1", "alpha", "alpha")).toBe("sessions/s1");
    expect(settledRoute("sessions/s1", "beta", "alpha")).toBe("sessions/s1?project=beta");
    expect(settledRoute("sessions?project=alpha", "beta", "alpha")).toBe("sessions");
    expect(settledRoute("sessions?project=beta", "alpha", "alpha")).toBe("sessions?project=beta");
    expect(settledRoute("analysis/runs", "beta", "alpha")).toBe("analysis/runs");
  });

  it("stays over other pages, and from a route that names none", () => {
    let places = from("sessions?project=beta", "analysis/runs");
    places = chosen(places, "sessions", OWN);
    expect(shownOf(places)).toMatchObject({ route: "sessions?project=beta", project: "beta" });
    places = chosen(places, "sessions?project=alpha", OWN);
    expect(shownOf(places)).toMatchObject({ route: "sessions", project: "alpha" });
  });

  it("comes back with the list, and is kept by another page that is come back to", () => {
    const list = from("sessions/s1", "analysis/graph/x", "sessions/s2?project=beta");
    expect(shownOf(steppedBack(list))).toMatchObject({ route: "analysis/graph/x", project: "beta" });
    expect(shownOf(steppedBack(steppedBack(list)))).toMatchObject({ route: "sessions/s1", project: "alpha" });
  });
});
