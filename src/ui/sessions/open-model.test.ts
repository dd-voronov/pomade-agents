import { HostError } from "pomade-kit/sdk";
import { describe, expect, it } from "vitest";

import type { SessionReport } from "../../shared/providers.ts";
import type { Session } from "../../shared/sessions.ts";
import { testSession, testSummary } from "../../shared/test-sessions.ts";
import { notOpenedText, openHint, openKind, openLabel, openRefusal, openTooltip, openedText, pageNotOpenedText } from "./open-model.ts";

const NAMES = new Map([["alpha", "Alpha"]]);

const session = (patch: Partial<Session> = {}): Session =>
  testSession({
    summary: testSummary({ firstMessage: { text: "Fix the flaky spec", at: null } }),
    record: { id: "s1", provider: "claude-code", agent: "claude", status: "done" },
    attribution: { projects: ["alpha"], by: "folder", sharedFolder: false },
    ...patch,
  });

describe("Open / Resume", () => {
  it("opens the bound tab, a run's terminal, or resumes", () => {
    expect(openKind(session({ tab: { tabId: "t", projectId: "alpha" }, live: "idle" }))).toBe("tab");
    // A restored tab not revived yet runs nothing, and is still the session's tab.
    expect(openKind(session({ tab: { tabId: "t", projectId: "alpha" } }))).toBe("tab");
    expect(openKind(session({ live: "working" }))).toBe("run");
    expect(openKind(session())).toBe("resumed");
  });

  it("hints why it cannot be resumed, and what a new turn does to the status where it moves it", () => {
    const record = { id: "s1", provider: "claude-code", agent: "claude" } as const;
    const moves = "The status changes to Active when the agent starts a new turn.";
    for (const status of ["on-hold", "finished", "done"] as const) expect(openHint(session({ record: { ...record, status } }))).toBe(moves);
    for (const status of ["active", "done-skip"] as const) expect(openHint(session({ record: { ...record, status } }))).toBeNull();
    // A session a closed task made Done stays Done.
    expect(openHint(session({ record: { ...record, status: "done", closedTask: { id: "t-1", madeDone: true } } }))).toBeNull();
    expect(openHint(session({ tab: { tabId: "t", projectId: "alpha" } }))).toBeNull();
    expect(openHint(session({ hidden: "empty" }))).toBe("It holds no messages, so there is nothing to resume.");
  });

  it("refuses to resume a session read from a folder the user added, and nothing else of it", () => {
    const added = (over: Partial<Session> = {}): Session => session({ summary: testSummary({ addedFolder: "/old-mac/projects" }), ...over });
    const why = "Its transcript is in a folder you added. No agent looks there, so it cannot be resumed.";
    expect(openRefusal(added())).toBe(why);
    expect(openHint(added())).toBe(why);
    expect(openTooltip(added())).toBe(why);
    expect(openRefusal(added({ tab: { tabId: "t", projectId: "alpha" } }))).toBeNull();
    expect(openRefusal(session({}))).toBeNull();
    const gone = session({ agentGone: true });
    expect([openRefusal(gone), openTooltip(gone), openHint(gone)]).toEqual(Array(3).fill("This agent doesn’t exist anymore."));
    expect(openRefusal(session({ agentGone: true, tab: { tabId: "t", projectId: "alpha" } }))).toBeNull();
  });

  it("says what was done", () => {
    const active = session({ record: { id: "s1", provider: "claude-code", agent: "claude", status: "active" } });
    expect(openedText({ opened: "resumed", tabId: "t", session: active }, NAMES)).toBe("Resumed in a new agent tab in Alpha");
    const workspace = session({ attribution: { projects: [], by: "workspace", sharedFolder: false } });
    expect(openedText({ opened: "resumed", tabId: "t", session: workspace }, NAMES)).toBe("Resumed in a new agent tab in the Workspace");
    expect(openedText({ opened: "tab", tabId: "t", session: active }, NAMES)).toBe("Focused the open tab “Fix the flaky spec”");
    const run = session({ record: { id: "s1", provider: "claude-code", agent: "claude", status: "active", startedByRunner: { job: "Nightly" } } });
    expect(openedText({ opened: "run", tabId: null, session: run }, NAMES)).toBe("Opened the terminal of the run “Nightly”");
  });

  it("says why nothing was done: the backend's words, or plain ones when it did not answer", () => {
    expect(notOpenedText(new HostError("not-found", "Its agent “x” is not in the roster."))).toEqual({
      text: "The session was not opened. Its agent “x” is not in the roster.",
      reason: "Its agent “x” is not in the roster.",
    });
    expect(notOpenedText(new HostError("not-found", "Pomade did not find it in its agent's store — No session \"x\" of \"claude\""))).toEqual({
      text: "The session was not opened. Pomade did not find it in its agent's store.",
      reason: "Pomade did not find it in its agent's store — No session \"x\" of \"claude\"",
    });
    expect(notOpenedText(new HostError("app-not-responding", "timeout after 10000 ms")).text).toBe("The session was not opened. The app's backend did not answer in time.");
    expect(notOpenedText(new Error("boom")).text).toBe("The session was not opened. Something went wrong.");
  });
});

