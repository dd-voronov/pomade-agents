import type { ProjectRef } from "pomade-kit/protocol";
import { describe, expect, it } from "vitest";

import { countRows, liveRowKey, type LiveCrashedRow, type LiveGroupRow, type LiveRow, type LiveRunRow, type LiveTabRow, type StartedRole } from "../../shared/live-now.ts";
import { roleInText } from "../core/role-text.ts";
import { groupRowTarget, groupRowTooltip, groupRows, headerCount, notOpenedText, roleSections, rowAgent, rowTitle, rowTooltip, startedText } from "./live-now-model.ts";

const row = (tabId: string, patch: Partial<LiveTabRow> = {}): LiveTabRow => ({
  kind: "tab",
  tabId,
  project: "alpha",
  sessionId: null,
  agent: "claude",
  agentName: "Claude Code",
  state: "idle",
  since: "2026-11-24T10:00:00.000Z",
  name: null,
  firstMessage: null,
  ...patch,
});

const run = (id: string, patch: Partial<LiveRunRow> = {}): LiveRunRow => ({
  kind: "run",
  job: "nightly",
  run: id,
  name: "Nightly review",
  project: "alpha",
  sessionId: null,
  agent: "claude",
  agentName: "Claude Code",
  state: "working",
  since: "2026-11-24T10:00:00.000Z",
  terminal: `run:nightly:${id}`,
  ...patch,
});

const crashed = (sessionId: string, patch: Partial<LiveCrashedRow> = {}): LiveCrashedRow => ({
  kind: "crashed",
  sessionId,
  project: "alpha",
  agent: "claude",
  agentName: "Claude Code",
  state: "needs-you",
  since: "2026-11-24T10:00:00.000Z",
  name: null,
  firstMessage: null,
  ...patch,
});

/** The header over `rows`, with the backend's counts. */
const header = (rows: LiveRow[]): string => headerCount({ rows, ...countRows(rows) });

const MATE = { id: "first-mate", label: "First mate", labelMany: "First mates" };
const mate = (tabId: string, patch: Partial<LiveGroupRow> = {}): LiveGroupRow => ({
  kind: "group",
  tabId,
  focusable: false,
  project: "__workspace__",
  sessionId: `s-${tabId}`,
  agent: "claude",
  agentName: "Claude",
  state: "idle",
  since: "2026-11-24T10:00:00.000Z",
  app: "harbor",
  role: MATE,
  group: "g1",
  page: { screen: { screen: "bridge", key: "g1" } },
  started: [],
  ...patch,
});
const started = (label: string, working: number): StartedRole => ({ app: "harbor", role: { id: label, label, labelMany: `${label}s` }, working });

const project = (id: string, name: string): [string, ProjectRef] => [id, { id, kind: "project", name, root: `Projects/${id}` }];
const PROJECTS = new Map([project("alpha", "Alpha"), project("beta", "Beta"), project("gamma", "Gamma")]);

