// Two sessions Done five days ago — one a Runner job's, old enough to be archived, and one of the user's own — and a folder of
// transcripts of an old Mac: the seed of the specs of the settings behind the sessions.

import { mkdir, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { Sandbox } from "../harness/sandbox.ts";
import { answer, projectFolder, prompt } from "./transcripts.ts";

const DAY = 24 * 60 * 60_000;
export const JOB = "0c073000-0000-4000-8000-0000000000e1";
/** The user's own. */
export const YOURS = "0c073000-0000-4000-8000-0000000000e2";
/** In the old Mac's folder, started outside the workspace. */
export const ADDED = "0c073000-0000-4000-8000-0000000000e3";
const ago = (days: number): string => new Date(Date.now() - days * DAY).toISOString();

async function put(path: string, content: string, at: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  await utimes(path, new Date(at), new Date(at));
}

const own = (sandbox: Sandbox): string => join(sandbox.home, ".claude/projects/-e2e");

export async function seedOldSessions(sandbox: Sandbox): Promise<void> {
  const cwd = projectFolder(sandbox, "alpha");
  const at = ago(5);
  for (const id of [JOB, YOURS]) {
    await put(join(own(sandbox), `${id}.jsonl`), prompt("Review the night's PRs", at, cwd) + answer({ model: "claude-opus-5-6", input: 100, at, cwd }), at);
    await put(join(own(sandbox), id, "subagents/agent-a1.jsonl"), answer({ model: "claude-opus-5-6", input: 100, at, cwd }), at);
    const byRunner = id === JOB ? "startedByRunner:\n  job: Nightly review\n" : "";
    await put(join(sandbox.workspace, "Apps/pomade-agents/sessions", `${id}.yaml`), `id: ${id}\nprovider: claude-code\nagent: claude\nstatus: done\nmoved:\n  to: done\n  at: ${at}\n${byRunner}`, at);
  }
  await put(join(sandbox.workspace, "Apps/pomade-agents/settings.yaml"), `adoptedAt: ${ago(30)}\nfinishedSince: ${ago(30)}\n`, at);
  await put(join(sandbox.root, "old-mac/projects/-work", `${ADDED}.jsonl`), prompt("Plan the quiz", at, "/work/quiz") + answer({ model: "claude-opus-5-6", input: 100, at, cwd: "/work/quiz" }), at);
}

export const OLD_SESSIONS_POMADE = { files: { "Projects/alpha/README.md": "" }, sessions: [{ agentId: "claude", sessionId: JOB, cwd: "Projects/alpha" }] };
