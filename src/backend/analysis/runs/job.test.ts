// The Runner job: shown, written switched off, and never over a file that is there.

import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

import { JOB_FILE, jobFor, jobText } from "./job.ts";

let workspace: string;
beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "pa-job-"));
});
afterEach(() => rm(workspace, { recursive: true, force: true }));

const PLACED = "Knowledge/_skills/apps/pomade-agents/analysis-run/SKILL.md";

it("names the skill by its path: in the workspace, so that it holds on another Mac too, else where the app is", async () => {
  expect((await jobFor(workspace, join(workspace, PLACED), false)).text).toContain(`read \`${PLACED}\` and follow it`);
  expect((await jobFor(workspace, "/apps/pomade-agents/skills/analysis-run/SKILL.md", false)).text).toContain("read `/apps/pomade-agents/skills/analysis-run/SKILL.md` and follow it");
});

it("is written only where Runner is, switched off, once", async () => {
  const text = jobText(PLACED);
  const job = (write: boolean) => jobFor(workspace, join(workspace, PLACED), write);
  expect(text).toContain("\nenabled: false\n");
  expect(await job(false)).toEqual({ text, path: JOB_FILE, state: "shown" });
  expect((await job(true)).state).toBe("no-runner");
  expect(await readdir(workspace)).toEqual([]);
  await mkdir(join(workspace, "Apps/pomade-runner"), { recursive: true });
  expect((await job(true)).state).toBe("written");
  expect(await readFile(join(workspace, JOB_FILE), "utf8")).toBe(text);
  await writeFile(join(workspace, JOB_FILE), "mine");
  expect((await job(true)).state).toBe("there");
  expect(await readFile(join(workspace, JOB_FILE), "utf8")).toBe("mine");
});
