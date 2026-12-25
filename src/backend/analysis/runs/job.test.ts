// The Runner job: shown, written switched off, and never over a file that is there.

import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

import { JOB_FILE, JOB_TEXT, jobFor } from "./job.ts";

let workspace: string;
beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "pa-job-"));
});
afterEach(() => rm(workspace, { recursive: true, force: true }));

it("is written only where Runner is, switched off, once", async () => {
  expect(JOB_TEXT).toContain("\nenabled: false\n");
  expect(await jobFor(workspace, false)).toEqual({ text: JOB_TEXT, path: JOB_FILE, state: "shown" });
  expect((await jobFor(workspace, true)).state).toBe("no-runner");
  expect(await readdir(workspace)).toEqual([]);
  await mkdir(join(workspace, "Apps/pomade-runner"), { recursive: true });
  expect((await jobFor(workspace, true)).state).toBe("written");
  expect(await readFile(join(workspace, JOB_FILE), "utf8")).toBe(JOB_TEXT);
  await writeFile(join(workspace, JOB_FILE), "mine");
  expect((await jobFor(workspace, true)).state).toBe("there");
  expect(await readFile(join(workspace, JOB_FILE), "utf8")).toBe("mine");
});
