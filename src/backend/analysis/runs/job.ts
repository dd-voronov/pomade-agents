// The Runner job that analyses what is due: a definition the user can have written into Runner's folder of jobs, where Runner reads it. It is
// written switched off, and a file that is there is never written over: when and whether it runs is the user's, in Runner.

import { mkdir, open, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { JobAnswer } from "../../../shared/analysis-runs.ts";

const RUNNER_FOLDER = "Apps/pomade-runner";
export const JOB_FILE = `${RUNNER_FOLDER}/jobs/session-analysis.md`;

export const JOB_TEXT = `---
kind: agent
name: Session analysis
description: Reads the sessions that became Done and keeps what they teach
enabled: false
folder: .
agent: claude
mode: normal
schedule:
  daily:
    at: ["13:00", "20:00"]
missed: run-on-wake
---

Analyse the sessions that are due, with the skill \`analysis-run\`: start a run with \`pomade-agents analysis start\`, give each piece of
work it hands out to a fresh sub-agent, and end the run when nothing is left.
`;

export async function jobFor(workspace: string, write: boolean): Promise<JobAnswer> {
  const answer = (state: JobAnswer["state"]): JobAnswer => ({ text: JOB_TEXT, path: JOB_FILE, state });
  if (!write) return answer("shown");
  const isFolder = await stat(join(workspace, RUNNER_FOLDER)).then((found) => found.isDirectory(), () => false);
  if (!isFolder) return answer("no-runner");
  const path = join(workspace, JOB_FILE);
  await mkdir(dirname(path), { recursive: true });
  try {
    const file = await open(path, "wx");
    try {
      await file.writeFile(JOB_TEXT);
    } finally {
      await file.close();
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return answer("there");
    throw err;
  }
  return answer("written");
}
