// Run now: the tab that is opened, by which agent, and when none is.

import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { startsAnalysis } from "../../../shared/analysis-starting.ts";
import { ID, OTHER, TALK, doAll, openRig, session, wholeRun, type Rig } from "../runs/test-rig.ts";
import { createRunNow, type RunNow, type RunNowOptions } from "./run-now.ts";

let root: string;
let rig: Rig;
let now: RunNow;
let roster: Record<string, string>;
let jobs: string[];
const launch = vi.fn<RunNowOptions["launch"]>();
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-run-now-")));
  rig = openRig(root);
  roster = { codex: "codex", claude: "claude", "claude-pm": "claude" };
  jobs = [];
  let tabs = 0;
  launch.mockReset().mockImplementation(() => Promise.resolve({ tabId: `t${(tabs += 1)}` }));
  now = createRunNow({
    service: rig.service,
    schedules: rig.schedules,
    agents: { list: () => Object.keys(roster).map((id) => ({ id })), agent: (id) => (roster[id] === undefined ? undefined : ({ orphan: false, profile: { provider: roster[id] } } as never)) },
    jobsRunning: () => jobs,
    launch,
    leadModel: () => rig.settings.read().models.lead,
    now: () => rig.clock.now,
  });
});
afterEach(async () => {
  rig.service.stop();
  rig.graph.stop();
  rig.schedules.stop();
  await rm(root, { recursive: true, force: true });
});