describe("Live now's groups", () => {
  it("puts the active project first and marks it current, then Projects panel order, the Workspace last", () => {
    const rows = [row("w", { project: "__workspace__" }), row("a"), row("g", { project: "gamma" }), row("b", { project: "beta" }), row("x", { project: "gone" })];
    const groups = groupRows(rows, "gamma", PROJECTS);
    expect(groups.map((g) => [g.project, g.name, g.current])).toEqual([
      ["gamma", "Gamma", true],
      ["alpha", "Alpha", false],
      ["beta", "Beta", false],
      ["gone", "gone", false],
      ["__workspace__", "Workspace", false],
    ]);
    expect(groupRows(rows, "__workspace__", PROJECTS)[0]).toMatchObject({ project: "__workspace__", current: true });
  });

  it("orders a project's rows Needs you → Waiting → Working → Idle, then the most recent first", () => {
    const rows = [
      row("idle-new", { since: "2026-11-24T10:05:00.000Z" }),
      row("waiting", { state: "waiting", since: "2026-11-24T07:00:00.000Z" }),
      crashed("crash", { since: "2026-11-24T08:30:00.000Z" }),
      row("working-old", { state: "working", since: "2026-11-24T09:00:00.000Z" }),
      row("needs", { state: "needs-you", since: "2026-11-24T08:00:00.000Z" }),
      row("working-new", { state: "working", since: "2026-11-24T10:01:00.000Z" }),
      row("idle-old"),
    ];
    expect(groupRows(rows, "alpha", PROJECTS)[0]?.rows.map(liveRowKey)).toEqual(["crashed:crash", "tab:needs", "tab:waiting", "tab:working-new", "tab:working-old", "tab:idle-new", "tab:idle-old"]);
  });

  it("puts a run that waits among the Needs you rows, and counts it", () => {
    const rows = [row("working", { state: "working" }), run("r", { state: "needs-you" })];
    expect(groupRows(rows, "alpha", PROJECTS)[0]?.rows.map((r) => r.kind)).toEqual(["run", "tab"]);
    expect(header(rows)).toBe("1 needs you");
  });

  it("places a run among the Working rows by its start", () => {
    const rows = [row("idle"), run("r-new", { since: "2026-11-24T10:03:00.000Z" }), row("needs", { state: "needs-you" }), row("working", { state: "working", since: "2026-11-24T10:02:00.000Z" })];
    expect(groupRows(rows, "alpha", PROJECTS)[0]?.rows.map(liveRowKey)).toEqual(["tab:needs", "run:nightly\0r-new", "tab:working", "tab:idle"]);
  });
});

describe("the sessions that work for a group", () => {
  it("stand in a section per provider and role, titled by the role's label for several, most urgent first, and under no project", () => {
    const lead = { id: "lead", label: "Team lead", labelMany: "Team leads" };
    const rows = [row("t"), mate("quay", { app: "quay" }), mate("lead", { role: lead }), mate("idle"), mate("needs", { state: "needs-you" }), mate("works", { state: "working" })];
    expect(roleSections(rows).map((s) => [s.title, s.rows.map((r) => r.tabId)])).toEqual([
      ["First mates", ["needs", "works", "idle"]],
      ["Team leads", ["lead"]],
      ["First mates", ["quay"]],
    ]);
    expect(groupRows(rows, "alpha", PROJECTS).map((g) => [g.project, g.rows.length])).toEqual([["alpha", 1]]);
    expect(roleSections([row("t"), run("r")])).toEqual([]);
    expect(header(rows)).toBe("1 needs you");
  });

  it("say how many of the sessions they started are working, in the provider's own words", () => {
    const text = (...roles: StartedRole[]): string => startedText(mate("m", { started: roles }));
    expect(text(started("Crewmate", 3))).toBe("3 crewmates working");
    expect(text(started("Crewmate", 1), started("Lead", 0))).toBe("1 crewmate working");
    expect(text(started("Crewmate", 3), started("Lead", 1))).toBe("4 sessions working");
    expect(text(started("Crewmate", 0))).toBe("no crewmates working");
    expect(text(started("Crewmate", 0), started("Lead", 0))).toBe("no sessions working");
    expect(text()).toBe("no sessions working");
    expect([roleInText("QA lead"), roleInText("Übersetzer"), roleInText("x")]).toEqual(["QA lead", "übersetzer", "x"]);
  });

  it("open the page the provider reported, else the tab, else the session when no tab strip holds the tab; the tooltip and the failure say which", () => {
    const now = new Date(2026, 10, 24, 12, 0);
    const since = new Date(2026, 10, 24, 9, 5).toISOString();
    const page = mate("m", { since, state: "working", started: [started("Crewmate", 3), started("Lead", 1)] });
    const tab = mate("m", { since, page: null, focusable: true });
    const session = mate("m", { since, page: null });
    expect([page, tab, session].map(groupRowTarget)).toEqual(["page", "tab", "session"]);
    // Run by its provider, in no tab.
    expect([mate("m", { tabId: null }), mate("m", { tabId: null, page: null })].map(groupRowTarget)).toEqual(["page", "session"]);
    expect(groupRowTooltip(page, "Learning", now)).toBe("First mate · Learning\nWorking since 09:05, 3 crewmates and 1 lead working — opens the first mate’s page");
    expect(groupRowTooltip(tab, "Learning", now)).toBe("First mate · Learning\nIdle since 09:05 — switches project and focuses the tab");
    expect(groupRowTooltip(session, "Learning", now)).toBe("First mate · Learning\nIdle since 09:05 — opens the session in Sessions");
    expect([page, tab, session].map(notOpenedText)).toEqual(["The first mate’s page was not opened.", "The first mate’s tab was not opened.", "The first mate’s session was not opened."]);
  });
});

