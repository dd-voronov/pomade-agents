import { describe, expect, it } from "vitest";

import type { AgentTabChange, AgentTabInfo, AgentTabSessionChange } from "pomade-kit/protocol";

import { SESSION_NAME_MAX, type Session, type SessionRecord, type SessionsChanged } from "../../shared/sessions.ts";
import { forkName, startTabTitles, type TabTitlesOptions } from "./tab-titles.ts";

type Sessions = TabTitlesOptions["sessions"];

/** Sessions by id: a record (`name` set or not), `null` for one without a record yet, a string for an unusable record. */
function fakeSessions(initial: Record<string, { name?: string } | null | string>) {
  const known = new Map(Object.entries(initial));
  const changeListeners = new Set<(changed: SessionsChanged) => void>();
  const nameListeners = new Set<(id: string, name: string | null) => void>();
  const renamed: [string, string | null][] = [];
  const forks: [id: string, parent: string, name: string | null][] = [];
  const sessions: Sessions = {
    get(id) {
      if (!known.has(id)) return undefined;
      const held = known.get(id);
      const record = held === null || typeof held === "string" ? null : ({ id, ...held } as SessionRecord);
      return { id, record, recordProblem: typeof held === "string" ? held : null } as Session;
    },
    async rename(id, name) {
      renamed.push([id, name]);
      known.set(id, name === null ? {} : { name });
      for (const listener of nameListeners) listener(id, name);
      return sessions.get(id) as Session;
    },
    async nameUnnamed(id, name) {
      if (sessions.get(id)?.record?.name === undefined) return sessions.rename(id, name);
      for (const listener of nameListeners) listener(id, sessions.get(id)?.record?.name ?? null);
      return sessions.get(id) as Session;
    },
    async recordFork(id, parent, name) {
      forks.push([id, parent, name]);
      known.set(id, name === null ? {} : { name });
      for (const listener of nameListeners) listener(id, name);
      return sessions.get(id) as Session;
    },
    onChange(listener) {
      changeListeners.add(listener);
      return () => changeListeners.delete(listener);
    },
    onNameChange(listener) {
      nameListeners.add(listener);
      return () => nameListeners.delete(listener);
    },
  };
  return {
    sessions,
    renamed,
    forks,
    /** A session gets (or changes) its record; the sessions tell their listeners. */
    set(id: string, value: { name?: string } | null | string) {
      known.set(id, value);
      for (const listener of changeListeners) listener({ epoch: "e", revision: 1 });
    },
  };
}

function tab(tabId: string, patch: Partial<AgentTabInfo> = {}): AgentTabInfo {
  return { tabId, projectId: "alpha", agentId: "claude", cwd: "/ws/Projects/alpha", launchedAt: null, sessionId: null, title: "Claude", titleSource: "default", unnamed: false, state: "idle", ...patch };
}

function setup(initial: Parameters<typeof fakeSessions>[0]) {
  const fake = fakeSessions(initial);
  const titled: [string, string | null][] = [];
  const titles = startTabTitles({ sessions: fake.sessions, log: () => undefined });
  titles.connect(async (tabId, title) => {
    titled.push([tabId, title]);
  });
  const change = (t: AgentTabInfo, ...changes: AgentTabChange[]): void => titles.changed(t, changes);
  /** The tab moved to another session, and Pomade said why. */
  const moved = (t: AgentTabInfo, cause: AgentTabSessionChange["cause"], previousSessionId: string | null): void => titles.changed(t, ["session"], { cause, previousSessionId });
  return { ...fake, titles, titled, change, moved };
}

