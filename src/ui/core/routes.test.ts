import { describe, expect, it } from "vitest";

import { NEW_AGENT_ROUTE, agentPageOf, analysisPageOf, analysisRoute, graphKeysOf, graphRoute, agentProjectOf, agentRoute, agentSessionsRoute, cloneSourceOf, isNewAgentRoute, newAgentRoute, selectedSessionOf, sessionOf, sessionResultsRoute, sessionsFilterRoute, sessionsPresetOf, sessionsProjectOf, sessionsRoute, viewFor, withSessionsProject } from "./routes.ts";

describe("viewFor", () => {
  it("shows Live now in the panel, whatever the route", () => {
    expect(viewFor("panel", "")).toBe("live-now");
    expect(viewFor("panel", "roster")).toBe("live-now");
  });

  it("shows the view a tab's route names", () => {
    expect(viewFor("tab", "sessions")).toBe("sessions");
    expect(viewFor("tab", "sessions/5b0e8f52-3c1d-4a7e-9f21-6d8c0b4a7e13")).toBe("sessions");
    expect(viewFor("tab", "roster")).toBe("roster");
    expect(viewFor("tab", "roster/claude-libra")).toBe("roster");
    expect(viewFor("tab", "settings")).toBe("settings");
    expect(viewFor("tab", "numbers")).toBe("numbers");
    for (const route of ["analysis", "analysis/graph", "analysis/graph/sig-0012", "analysis/nope"]) expect(viewFor("tab", route), route).toBe("analysis");
  });

  it("shows Sessions in a tab opened at the default or an unknown route", () => {
    expect(viewFor("tab", "")).toBe("sessions");
    expect(viewFor("tab", "rosters")).toBe("sessions");
    expect(viewFor("tab", "nope")).toBe("sessions");
    expect(viewFor("tab", "settingsx")).toBe("sessions");
    expect(viewFor("tab", "analysisx/graph")).toBe("sessions");
  });
});

describe("the Sessions route's selection", () => {
  it("names the selected session after `sessions/`", () => {
    expect(sessionsRoute("5b0e8f52-3c1d")).toBe("sessions/5b0e8f52-3c1d");
    expect(selectedSessionOf("sessions/5b0e8f52-3c1d")).toBe("5b0e8f52-3c1d");
    expect(sessionsRoute(null)).toBe("sessions");
  });

  it("round-trips an id with characters a route cannot hold as they are", () => {
    for (const id of ["a/b", "a b", "ünï", "%41"]) expect(selectedSessionOf(sessionsRoute(id))).toBe(id);
  });

  it("selects nothing on any other route", () => {
    for (const route of ["sessions", "", "sessions/", "roster/x", "sessions/a/b", "sessions/%E0", "sessionsx/a"]) expect(selectedSessionOf(route)).toBeNull();
  });
});

describe("the route of a session's results", () => {
  it("selects the session and opens its results", () => {
    expect(sessionResultsRoute("a/b")).toBe("sessions/a%2Fb/results");
    expect(sessionOf(sessionResultsRoute("a/b"))).toEqual({ id: "a/b", results: true });
    expect(sessionOf("sessions/s1")).toEqual({ id: "s1", results: false });
    expect(selectedSessionOf("sessions/s1/results")).toBe("s1");
  });

  it("is null for anything else after the id", () => {
    for (const route of ["sessions/s1/", "sessions/s1/facts", "sessions/s1/results/x", "sessions//results"]) expect(sessionOf(route), route).toBeNull();
  });
});

describe("the Analysis routes", () => {
  it("name a page, and what it opens there", () => {
    expect(analysisRoute("runs")).toBe("analysis/runs");
    expect(analysisPageOf("analysis/runs")).toEqual({ page: "runs", target: null });
    for (const target of ["sig-0012", "a/b?c", "ünï"]) expect(analysisPageOf(analysisRoute("graph", target))).toEqual({ page: "graph", target });
  });

  it("fall back to Suggestions, and to the page without a target", () => {
    for (const route of ["analysis", "analysis/", "analysis/nope", "analysis/nope/x"]) expect(analysisPageOf(route), route).toEqual({ page: "suggestions", target: null });
    for (const route of ["analysis/graph/", "analysis/graph/%E0", "analysis/graph/a/b"]) expect(analysisPageOf(route), route).toEqual({ page: "graph", target: null });
  });

  it("are no other view's", () => {
    for (const route of ["", "sessions", "numbers", "analysisx"]) expect(analysisPageOf(route), route).toBeNull();
  });
});

