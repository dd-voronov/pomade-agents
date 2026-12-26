// Which agents lead runs: the app's own as they are told, and Runner's jobs by the run their session leads.

import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

import type { LeadTold } from "../../../shared/analysis-leads.ts";
import { createLiveState } from "../../sessions/live-state.ts";
import { ID, LEADER, TALK, given, openRig, type Rig } from "../runs/test-rig.ts";
import { createLeadsRead, ledRun } from "./read.ts";

let root: string;
let rig: Rig;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-leads-")));
  rig = openRig(root);
});
afterEach(async () => {
  await rig.stop();
  await rm(root, { recursive: true, force: true });
});

it("a run is found by the session that leads it, after the run there was before", async () => {
  await rig.put(ID, TALK);
  expect(ledRun(rig.database, LEADER)).toBeNull();
  const { run } = await rig.service.start({ session: LEADER });
  await given(rig.service, run);
  expect(ledRun(rig.database, LEADER)).toMatchObject({ run, how: null, sources: [{ kind: "session", id: ID }] });
  expect(ledRun(rig.database, LEADER, run)).toBeNull();
  rig.service.end(run);
  expect(ledRun(rig.database, LEADER)).toMatchObject({ run, how: "ended" });
});

it("a job of Runner's is told of while its run goes on, and the app's own as they are", async () => {
  const own = { lead: "lead:1" } as LeadTold;
  const live = createLiveState(() => new Date());
  const entry = { agent: "claude", cwd: "/ws", projectId: "__workspace__", state: "needs-you", since: "2026-11-21T10:00:00.000Z", job: "Session analysis" } as const;
  live.put("run", "job\0r1", { ...entry, sessionId: LEADER, terminal: "run:job:r1" });
  live.put("run", "pomade-agents\0lead:1", { ...entry, sessionId: LEADER, terminal: "lead:1", app: "pomade-agents" });
  live.put("run", "other\0r2", { ...entry, sessionId: ID, terminal: "run:other:r2" });
  const { read } = createLeadsRead({ leads: { told: () => [own], stop: () => Promise.resolve() }, database: rig.database, live });
  expect(read()).toEqual({ leads: [own] });
  await rig.put(ID, TALK);
  const { run } = await rig.service.start({ session: LEADER });
  expect(read()).toMatchObject({ leads: [own, { lead: "run:job:r1", app: "pomade-runner", what: "sessions", run, waitsSince: "2026-11-21T10:00:00.000Z", ended: null }] });
  rig.service.end(run);
  expect(read()).toEqual({ leads: [own] });
});