describe("tab titles", () => {
  it("retitles every tab bound to a renamed session, with null for an unnamed one, and leaves a tab that shows it alone", async () => {
    const { titles, titled, sessions } = setup({ s: {}, other: {} });
    titles.list([tab("t1", { sessionId: "s", unnamed: true }), tab("t2", { sessionId: "other", unnamed: true })]);
    expect(titled).toEqual([]);

    await sessions.rename("s", "G4 agents grill");
    await sessions.rename("s", null);
    expect(titled).toEqual([
      ["t1", "G4 agents grill"],
      ["t1", null],
    ]);
  });

  it("renames the session when the user renames its tab, and not when the app or the default retitles it", async () => {
    const { titles, renamed, change, titled } = setup({ s: { name: "G4 agents grill" } });
    titles.list([tab("t", { sessionId: "s", title: "G4 agents grill", titleSource: "app" })]);
    change(tab("t", { sessionId: "s", title: "G4 tickets", titleSource: "user" }), "title");
    expect(renamed).toEqual([["s", "G4 tickets"]]);
    // The tab already shows the new name: no retitle back.
    expect(titled).toEqual([]);

    change(tab("t", { sessionId: "s", title: "Other", titleSource: "app" }), "title");
    change(tab("t", { sessionId: "s", title: "Claude", titleSource: "default", unnamed: true }), "title");
    expect(renamed).toEqual([["s", "G4 tickets"]]);
  });

  it("marks the tab unnamed when /clear binds a new session, once that session has its record, and keeps the old session's name", () => {
    const { titles, change, titled, renamed, set } = setup({ old: { name: "G4 tickets" } });
    titles.list([tab("t", { sessionId: "old", title: "G4 tickets", titleSource: "user" })]);
    change(tab("t", { sessionId: "new", title: "G4 tickets", titleSource: "user" }), "session");
    expect(titled).toEqual([]);
    set("new", null);
    expect(titled).toEqual([]);
    set("new", {});
    expect(titled).toEqual([["t", null]]);
    expect(renamed).toEqual([]);
  });

  it("shows the session's name when an in-session /resume binds a named session, and when a resume opens a tab on it", () => {
    const { titles, change, titled } = setup({ a: {}, named: { name: "Release notes" } });
    titles.list([tab("t", { sessionId: "a", unnamed: true })]);
    change(tab("t", { sessionId: "named", unnamed: true }), "session");
    change(tab("r", { sessionId: "named" }), "opened");
    expect(titled).toEqual([
      ["t", "Release notes"],
      ["r", "Release notes"],
    ]);
  });

  it("names a fork after the session its tab was on, once it has its record, and records which one that was", () => {
    const { titles, moved, titled, renamed, forks, set } = setup({ old: { name: "G4 tickets" } });
    titles.list([tab("t", { sessionId: "old", title: "G4 tickets", titleSource: "user" })]);
    moved(tab("t", { sessionId: "new", title: "G4 tickets", titleSource: "user" }), "fork", "old");
    set("new", null);
    expect(forks).toEqual([]);
    set("new", {});
    expect(forks).toEqual([["new", "old", "G4 tickets (fork)"]]);
    expect(titled).toEqual([["t", "G4 tickets (fork)"]]);
    expect(renamed).toEqual([]);
  });

  it("leaves a fork of an unnamed session unnamed, and names one after the title the user gave its tab before it had a record", () => {
    const { moved, change, titled, forks, set } = setup({ plain: {} });
    moved(tab("t", { sessionId: "a" }), "fork", "plain");
    set("a", {});
    moved(tab("u", { sessionId: "b" }), "fork", "plain");
    change(tab("u", { sessionId: "b", title: "Second try", titleSource: "user" }), "title");
    set("b", {});
    expect(forks).toEqual([
      ["a", "plain", null],
      ["b", "plain", "Second try"],
    ]);
    expect(titled).toEqual([["t", null]]);
  });

  it("keeps a fork's name within the longest a session can have", () => {
    expect(forkName("x".repeat(SESSION_NAME_MAX - 7))).toHaveLength(SESSION_NAME_MAX);
    expect(forkName("x".repeat(SESSION_NAME_MAX))).toBe(`${"x".repeat(SESSION_NAME_MAX - 7)} (fork)`);
    expect(forkName(`${"x".repeat(SESSION_NAME_MAX - 8)}🙂🙂`)).toBe(`${"x".repeat(SESSION_NAME_MAX - 8)} (fork)`);
  });

  it("marks a cleared session's tab unnamed even when it did not know the session before; a resume, a first and an unknown change go as without a cause", () => {
    const hand = { title: "By hand", titleSource: "user" } as const;
    const { moved, titled, renamed, forks } = setup({ cleared: {}, first: {}, named: { name: "Release notes" }, unsure: {} });
    moved(tab("t1", { sessionId: "cleared", ...hand }), "clear", null);
    moved(tab("t2", { sessionId: "first", ...hand }), "first", null);
    moved(tab("t3", { sessionId: "named", ...hand }), "resume", null);
    moved(tab("t4", { sessionId: "unsure" }), "unknown", "named");
    expect(titled).toEqual([
      ["t1", null],
      ["t3", "Release notes"],
      ["t4", null],
    ]);
    expect(renamed).toEqual([["first", "By hand"]]);
    expect(forks).toEqual([]);
  });

  it("names a session after the title the user gave its tab before its first session", () => {
    const { change, renamed, titled, set } = setup({});
    change(tab("t"), "opened");
    change(tab("t", { title: "Spike", titleSource: "user" }), "title");
    change(tab("t", { sessionId: "s", title: "Spike", titleSource: "user" }), "session");
    set("s", {});
    expect(renamed).toEqual([["s", "Spike"]]);
    expect(titled).toEqual([]);
  });

  describe("a title another app gives", () => {
    const TITLE = "T-7 Search";
    const byApp = { title: TITLE, titleSource: "app" } as const;

    it("names the tab's first session when the tab had it before the session", () => {
      const { change, moved, renamed, titled, set } = setup({});
      change(tab("t"), "opened");
      change(tab("t", byApp), "title");
      change(tab("t", { ...byApp, state: "working" }), "state");
      moved(tab("t", { ...byApp, sessionId: "s" }), "first", null);
      set("s", null);
      expect(renamed).toEqual([]);
      set("s", {});
      expect(renamed).toEqual([["s", TITLE]]);
      expect(titled).toEqual([]);
    });

    it("names the first session of a tab listed with it, running and without a session yet, but not of one restored from an earlier run", () => {
      const { titles, moved, renamed, titled } = setup({ a: {}, b: {} });
      titles.list([tab("t", byApp), tab("old", { ...byApp, state: "exited" })]);
      moved(tab("t", { ...byApp, sessionId: "a" }), "first", null);
      moved(tab("old", { ...byApp, sessionId: "b" }), "first", null);
      expect(renamed).toEqual([["a", TITLE]]);
      expect(titled).toEqual([["old", null]]);
    });

    it("names the session it is bound to, before the session has its record and after", () => {
      const { change, moved, renamed, titled, set } = setup({ known: {} });
      change(tab("t"), "opened");
      moved(tab("t", { sessionId: "s" }), "first", null);
      change(tab("t", { ...byApp, sessionId: "s" }), "title");
      set("s", {});
      expect(titled).toEqual([]);

      moved(tab("u", { sessionId: "known" }), "first", null);
      expect(titled).toEqual([["u", null]]);
      change(tab("u", { ...byApp, sessionId: "known" }), "title");
      expect(renamed).toEqual([
        ["s", TITLE],
        ["known", TITLE],
      ]);
    });

    it("comes back on the tab when the unnamed mark reached Pomade after it", async () => {
      const { change, moved, titled } = setup({ s: {} });
      moved(tab("t", { sessionId: "s" }), "first", null);
      change(tab("t", { ...byApp, sessionId: "s" }), "title");
      change(tab("t", { sessionId: "s", unnamed: true }), "title");
      expect(titled).toEqual([
        ["t", null],
        ["t", TITLE],
      ]);
    });

    it("never replaces a name, nor a title the user gave while the record is awaited", () => {
      const { titles, change, moved, renamed, titled, set } = setup({ named: { name: "Mine" } });
      titles.list([tab("n", { sessionId: "named", title: "Mine", titleSource: "user" })]);
      change(tab("n", { ...byApp, sessionId: "named" }), "title");
      expect(renamed).toEqual([]);

      moved(tab("t", { sessionId: "s" }), "first", null);
      change(tab("t", { sessionId: "s", title: "By hand", titleSource: "user" }), "title");
      change(tab("t", { ...byApp, sessionId: "s" }), "title");
      set("s", {});
      expect(renamed).toEqual([["s", "By hand"]]);
      expect(titled).toEqual([["t", "By hand"]]);
    });

    it("stays with the session it was given to: /clear, a later session and a restored tab do not take it", () => {
      const { titles, change, moved, renamed, titled } = setup({ s: {}, cleared: {}, later: {}, plain: {} });
      moved(tab("t", { sessionId: "s" }), "first", null);
      change(tab("t", { ...byApp, sessionId: "s" }), "title");
      moved(tab("t", { ...byApp, sessionId: "cleared" }), "clear", "s");
      change(tab("t", { ...byApp, sessionId: null }), "session");
      moved(tab("t", { ...byApp, sessionId: "later" }), "first", null);
      expect(renamed).toEqual([["s", TITLE]]);
      titles.list([tab("r", { ...byApp, sessionId: "plain" })]);
      expect(renamed).toEqual([["s", TITLE]]);
      expect(titled).toEqual([
        ["t", null],
        ["t", null],
        ["t", null],
        ["r", null],
      ]);
    });

    it("names a fork that has no record yet; a fork made after it is named after the session", () => {
      const { change, moved, forks, set } = setup({ s: {} });
      moved(tab("t", { sessionId: "s" }), "first", null);
      change(tab("t", { ...byApp, sessionId: "s" }), "title");
      moved(tab("t", { ...byApp, sessionId: "f1" }), "fork", "s");
      set("f1", {});
      moved(tab("t", { sessionId: "f2" }), "fork", "s");
      change(tab("t", { sessionId: "f2", title: "Second try", titleSource: "app" }), "title");
      set("f2", {});
      expect(forks).toEqual([
        ["f1", "s", `${TITLE} (fork)`],
        ["f2", "s", "Second try"],
      ]);
    });

    it("is not the backend's own, which comes back late on a tab that has moved to a new session", async () => {
      const { titles, change, moved, sessions, renamed, titled, set } = setup({ s: {} });
      titles.list([tab("t", { sessionId: "s", unnamed: true })]);
      await sessions.rename("s", "Mine");
      moved(tab("t", { sessionId: "new", unnamed: true }), "clear", "s");
      change(tab("t", { sessionId: "new", title: "Mine", titleSource: "app" }), "title");
      set("new", {});
      expect(renamed).toEqual([["s", "Mine"]]);
      expect(titled).toEqual([
        ["t", "Mine"],
        ["t", null],
      ]);

      // Once it came back, the same title is another app's.
      change(tab("t", { sessionId: "new", title: "Mine", titleSource: "app" }), "title");
      expect(renamed.slice(1)).toEqual([["new", "Mine"]]);
    });
  });

  it("gives restored tabs their session's name; a listed tab the user titled names an unnamed session", () => {
    const { titles, titled, renamed } = setup({ named: { name: "G4 tickets" }, plain: {}, hand: {}, same: { name: "Same" } });
    titles.list([
      tab("t1", { sessionId: "named" }),
      tab("t2", { sessionId: "plain" }),
      tab("t3", { sessionId: "hand", title: "By hand", titleSource: "user" }),
      tab("t4", { sessionId: "same", title: "Same", titleSource: "app" }),
      tab("t5"),
    ]);
    expect(titled).toEqual([
      ["t1", "G4 tickets"],
      ["t2", null],
    ]);
    expect(renamed).toEqual([["hand", "By hand"]]);

    // Listed again with nothing changed: nothing to do.
    titles.list([tab("t1", { sessionId: "named", title: "G4 tickets", titleSource: "app" })]);
    expect(titled).toHaveLength(2);
  });

  it("waits while a session's record is not there, gives up on an unusable one, and forgets a tab that closed or a connection that ended", async () => {
    const { titles, titled, set, sessions, change } = setup({});
    titles.list([tab("t1", { sessionId: "late" }), tab("t2", { sessionId: "broken" })]);
    set("broken", "not a mapping");
    set("broken", { name: "Fixed" });
    expect(titled).toEqual([]);

    change(tab("t1", { sessionId: "late", state: "exited" }), "closed");
    set("late", { name: "Late" });
    expect(titled).toEqual([]);

    titles.list([tab("t3", { sessionId: "late" })]);
    expect(titled).toEqual([["t3", "Late"]]);
    titles.connect(null);
    await sessions.rename("late", "Later");
    expect(titled).toEqual([["t3", "Late"]]);
  });
});
