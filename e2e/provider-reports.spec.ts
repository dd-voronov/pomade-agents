// An agent provider — an invented app that runs agents, the kit's test provider — reports its agent and
// its sessions through the fake Pomade's broker to the built backend: a chain of three keeps role,
// project and link over a restart; a session without a transcript is kept and listed nowhere; a report
// may come before its transcript; a member's session id may change; a task's closing makes its session
// Done once, with the event a status change gives unless it was closed before its first report; Move to project wins; a bad session is refused by
// itself; another provider cannot take a session; and whether the provider is there is told per launch
// of Pomade, with `provider.ready` asking it to report.

import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import { createTestProvider } from "pomade-kit/fake-host";
import type { JsonValue } from "pomade-kit/protocol";

import { BUILT_BACKEND, FIXTURE_PROJECTS } from "../harness/app.ts";
import { spawnBackend, type BackendProcess } from "../harness/backend-process.ts";
import { startFakePomade, type FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { PROVIDER_AGENTS_METHOD, PROVIDER_CHANGED_EVENT, PROVIDER_READY_EVENT, isProviderAgentsAnswer, isProviderAgentsChanged, startedByChain, type ReportedAgent } from "../src/shared/providers.ts";
import { LIVE_NOW_LIST_METHOD } from "../src/shared/live-now.ts";
import { ROSTER_AGENTS_METHOD, ROSTER_CHECK_NAME_METHOD, ROSTER_LIST_METHOD } from "../src/shared/roster.ts";
import { SESSION_STATUS_CHANGED_EVENT, STATUS_WINDOW_MS } from "../src/shared/session-events.ts";
import { SESSIONS_LIST_METHOD, SESSIONS_MOVE_METHOD, SESSIONS_SET_STATUS_METHOD, isSessionsAnswer, type Session } from "../src/shared/sessions.ts";
import { SESSIONS_AGENT_COUNTS_METHOD, isAgentCountsAnswer, type AgentCounts } from "../src/shared/work-sessions.ts";
import { expect, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const SEEDED = "5b0e8f52-3c1d-4a7e-9f21-6d8c0b4a7e13";
const MATE = "0c060000-0000-4000-8000-000000000001";
const MATE_AGAIN = "0c060000-0000-4000-8000-000000000002";
const CREW = "0c060000-0000-4000-8000-000000000003";
const LOOKOUT = "0c060000-0000-4000-8000-000000000004";

const PROVIDER = createTestProvider({ projectId: "beta", sessionIds: { firstMate: MATE, firstMateRenewed: MATE_AGAIN, crewmate: CREW, lookout: LOOKOUT } });
/** The story's lookout with a transcript of its own, as `claude` in a terminal leaves one. */
const [mate, crew, lookout] = PROVIDER.reports.started;
if (mate === undefined || crew === undefined || lookout === undefined) throw new Error("the test provider reports three sessions");
const { own: _own, ...readable } = lookout;
const THREE = [mate, crew, readable];

async function sessions(pomade: FakePomade): Promise<{ revision: number; sessions: Session[] }> {
  const got = await pomade.fake.callApi(SESSIONS_LIST_METHOD).catch(() => null);
  return isSessionsAnswer(got) && !got.indexing ? got : { revision: -1, sessions: [] };
}
const sessionOf = async (pomade: FakePomade, id: string): Promise<Session | undefined> => (await sessions(pomade)).sessions.find((s) => s.id === id);
const statusOf = async (pomade: FakePomade, id: string): Promise<string | undefined> => (await sessionOf(pomade, id))?.record?.status;

async function agents(pomade: FakePomade): Promise<ReportedAgent[] | null> {
  const got = await pomade.fake.callApi(PROVIDER_AGENTS_METHOD).catch(() => null);
  return isProviderAgentsAnswer(got) ? got.agents : null;
}

/** The first run is over: a session started from now on is Active. */
const ready = (pomade: FakePomade, backend: BackendProcess): Promise<void> => expect.poll(() => statusOf(pomade, SEEDED), { message: backend.output() }).toBe("finished");

/** A session of the built-in `claude`, prompted in the project `alpha`'s folder a moment after now. */
async function transcript(sandbox: Sandbox, id: string): Promise<void> {
  const at = new Date(Date.now() + 1000).toISOString();
  const cwd = projectFolder(sandbox, "alpha");
  await claudeSession(sandbox, id, prompt(`Work of ${id.slice(-1)}`, at, cwd) + answer({ model: "claude-opus-5-6", input: 10, output: 1000, at, cwd }));
}

/** What `sessions.agentCounts` says of the built-in `claude`, the one agent counted since `from`. */
async function claudeCounts(pomade: FakePomade, from: string): Promise<AgentCounts | undefined> {
  const got = await pomade.fake.callApi(SESSIONS_AGENT_COUNTS_METHOD, { weekFrom: from, projectsFrom: from });
  if (!isAgentCountsAnswer(got)) throw new Error("malformed sessions.agentCounts answer");
  const counted = got.agents.filter((a) => a.week.sessions > 0);
  if (counted.some((a) => a.agent !== "claude")) throw new Error(`counted for ${counted.map((a) => a.agent).join(", ")}`);
  return counted[0];
}

/** What the acceptance is about: where a session is, in which role, on what and after whom. */
const facts = (s: Session) => ({ role: s.reported?.role.label, project: s.attribution.projects, by: s.attribution.by, task: s.reported?.task?.label ?? null, group: s.reported?.group, startedBy: s.reported?.startedBy, agent: s.summary.agent });

test("three reported sessions keep role, project and link over a restart, stay claude's, and the same report again changes nothing", async ({ pomade, sandbox, backend, manifest }) => {
  await ready(pomade, backend);
  for (const id of [MATE, CREW, LOOKOUT]) await transcript(sandbox, id);
  await PROVIDER.reportAgent(pomade.fake);
  expect(await PROVIDER.reportSessions(pomade.fake, THREE)).toEqual([]);

  const expected = {
    [MATE]: { role: "First mate", project: [], by: "reported", task: null, group: "tools", startedBy: null, agent: "claude" },
    [CREW]: { role: "Crewmate", project: ["beta"], by: "reported", task: "QUIZ-3", group: null, startedBy: MATE, agent: "claude" },
    [LOOKOUT]: { role: "Lookout", project: ["beta"], by: "reported", task: null, group: null, startedBy: CREW, agent: "claude" },
  };
  const now = async () => Object.fromEntries((await sessions(pomade)).sessions.filter((s) => s.reported !== null && s.record !== null).map((s) => [s.id, facts(s)]));
  await expect.poll(now, { message: backend.output() }).toEqual(expected);
  const list = (await sessions(pomade)).sessions;
  expect(list.find((s) => s.id === LOOKOUT)?.reported).toMatchObject({ app: "harbor", agent: "harbor-crew", member: "lookout:1", page: null });
  expect(list.filter((s) => s.id === LOOKOUT).map((s) => startedByChain(s, (id) => list.find((one) => one.id === id)).map((one) => one.id))).toEqual([[CREW, MATE]]);

  // Each counts once, for claude and under its project.
  const from = new Date(Date.now() - 60_000).toISOString();
  const counts = await claudeCounts(pomade, from);
  expect(counts).toMatchObject({ week: { sessions: 3 }, projects: [{ project: "beta", sessions: 2 }, { project: "__workspace__", sessions: 1 }] });

  const dataDir = join(sandbox.workspace, "Apps", manifest.id);
  // The copies of the transcripts are made meanwhile, and their facts counted into the analysis database, whatever is reported.
  const kept = async () => Object.fromEntries(Object.entries(await sandbox.snapshot(dataDir)).filter(([path]) => !/^(sessions\/[^/]+\/|\.gitignore$|analysis\.sqlite)/.test(path)));
  // A session shows before its record is on the disk: the last one may still be written.
  let files = await kept();
  await expect
    .poll(
      async () => {
        const before = files;
        files = await kept();
        return JSON.stringify(files) === JSON.stringify(before);
      },
      { intervals: [300] },
    )
    .toBe(true);
  const { revision } = await sessions(pomade);
  await PROVIDER.reportAgent(pomade.fake);
  expect(await PROVIDER.reportSessions(pomade.fake, THREE)).toEqual([]);
  // The change notice's window passes with nothing in it.
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect((await sessions(pomade)).revision).toBe(revision);
  expect(await kept()).toEqual(files);

  await backend.stop();
  await expect.poll(() => pomade.backendCount()).toBe(0);
  const again = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade });
  try {
    await expect.poll(now, { message: again.output() }).toEqual(expected);
    expect(await kept()).toEqual(files);
  } finally {
    await again.stop();
  }
});