describe("the New agent route", () => {
  it("is `roster/new` exactly, in the Roster view", () => {
    expect(NEW_AGENT_ROUTE).toBe("roster/new");
    expect(isNewAgentRoute("roster/new")).toBe(true);
    expect(viewFor("tab", "roster/new")).toBe("roster");
    for (const route of ["roster", "roster/new/x", "roster/newer", "roster/claude-libra", "sessions/new"]) expect(isNewAgentRoute(route), route).toBe(false);
  });

  it("names the agent to clone after `?clone=`, never as an agent's page", () => {
    expect(newAgentRoute()).toBe("roster/new");
    expect(newAgentRoute("claude-libra")).toBe("roster/new?clone=claude-libra");
    expect(newAgentRoute("a b&c")).toBe("roster/new?clone=a+b%26c");
    expect(cloneSourceOf(newAgentRoute("a b&c"))).toBe("a b&c");
    expect(isNewAgentRoute("roster/new?clone=claude-libra")).toBe(true);
    expect(agentPageOf("roster/new?clone=claude-libra")).toBeNull();
    expect(viewFor("tab", "roster/new?clone=claude-libra")).toBe("roster");
    for (const route of ["roster/new", "roster/new?clone=", "roster/new?x=1", "roster/claude-libra", "sessions?clone=x"]) expect(cloneSourceOf(route), route).toBeNull();
  });
});

describe("the agent page's route", () => {
  it("names the agent and the tab after `roster/`", () => {
    expect(agentRoute("claude-libra", "permissions")).toBe("roster/claude-libra/permissions");
    expect(agentRoute("claude-libra")).toBe("roster/claude-libra/overview");
    expect(agentPageOf("roster/claude-libra/memory")).toEqual({ agent: "claude-libra", tab: "memory" });
  });

  it("opens Overview for a route with no tab or an unknown one", () => {
    expect(agentPageOf("roster/claude-libra")).toEqual({ agent: "claude-libra", tab: "overview" });
    expect(agentPageOf("roster/claude-libra/nope")).toEqual({ agent: "claude-libra", tab: "overview" });
  });

  it("round-trips an agent id with characters a route cannot hold as they are", () => {
    for (const id of ["a/b", "a b", "ünï", "%41"]) expect(agentPageOf(agentRoute(id, "sessions"))).toEqual({ agent: id, tab: "sessions" });
  });

  it("names no agent on the Roster, on the new-agent page or on any other route", () => {
    for (const route of ["roster", "roster/", "roster/new", "roster/new/overview", "sessions/a", "", "roster/a/overview/x", "roster/%E0/overview", "rosters/a"]) expect(agentPageOf(route)).toBeNull();
  });

  it("shows every agent-page route in the Roster view", () => {
    expect(viewFor("tab", agentRoute("claude-libra", "sessions"))).toBe("roster");
    expect(viewFor("tab", agentSessionsRoute("claude-libra", "alpha"))).toBe("roster");
  });
});

describe("the agent page's Sessions tab filtered to a project", () => {
  it("names the project after `sessions?project=`, and the plain tab route for none", () => {
    expect(agentSessionsRoute("claude-libra", "alpha")).toBe("roster/claude-libra/sessions?project=alpha");
    expect(agentSessionsRoute("claude-libra", null)).toBe("roster/claude-libra/sessions");
  });

  it("keeps the agent and the tab whatever the query says", () => {
    expect(agentPageOf("roster/claude-libra/sessions?project=alpha")).toEqual({ agent: "claude-libra", tab: "sessions" });
    expect(agentPageOf("roster/claude-libra/projects?project=alpha")).toEqual({ agent: "claude-libra", tab: "projects" });
  });

  it("reads the project back, URI-encoded ids included", () => {
    for (const project of ["alpha", "a/b&c=d", "ünï %41", "__workspace__"]) {
      expect(agentProjectOf(agentSessionsRoute("a b", project))).toBe(project);
    }
  });

  it("names no project on another tab, with no query, with an empty one, or on a route that is no agent's page", () => {
    for (const route of ["roster/a/sessions", "roster/a/sessions?", "roster/a/sessions?project=", "roster/a/sessions?other=1", "roster/a/memory?project=x", "roster?project=x", "sessions?project=x", "roster/new?project=x"]) {
      expect(agentProjectOf(route)).toBeNull();
    }
  });
});

