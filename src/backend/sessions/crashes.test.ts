import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AgentTabExitedPayload, AgentTabInfo } from "pomade-kit/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CRASHES_FILE, openCrashes, type Crashes } from "./crashes.ts";
import { createLiveState, followTabs } from "./live-state.ts";

const T0 = "2026-11-24T10:00:00.000Z";

const tab = (patch: Partial<AgentTabInfo> = {}): AgentTabInfo => ({
  tabId: "t1",
  projectId: "alpha",
  agentId: "claude",
  cwd: "/w/alpha",
  launchedAt: T0,
  sessionId: "s1",
  title: "Claude",
  titleSource: "default",
  unnamed: false,
  state: "working",
  ...patch,
});
const exited = (patch: Partial<AgentTabExitedPayload> = {}): AgentTabExitedPayload => ({ tabId: "t1", projectId: "alpha", agentId: "claude", sessionId: "s1", reason: "crash", ...patch });

describe("the crashes", () => {
  let stateDir: string;
  const opened: Crashes[] = [];
  const lines: string[] = [];

  beforeEach(async () => {
    stateDir = await mkdtemp(join(tmpdir(), "pomade-agents-crashes-"));
    lines.length = 0;
  });
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((crashes) => crashes.stop()));
    await rm(stateDir, { recursive: true, force: true });
  });

  /** A backend's start: what runs, and the crashes kept so far. */
  async function start() {
    const live = createLiveState(() => new Date(T0));
    const crashes = await openCrashes({ stateDir, live, now: () => new Date(T0), log: (line) => lines.push(line) });
    opened.push(crashes);
    const heard: string[] = [];
    crashes.onChange((id) => heard.push(id));
    return { live, tabs: followTabs(live), crashes, heard };
  }

  it("takes only Pomade's `crash` of a tab with a session", async () => {
    const { tabs, crashes, heard } = await start();
    tabs.list([tab()]);
    for (const reason of ["exit", "tab-closed", "quit"] as const) crashes.tabExited(exited({ reason }));
    crashes.tabExited(exited({ sessionId: null }));
    expect([crashes.sessionIds(), heard]).toEqual([[], []]);
    crashes.tabExited(exited());
    expect([crashes.ofSession("s1"), crashes.sessionIds(), heard]).toEqual([T0, ["s1"], ["s1"]]);
  });

  it("takes none of a session that runs elsewhere too", async () => {
    const { live, tabs, crashes } = await start();
    tabs.list([tab(), tab({ tabId: "t2" })]);
    crashes.tabExited(exited());
    expect(crashes.sessionIds()).toEqual([]);
    tabs.list([tab()]);
    live.put("run", "j\0r1", { sessionId: "s1", agent: "claude", cwd: "/w", projectId: "alpha", state: "working", job: "Nightly", terminal: null });
    crashes.tabExited(exited());
    expect(crashes.sessionIds()).toEqual([]);
  });

  it("is over when the session runs again, whether Pomade told of the end before or after the tab's state", async () => {
    const { tabs, crashes } = await start();
    tabs.list([tab()]);
    crashes.tabExited(exited());
    // Still listed as it was: news of the dead agent, not of a new one.
    tabs.changed(tab({ state: "idle" }), false);
    expect(crashes.sessionIds()).toEqual(["s1"]);
    tabs.changed(tab({ state: "exited" }), true);
    expect(crashes.sessionIds()).toEqual(["s1"]);
    tabs.changed(tab({ tabId: "t2", state: "idle" }), false);
    expect(crashes.sessionIds()).toEqual([]);

    tabs.changed(tab({ tabId: "t2", state: "exited" }), true);
    crashes.tabExited(exited({ tabId: "t2" }));
    expect(crashes.sessionIds()).toEqual(["s1"]);
    tabs.changed(tab({ tabId: "t3" }), false);
    expect(crashes.sessionIds()).toEqual([]);
  });

  it("keeps a crash over a restart, and a dismissed one gone; Pomade's quit adds none", async () => {
    const first = await start();
    first.tabs.list([tab(), tab({ tabId: "t2", sessionId: "s2" }), tab({ tabId: "t3", sessionId: "s3" })]);
    first.crashes.tabExited(exited());
    first.crashes.tabExited(exited({ tabId: "t2", sessionId: "s2" }));
    first.crashes.tabExited(exited({ tabId: "t3", sessionId: "s3", reason: "quit" }));
    first.tabs.list([]);
    await first.crashes.dismiss("s1");
    await first.crashes.dismiss("never-crashed");
    expect(first.heard).toEqual(["s1", "s2", "s1"]);

    const second = await start();
    // Pomade lists the tabs it has not brought back yet.
    second.tabs.list([tab({ state: "exited" }), tab({ tabId: "t2", sessionId: "s2", state: "exited" }), tab({ tabId: "t3", sessionId: "s3", state: "exited" })]);
    expect(second.crashes.sessionIds()).toEqual(["s2"]);
    second.tabs.changed(tab({ tabId: "t2", sessionId: "s2", state: "idle" }), false);
    await second.crashes.stop();
    expect(JSON.parse(await readFile(join(stateDir, CRASHES_FILE), "utf8"))).toEqual({});
  });

  it("starts with none when the file cannot be used", async () => {
    await writeFile(join(stateDir, CRASHES_FILE), "[1");
    expect((await start()).crashes.sessionIds()).toEqual([]);
    expect(lines).toEqual([expect.stringContaining("cannot be used")]);
  });
});