test("a report waits for its transcript, one without a transcript is kept and listed nowhere, and a member goes on under another id", async ({ pomade, sandbox, backend, manifest }) => {
  await ready(pomade, backend);
  const known = (await sessions(pomade)).sessions.length;
  expect(await PROVIDER.reportSessions(pomade.fake, PROVIDER.reports.started)).toEqual([]);
  expect(await PROVIDER.reportSessions(pomade.fake, PROVIDER.reports.firstMateRenewed)).toEqual([]);
  const reports = join(sandbox.workspace, "Apps", manifest.id, "reports");
  expect((await readdir(reports)).sort()).toEqual([MATE, MATE_AGAIN, CREW, LOOKOUT].map((id) => `${id}.yaml`));
  expect(await readFile(join(reports, `${LOOKOUT}.yaml`), "utf8")).toContain("costUsd: 0.12");
  expect((await sessions(pomade)).sessions).toHaveLength(known);

  await transcript(sandbox, CREW);
  await transcript(sandbox, MATE);
  await transcript(sandbox, MATE_AGAIN);
  await expect.poll(async () => (await sessionOf(pomade, MATE_AGAIN))?.reported?.member).toBe("first-mate:1");
  await expect.poll(async () => (await sessionOf(pomade, MATE))?.reported?.member).toBe("first-mate:1");
  await expect.poll(async () => (await sessionOf(pomade, CREW))?.attribution).toEqual({ projects: ["beta"], by: "reported", sharedFolder: false });
  expect((await sessionOf(pomade, CREW))?.reported?.startedBy).toBe(MATE);
  expect((await sessions(pomade)).sessions).toHaveLength(known + 3);
  expect(await sessionOf(pomade, LOOKOUT)).toBeUndefined();
  // The first mate runs under its new id; nobody but the provider tells of a crewmate or a lookout.
  expect(await pomade.fake.callApi(LIVE_NOW_LIST_METHOD)).toMatchObject({ rows: [{ kind: "group", tabId: null, sessionId: MATE_AGAIN }] });
});