describe("a provider's page", () => {
  const PAGE = { screen: { screen: "bridge", key: "tools" } };
  const reported = (label: string, page: SessionReport["page"] = PAGE): Session["reported"] => ({
    app: "harbor",
    agent: "harbor-crew",
    member: "m",
    role: { id: "r", label, labelMany: label },
    task: null,
    group: "tools",
    startedBy: null,
    page,
  });

  it("opens before a tab, a run or a resume, with no hint; a report without a page changes nothing", () => {
    for (const patch of [{}, { live: "working" }, { tab: { tabId: "t", projectId: "alpha" } }, { hidden: "empty" }] satisfies Partial<Session>[]) {
      const at = session({ ...patch, reported: reported("First mate") });
      expect(openKind(at)).toBe("page");
      expect(openHint(at)).toBeNull();
    }
    const without = session({ reported: reported("Crewmate", null) });
    expect([openKind(without), openLabel(without), openTooltip(without)]).toEqual(["resumed", "Resume", "Resume the session in a new agent tab in its project (Enter)"]);
  });

  it("is not there for a session its provider runs now: it is no run's terminal, and cannot be resumed until it is over", () => {
    const running = session({ live: "working", reported: reported("Crewmate", null) });
    expect([openKind(running), openLabel(running), openHint(running)]).toEqual(["resumed", "Resume", "The app that started it runs it now, so it cannot be resumed."]);
    expect(openKind({ ...running, tab: { tabId: "t", projectId: "alpha" } })).toBe("tab");
    const run = session({ live: "working", reported: reported("Crewmate", null), record: { id: "s1", provider: "claude-code", agent: "claude", status: "active", startedByRunner: { job: "Nightly" } } });
    expect([openKind(run), openHint(run)]).toEqual(["run", null]);
    // Over, but run with the provider's own agent, which is none of the roster.
    const own = session({ reported: reported("Crewmate", null), summary: testSummary({ agent: "harbor-crew" }) });
    expect([openKind(own), openHint(own)]).toEqual(["resumed", "Its app runs it with an agent of its own, so it cannot be resumed in an agent tab."]);
  });

  it.each([
    ["First mate", "Open first mate"],
    ["Écrivain", "Open écrivain"],
    ["QA lead", "Open QA lead"],
    ["X-ray reader", "Open X-ray reader"],
    ["iOS diver", "Open iOS diver"],
  ])("is named after the role: %s", (label, text) => {
    expect(openLabel(session({ reported: reported(label) }))).toBe(text);
  });

  it("says in the tooltip whether it is a screen", () => {
    expect(openTooltip(session({ reported: reported("First mate") }))).toBe("Open the first mate’s screen (Enter)");
    expect(openTooltip(session({ reported: reported("QA lead", { tab: { route: "qa" } }) }))).toBe("Open the QA lead’s page (Enter)");
  });

  it.each([
    ["app-absent", "Harbor is not installed in Pomade, or cannot run."],
    ["not-found", "Harbor has no such page."],
    ["unknown-method", "This version of Pomade cannot open another app’s page."],
    ["invalid-params", "Something went wrong."],
  ] as const)("says why it was not opened: %s", (code, cause) => {
    expect(pageNotOpenedText("First mate", "Harbor", new HostError(code, "Pomade's words"))).toEqual({ text: `The first mate’s page was not opened. ${cause}`, reason: "Pomade's words" });
  });
});