describe("the Sessions route's preset filters", () => {
  it("names the agent and the project after `sessions?`", () => {
    expect(sessionsFilterRoute({ agent: "claude-libra" })).toBe("sessions?agent=claude-libra");
    expect(sessionsFilterRoute({ agent: "a", project: "p-1" })).toBe("sessions?agent=a&project=p-1");
    expect(sessionsFilterRoute({ startedBy: "pomade-crew" })).toBe("sessions?startedBy=pomade-crew");
    expect(sessionsFilterRoute({})).toBe("sessions");
  });

  it("round-trips ids with characters a route cannot hold as they are, and shows the Sessions view", () => {
    const preset = { agent: "a/b&c=d", project: "ünï %41", startedBy: "pomade-crew" };
    expect(sessionsPresetOf(sessionsFilterRoute(preset))).toEqual({ agent: preset.agent, startedBy: preset.startedBy });
    expect(sessionsProjectOf(sessionsFilterRoute(preset))).toBe(preset.project);
    expect(viewFor("tab", sessionsFilterRoute(preset))).toBe("sessions");
    expect(selectedSessionOf(sessionsFilterRoute(preset))).toBeNull();
  });

  it("presets nothing on any other route", () => {
    for (const route of ["sessions", "", "sessions?", "sessions?other=1", "sessions?project=p-1", "sessions/a", "roster?agent=a"]) expect(sessionsPresetOf(route)).toBeNull();
  });
});

describe("the project whose sessions a Sessions route lists", () => {
  it("stands beside the session, its results and the presets", () => {
    for (const route of ["sessions", "sessions/a%2Fb", "sessions/a%2Fb/results", "sessions?agent=claude"]) {
      const of = withSessionsProject(route, "p 1");
      expect(sessionsProjectOf(of), of).toBe("p 1");
      expect(sessionOf(of), of).toEqual(sessionOf(route));
      expect(sessionsPresetOf(of), of).toEqual(sessionsPresetOf(route));
      expect(viewFor("tab", of)).toBe("sessions");
      expect(withSessionsProject(of, null)).toBe(route);
      expect(sessionsProjectOf(withSessionsProject(of, "other"))).toBe("other");
    }
  });

  it("is none on another route, and on one that does not say", () => {
    for (const route of ["", "sessions", "sessions?project=", "sessions?agent=a", "roster/a/sessions?project=p", "numbers?project=p"]) expect(sessionsProjectOf(route), route).toBeNull();
    expect(withSessionsProject("", "p")).toBe("sessions?project=p");
    expect(withSessionsProject("", null)).toBe("");
  });
});

describe("the keys in the Graph's route", () => {
  it("stand beside the open node, and come back as they were", () => {
    const keys = [{ key: "session-name", value: 'step 5 & "more"' }, { key: "outcome", value: "repeat" }] as const;
    for (const node of [null, "sig-0012", "a/b?c"]) {
      const route = graphRoute(node, keys);
      expect([analysisPageOf(route), graphKeysOf(route)]).toEqual([{ page: "graph", target: node }, keys]);
    }
    expect(graphRoute(null)).toBe("analysis/graph");
  });

  it("are left out when they say nothing", () => {
    for (const route of ["analysis/graph", "analysis/graph?session-id=", "analysis/graph?outcome=added&other=1", "analysis/runs?outcome=new"]) expect(graphKeysOf(route), route).toEqual([]);
  });
});