test("a task closed makes its session Done, opened again Active, unless the user changed the status since; other apps hear it", async ({ pomade, sandbox, backend }) => {
  await ready(pomade, backend);
  await transcript(sandbox, CREW);
  await PROVIDER.reportSessions(pomade.fake, THREE);
  await expect.poll(() => statusOf(pomade, CREW)).toBe("active");
  const heard: JsonValue[] = [];
  pomade.fake.subscribeAs("pomade-runner", SESSION_STATUS_CHANGED_EVENT, heard);

  await PROVIDER.reportSessions(pomade.fake, PROVIDER.reports.taskClosed);
  await expect.poll(() => statusOf(pomade, CREW)).toBe("done");
  await expect.poll(() => heard, { timeout: STATUS_WINDOW_MS + 3000 }).toEqual([expect.objectContaining({ sessionId: CREW, from: "active", to: "done" })]);

  await PROVIDER.reportSessions(pomade.fake, PROVIDER.reports.taskReopened);
  await expect.poll(() => statusOf(pomade, CREW)).toBe("active");
  await PROVIDER.reportSessions(pomade.fake, PROVIDER.reports.taskClosed);
  await expect.poll(() => statusOf(pomade, CREW)).toBe("done");

  // The user's own status stays: over the same report, and over the task opening again.
  await pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [CREW], status: "on-hold" });
  await PROVIDER.reportSessions(pomade.fake, PROVIDER.reports.taskClosed);
  await PROVIDER.reportSessions(pomade.fake, PROVIDER.reports.taskReopened);
  await expect.poll(async () => (await sessionOf(pomade, CREW))?.record?.closedTask).toBeUndefined();
  expect(await statusOf(pomade, CREW)).toBe("on-hold");
});

test("a task closed before its first report makes its session Done, and no other app hears it", async ({ pomade, sandbox, backend }) => {
  await ready(pomade, backend);
  const heard: JsonValue[] = [];
  pomade.fake.subscribeAs("pomade-runner", SESSION_STATUS_CHANGED_EVENT, heard);
  for (const id of [CREW, LOOKOUT]) await transcript(sandbox, id);
  for (const id of [CREW, LOOKOUT]) await expect.poll(() => statusOf(pomade, id)).toBe("active");

  await PROVIDER.reportSessions(pomade.fake, PROVIDER.reports.taskClosed);
  await expect.poll(() => statusOf(pomade, CREW)).toBe("done");
  // A change made after it is heard, and is the only one.
  await pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [LOOKOUT], status: "on-hold" });
  await expect.poll(() => heard.length, { timeout: STATUS_WINDOW_MS + 3000 }).toBeGreaterThan(0);
  expect(heard).toEqual([expect.objectContaining({ sessionId: LOOKOUT, to: "on-hold" })]);
});

