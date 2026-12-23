import { describe, expect, it } from "vitest";

import { worksForGroup, type ReportedAgent, type SessionReport } from "../../shared/providers.ts";
import type { Session } from "../../shared/sessions.ts";
import { testSession, testSummary } from "../../shared/test-sessions.ts";
import { STARTED_SHOWN, canMove, markInFull, markText, providerName, shownStarted, startedSessions, starterOf } from "./reported-model.ts";

const report = (patch: Partial<SessionReport> = {}): SessionReport => ({
  app: "harbor",
  agent: "harbor-crew",
  member: "member",
  role: { id: "diver", label: "Diver", labelMany: "Divers" },
  task: null,
  group: null,
  startedBy: null,
  page: null,
  ...patch,
});
const TASK = { id: "quiz-3", label: "QUIZ-3", title: "Shuffle the answers", closed: false };
const GROUPS = new Map([["tools", "Building tools"]]);

/** A session `startedBy` another one; its own member unless one is given. */
function session(id: string, startedBy: string | null, patch: { member?: string; live?: Session["live"]; at?: string; hidden?: Session["hidden"]; app?: string } = {}): Session {
  return testSession({
    id,
    summary: testSummary({ id, lastActiveAt: patch.at ?? "2026-11-17T10:00:00.000Z" }),
    live: patch.live ?? "closed",
    hidden: patch.hidden ?? null,
    reported: report({ member: patch.member ?? id, startedBy, app: patch.app ?? "harbor" }),
  });
}
const byId = (...sessions: Session[]) => new Map(sessions.map((s) => [s.id, s]));
const tree = (of: Session, all: Session[]) => startedSessions(of, all).map((s) => `${"-".repeat(s.depth)}${s.session.id}`);

describe("the mark", () => {
  it("is the task's label, and in full the role and the task", () => {
    const onTask = report({ task: TASK });
    expect([markText(onTask), markInFull(onTask, GROUPS), worksForGroup(onTask)]).toEqual(["QUIZ-3", "Diver · QUIZ-3", false]);
  });

  it("is the role's label for a group, which it names in full — by its id when Pomade does not know it", () => {
    const forGroup = report({ group: "tools" });
    expect([markText(forGroup), markInFull(forGroup, GROUPS), worksForGroup(forGroup)]).toEqual(["Diver", "Diver · Building tools", true]);
    expect(markInFull(report({ group: "gone" }), GROUPS)).toBe("Diver · gone");
  });

  it("is the role alone in a project with no task, and the task's for a task of a group", () => {
    expect([markText(report()), markInFull(report(), GROUPS), worksForGroup(report())]).toEqual(["Diver", "Diver", false]);
    const both = report({ task: TASK, group: "tools" });
    expect([markText(both), markInFull(both, GROUPS), worksForGroup(both)]).toEqual(["QUIZ-3", "Diver · QUIZ-3", false]);
  });

  it("names a provider by its agent, or by its app id", () => {
    const agent: ReportedAgent = { app: "harbor", agent: { id: "harbor-crew", name: "Harbor", role: "Works", icon: "<svg/>" }, present: false, idTaken: false };
    expect(providerName("harbor", new Map([["harbor", agent]]))).toBe("Harbor");
    expect(providerName("harbor", new Map())).toBe("harbor");
  });
});

describe("who started a session", () => {
  it("is the session it names, also one no provider reported", () => {
    const [mine, mate, diver] = [testSession({ id: "mine" }), session("mate", "mine"), session("diver", "mate")];
    expect(starterOf(diver, byId(mine, mate, diver))).toEqual({ session: mate });
    expect(starterOf(mate, byId(mine, mate, diver))).toEqual({ session: mine });
  });

  it("is none for one the user started, itself, or an unreported one", () => {
    expect(starterOf(session("a", null), byId())).toBeNull();
    const self = session("a", "a");
    expect(starterOf(self, byId(self))).toBeNull();
    expect(starterOf(testSession(), byId())).toBeNull();
  });

  it("is unknown for a session the app does not know or does not show", () => {
    expect(starterOf(session("a", "gone"), byId())).toBe("unknown");
    expect(starterOf(session("a", "b"), byId(session("b", null, { hidden: "empty" })))).toBe("unknown");
  });

  it("is each other in a loop", () => {
    const [a, b] = [session("a", "b"), session("b", "a")];
    expect(starterOf(a, byId(a, b))).toEqual({ session: b });
    expect(starterOf(b, byId(a, b))).toEqual({ session: a });
  });
});

describe("the sessions one started", () => {
  it("are those it started and those they started, each under its own, at work first, then the latest", () => {
    const mate = session("mate", null);
    const all = [
      mate,
      session("old", "mate", { at: "2026-11-10T10:00:00.000Z" }),
      session("new", "mate", { at: "2026-11-16T10:00:00.000Z" }),
      session("busy", "mate", { at: "2026-11-01T10:00:00.000Z", live: "idle" }),
      session("under", "busy"),
      session("other", null),
    ];
    expect(tree(mate, all)).toEqual(["busy", "-under", "new", "old"]);
    expect(tree(session("other", null), all)).toEqual([]);
  });

  it("end at a loop, each session once and never itself", () => {
    const all = [session("a", "c"), session("b", "a"), session("c", "b"), session("self", "self")];
    expect(tree(all[0] as Session, all)).toEqual(["b", "-c"]);
    expect(tree(all[3] as Session, all)).toEqual([]);
  });

  it("take in what an earlier session of the same member started, but not another app's member of that name", () => {
    const [before, after] = [session("m1", null, { member: "mate" }), session("m2", null, { member: "mate" })];
    const all = [before, after, session("a", "m1"), session("b", "m2"), session("m3", null, { member: "mate", app: "other" }), session("c", "m3")];
    expect(tree(after, all).sort()).toEqual(["a", "b"]);
    expect(tree(before, all).sort()).toEqual(["a", "b"]);
  });

  it("leave a hidden one out, not those it started", () => {
    const mate = session("mate", null);
    expect(tree(mate, [mate, session("blank", "mate", { hidden: "empty" }), session("a", "blank")])).toEqual(["-a"]);
  });

  it("are cut to the first ones, unless that hides one only", () => {
    const some = (n: number) => Array.from({ length: n }, (_, i) => ({ session: session(`s${i}`, null), depth: 0 }));
    expect(shownStarted(some(STARTED_SHOWN + 1), false)).toHaveLength(STARTED_SHOWN + 1);
    expect(shownStarted(some(STARTED_SHOWN + 2), false)).toHaveLength(STARTED_SHOWN);
    expect(shownStarted(some(STARTED_SHOWN + 2), true)).toHaveLength(STARTED_SHOWN + 2);
  });
});

it("offers Move to project on every session but a group's", () => {
  expect(canMove(testSession())).toBe(true);
  expect(canMove(testSession({ reported: report({ task: TASK, group: "tools" }) }))).toBe(true);
  expect(canMove(testSession({ reported: report({ group: "tools" }) }))).toBe(false);
});