describe("Live now's texts", () => {
  it("counts what needs you and what waits, and only without them what runs", () => {
    expect(header([])).toBe("");
    expect(header([row("a"), row("b", { state: "working" })])).toBe("2 running");
    expect(header([row("a", { state: "needs-you" }), row("b")])).toBe("1 needs you");
    expect(header([row("a", { state: "waiting" }), run("r1")])).toBe("1 waiting");
    expect(header([row("a", { state: "needs-you" }), crashed("s"), row("b", { state: "waiting" }), row("c")])).toBe("2 need you · 1 waiting");
  });

  it("shows a row's agent by its name — a run's marked unattended — and by its id only when the name is the id", () => {
    expect(rowAgent(row("a", { agent: "claude", agentName: "Claude" }))).toBe("Claude");
    expect(rowAgent(row("a", { agent: "claude-libra", agentName: "claude-libra" }))).toBe("claude-libra");
    expect(rowAgent(run("r1", { agent: "codex", agentName: "Codex" }))).toBe("unattended · Codex");
    expect(rowAgent(crashed("s", { agent: "codex", agentName: "Codex" }))).toBe("crashed · Codex");
  });

  it("names a row by its session's name, else its first message in grey, else the agent", () => {
    expect(rowTitle(row("a", { sessionId: "s", name: "G4 tickets", firstMessage: "hi" }))).toEqual({ text: "G4 tickets", unnamed: false });
    expect(rowTitle(row("a", { sessionId: "s", firstMessage: "why does it flicker" }))).toEqual({ text: "why does it flicker", unnamed: true });
    expect(rowTitle(row("a"))).toEqual({ text: "Claude Code", unnamed: false });
    expect(rowTitle(run("r1", { sessionId: "s" }))).toEqual({ text: "Nightly review", unnamed: false });
    expect(rowTitle(crashed("s", { firstMessage: "draw the beds" }))).toEqual({ text: "draw the beds", unnamed: true });
  });
});

describe("a row's tooltip", () => {
  const local = (d: number, h: number, m: number): string => new Date(2026, 10, d, h, m).toISOString();
  const now = new Date(2026, 10, 24, 12, 0);

  it("says since when as the rows and the detail panel do, then what the click does", () => {
    expect(rowTooltip(row("t", { state: "working", since: local(24, 9, 5) }), now)).toBe("Working since 09:05 — switches project and focuses the tab");
    expect(rowTooltip(row("t", { state: "needs-you", since: local(23, 18, 40) }), now)).toBe("Needs you since yesterday, 18:40 — switches project and focuses the tab");
    expect(rowTooltip(run("r", { since: local(3, 9, 5) }), now)).toBe("Working since Nov 3, 09:05 — opens the run’s terminal tab");
    expect(rowTooltip(run("r", { terminal: null, since: local(3, 9, 5) }), now)).toBe("Working since Nov 3, 09:05 — Runner did not say which terminal it runs in");
    expect(rowTooltip(row("t", { state: "waiting", since: local(24, 9, 5) }), now)).toBe("Waiting since 09:05 — switches project and focuses the tab");
    expect(rowTooltip(crashed("s", { since: local(23, 18, 40) }), now)).toBe("Needs you since yesterday, 18:40, when its agent crashed — resumes it in a new tab");
  });
});
