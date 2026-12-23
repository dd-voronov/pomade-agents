import { describe, expect, it } from "vitest";

import { isProviderAgentsAnswer, isSessionReport, startedByChain, type SessionReport } from "./providers.ts";
import { isSession, type Session } from "./sessions.ts";
import { testSession } from "./test-sessions.ts";

const REPORT: SessionReport = {
  app: "harbor",
  agent: "harbor-crew",
  member: "crewmate:quiz-3",
  role: { id: "crewmate", label: "Crewmate", labelMany: "Crewmates" },
  task: { id: "quiz-3", label: "QUIZ-3", closed: false },
  group: null,
  startedBy: null,
  page: { tab: { route: "task/quiz-3" } },
};

const started = (id: string, startedBy: string | null): Session => testSession({ id, reported: { ...REPORT, startedBy } });
const chain = (sessions: Session[], id: string): string[] => {
  const get = (one: string): Session | undefined => sessions.find((s) => s.id === one);
  const first = get(id);
  return first === undefined ? [] : startedByChain(first, get).map((s) => s.id);
};

describe("who started a session", () => {
  it("is a chain of any length, up to a session no provider reported or one not known", () => {
    const list = [testSession({ id: "mine" }), started("a", "mine"), started("b", "a"), started("c", "b"), started("d", "gone")];
    expect(chain(list, "c")).toEqual(["b", "a", "mine"]);
    expect(chain(list, "d")).toEqual([]);
    expect(chain(list, "mine")).toEqual([]);
  });

  it("ends in a loop, one through the session itself or one above it", () => {
    const list = [started("a", "b"), started("b", "a"), started("c", "a"), started("self", "self")];
    expect(chain(list, "a")).toEqual(["b"]);
    expect(chain(list, "c")).toEqual(["a", "b"]);
    expect(chain(list, "self")).toEqual([]);
  });
});

describe("what crossed the broker", () => {
  it("takes a session with a whole report or none, and refuses a part of one", () => {
    expect(isSession(testSession({ reported: REPORT }))).toBe(true);
    expect(isSession({ ...testSession(), reported: undefined })).toBe(false);
    for (const patch of [{ app: "" }, { member: undefined }, { role: { id: "r", label: "R" } }, { task: { id: "t", label: "T" } }, { page: {} }, { startedBy: undefined }]) {
      expect(isSessionReport({ ...REPORT, ...patch }), JSON.stringify(patch)).toBe(false);
    }
  });

  it("takes provider agents whose agent is the kit's", () => {
    const one = { app: "harbor", agent: { id: "harbor-crew", name: "Harbor", role: "Works", icon: "<svg/>" }, present: true, idTaken: false };
    const answer = { epoch: "e", revision: 1, agents: [one] };
    expect(isProviderAgentsAnswer(answer)).toBe(true);
    expect(isProviderAgentsAnswer({ ...answer, agents: [{ ...one, agent: { id: "x" } }] })).toBe(false);
    expect(isProviderAgentsAnswer({ ...answer, agents: [{ ...one, present: undefined }] })).toBe(false);
    expect(isProviderAgentsAnswer({ agents: [] })).toBe(false);
  });
});