test("Move to project wins over the reported one; a bad session is refused by itself, and another provider's too", async ({ pomade, sandbox, backend }) => {
  await ready(pomade, backend);
  await transcript(sandbox, CREW);
  const refused = await PROVIDER.reportSessions(pomade.fake, [{ ...mate, member: "" }, crew, { ...readable, place: { project: "alpha", group: "tools" } }]);
  expect(refused.map((r) => [r.index, r.id])).toEqual([[0, MATE], [2, LOOKOUT]]);
  await expect.poll(async () => (await sessionOf(pomade, CREW))?.record?.project).toBe("beta");

  await pomade.fake.callApi(SESSIONS_MOVE_METHOD, { id: CREW, project: "alpha" });
  await PROVIDER.reportSessions(pomade.fake, [{ ...crew, member: "crewmate:other" }]);
  await expect.poll(async () => (await sessionOf(pomade, CREW))?.reported?.member).toBe("crewmate:other");
  expect((await sessionOf(pomade, CREW))?.attribution).toEqual({ projects: ["alpha"], by: "override", sharedFolder: false });
  await pomade.fake.callApi(SESSIONS_MOVE_METHOD, { id: CREW, project: null });
  expect((await sessionOf(pomade, CREW))?.attribution).toMatchObject({ projects: ["beta"], by: "reported" });

  // A project that does not exist holds nothing: the session goes by its folder.
  await PROVIDER.reportSessions(pomade.fake, [{ ...crew, place: { project: "gone" } }]);
  await expect.poll(async () => (await sessionOf(pomade, CREW))?.attribution).toMatchObject({ projects: ["alpha"], by: "folder" });

  const other = createTestProvider({ appId: "other-app" });
  expect(await other.reportSessions(pomade.fake, [crew])).toEqual([{ index: 0, id: CREW, message: expect.stringContaining("another app") }]);
  expect((await sessionOf(pomade, CREW))?.reported?.app).toBe("harbor");
  await expect(PROVIDER.reportAgent(pomade.fake, { ...PROVIDER.agent, id: "claude" })).rejects.toMatchObject({ code: "invalid-params" });
});

test("a provider is present in the launch of Pomade it reported in: over a backend restart, not in the next launch; provider.ready asks it to report", async ({ sandbox, manifest }) => {
  const launch = async (startId: string) => {
    const pomade = await startFakePomade({ manifest, socketPath: sandbox.socketPath, appKey: sandbox.appKey, host: { projects: FIXTURE_PROJECTS, activeProject: "alpha", workspaceRoot: sandbox.workspace, startId } });
    const asked: JsonValue[] = [];
    const changed: JsonValue[] = [];
    pomade.fake.subscribeAs("harbor", PROVIDER_READY_EVENT, asked);
    pomade.fake.subscribeAs("harbor", PROVIDER_CHANGED_EVENT, changed);
    return { pomade, asked, changed };
  };
  const reported = { app: "harbor", agent: PROVIDER.agent, present: true, idTaken: false };

  const first = await launch("launch-1");
  let backend = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade: first.pomade });
  try {
    await expect.poll(() => first.asked, { message: backend.output() }).toEqual([{}]);
    await PROVIDER.reportAgent(first.pomade.fake);
    expect(await agents(first.pomade)).toEqual([reported]);
    await expect.poll(() => first.changed.length).toBeGreaterThan(0);
    expect(first.changed.every(isProviderAgentsChanged)).toBe(true);
    // It is no agent to start, and a new agent cannot take its id.
    const lists = JSON.stringify([await first.pomade.fake.callApi(ROSTER_LIST_METHOD), await first.pomade.fake.callApi(ROSTER_AGENTS_METHOD)]);
    expect(lists).not.toContain("harbor");
    expect(await first.pomade.fake.callApi(ROSTER_CHECK_NAME_METHOD, { name: "harbor-crew" })).toMatchObject({ problem: "agent" });

    await backend.stop();
    await expect.poll(() => first.pomade.backendCount()).toBe(0);
    backend = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade: first.pomade });
    await expect.poll(() => first.asked, { message: backend.output() }).toEqual([{}, {}]);
    expect(await agents(first.pomade)).toEqual([reported]);

    // Pomade quits and starts again; the backend that stayed is connected to the new one.
    await first.pomade.close();
    const second = await launch("launch-2");
    try {
      await expect.poll(() => second.asked, { message: backend.output(), timeout: 15_000 }).toEqual([{}]);
      expect(await agents(second.pomade)).toEqual([{ ...reported, present: false }]);
      await PROVIDER.reportAgent(second.pomade.fake);
      expect(await agents(second.pomade)).toEqual([reported]);
      await expect.poll(() => second.changed.length).toBeGreaterThan(0);
    } finally {
      await backend.stop();
      await second.pomade.close();
    }
  } finally {
    await backend.stop();
    await first.pomade.close();
  }
});