it("opens one tab in the workspace for all that waits, and no second one until its run is over", async () => {
  await expect(now.run({})).rejects.toThrow("Nothing waits");
  await rig.put(ID, TALK);
  const both = await Promise.allSettled([now.run({}), now.run({})]);
  expect(both.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(launch).toHaveBeenCalledTimes(1);
  const [params] = launch.mock.calls[0] ?? [];
  expect(params).toEqual({ agentId: "claude", mode: "normal", model: "sonnet", projectId: "__workspace__", prompt: expect.any(String) });
  expect(startsAnalysis(params?.prompt)).toBe(true);
  expect(params?.prompt).toContain("read `Knowledge/skills/analysis-run/SKILL.md`");
  expect(params?.prompt).toContain("\n    pomade-agents analysis start\n");

  await expect(now.run({})).rejects.toThrow("begins its run in a moment");
  const { run } = await rig.service.start({});
  await expect(now.run({})).rejects.toThrow(`A run is on already: run ${run}`);
  rig.service.end(run);
  expect(await now.run({ background: true, agent: "claude-pm", limit: "all" })).toMatchObject({ tabId: "t2", launch: { agentId: "claude-pm", background: true, prompt: expect.stringContaining("pomade-agents analysis start --limit all\n") } });
});

it("may be tried again when the tab closed, could not be opened, or began nothing for long", async () => {
  await rig.put(ID, TALK);
  launch.mockRejectedValueOnce(new Error("Pomade is not connected"));
  await expect(now.run({})).rejects.toThrow("not connected");
  await now.run({});
  now.tabClosed("t9");
  await expect(now.run({})).rejects.toThrow("in a moment");
  now.tabClosed("t1");
  await now.run({});
  rig.clock.now = new Date(rig.clock.now.getTime() + 11 * 60_000);
  await now.run({});
  now.drop();
  await now.run({});
  expect(launch).toHaveBeenCalledTimes(5);
});

it("names the ones it is started for, once more when that is asked, and says why for those it leaves", async () => {
  await rig.put(ID, TALK);
  await wholeRun(rig.service);
  await expect(now.run({ sources: [session(ID)] })).rejects.toThrow("nothing is new since");
  await rig.put(OTHER, TALK, { status: "active" });
  const answer = await now.run({ sources: [session(ID), session(OTHER)], again: true });
  expect(answer.sources).toMatchObject([{ asked: ["knowledge"], why: null }, { asked: [], why: "knowledge: it was not read yet; language: it was not read yet" }]);
  expect(answer.launch.prompt).toContain(`pomade-agents analysis start --session ${ID}\n`);
  expect(answer.launch.prompt).not.toContain(OTHER);
  await expect(now.run({ again: true })).rejects.toMatchObject({ code: "invalid" });
});

it("goes on with the streams that can run while the graph is refused, and tells which cannot", async () => {
  await rig.put(ID, TALK);
  await wholeRun(rig.service);
  await rig.put(OTHER, TALK);
  await rm(rig.graphFolder, { recursive: true });
  await mkdir(rig.graphFolder, { recursive: true });
  await writeFile(join(rig.graphFolder, "nodes.jsonl"), "{}\n");
  // Nothing can run: language is switched off, so what waits waits for the graph.
  await expect(now.run({})).rejects.toThrow("Nothing waits");
  rig.language.off = null;
  // Only knowledge could read it once more.
  await expect(now.run({ sources: [session(ID)], again: true })).rejects.toThrow("language: it was not read yet");
  expect((await rig.service.list({})).items.find(({ source }) => source.id === ID)).toMatchObject({ asked: false });
  const { left, sources, tabId } = await now.run({ sources: [session(OTHER)] });
  expect([left, sources]).toEqual([[{ stream: "knowledge", why: expect.any(String) }], [{ source: session(OTHER), asked: ["language"], why: null }]]);
  now.tabClosed(tabId);
  expect((await now.run({})).left).toHaveLength(1);
  const { run, streams } = await rig.service.start({});
  expect(streams).toEqual(["language"]);
  await expect(now.run({})).rejects.toThrow(`run ${run}`);
});

it("goes by the job's agent when that is there, and never without a Claude agent", async () => {
  await rig.put(ID, TALK);
  const job = vi.spyOn(rig.schedules, "job").mockResolvedValue({ name: "Session analysis", agent: "claude-pm", mode: "yolo" } as never);
  const started = async (): Promise<unknown[]> => {
    now.drop();
    const { launch: given } = await now.run({});
    return [given.agentId, given.mode];
  };
  expect(await started()).toEqual(["claude-pm", "yolo"]);
  job.mockResolvedValue({ name: "Session analysis", agent: "gone", mode: "yolo" } as never);
  expect(await started()).toEqual(["claude", "normal"]);
  roster = { codex: "codex", "claude-pm": "claude" };
  expect(await started()).toEqual(["claude-pm", "normal"]);
  now.drop();
  await expect(now.run({ agent: "nobody" })).rejects.toThrow("no agent nobody");
  jobs = ["Session analysis"];
  await expect(now.run({})).rejects.toThrow("Runner is running this");
  jobs = [];
  roster = { codex: "codex" };
  await expect(now.run({})).rejects.toThrow("no Claude agent");
});

it("opens a tab for how we work beside the other, with what it optimises for, and once more for a project that is named", async () => {
  await expect(now.run({ aim: "tokens" })).rejects.toMatchObject({ code: "invalid" });
  await expect(now.run({ what: "work" })).rejects.toThrow("Nothing waits");
  await rig.put(ID, TALK);
  await now.run({});
  // The other has to be through with the session first.
  await expect(now.run({ what: "work" })).rejects.toThrow("Nothing waits");
  const { run } = await rig.service.start({ streams: ["knowledge"] });
  await doAll(rig.service, run);
  rig.service.end(run);
  const { launch: params } = await now.run({ what: "work", aim: "tokens" });
  expect(params.prompt).toContain("pomade-agents analysis start --stream work --set optimiseFor=tokens\n");
  now.drop();
  await expect(now.run({ what: "work", sources: [{ kind: "project", id: "quizlab" }], again: true })).rejects.toThrow("work: it was not read yet");
});

it("a run takes as many as the settings say, or all that are named", async () => {
  for (const id of [ID, OTHER]) await rig.put(id, TALK);
  await rig.settings.set({ sessionsPerRun: 1, aim: "effort" });
  // That is no number of projects.
  expect(await rig.service.start({ streams: ["work"] })).toMatchObject({ limit: 100, options: { optimiseFor: "effort" } });
  expect(await rig.service.start({ streams: ["work"], limit: 3, options: { optimiseFor: "tokens" } })).toMatchObject({ limit: 3, options: { optimiseFor: "tokens" } });
  expect([(await rig.service.start({})).limit, (await rig.service.start({ sources: [session(ID), session(OTHER)] })).limit, (await rig.service.start({ limit: 7 })).limit]).toEqual([1, 2, 7]);
  await rig.settings.set({ sessionsPerRun: "all" });
  expect([(await rig.service.start({})).limit, (await rig.service.start({ limit: 1 })).limit]).toEqual(["all", 1]);
});

it("starts the lead on the model that is set, and an agent that is no Claude on its own", async () => {
  await rig.put(ID, TALK);
  await rig.settings.set({ models: { lead: "opus" } });
  expect((await now.run({})).launch.model).toBe("opus");
  now.drop();
  expect((await now.run({ agent: "codex" })).launch).not.toHaveProperty("model");
});
