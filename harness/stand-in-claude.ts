// The full-screen stand-in for Claude Code (`claude-screen.mjs`) as an agent of a real Pomade on a sandbox: what
// Pomade starts for an agent, and the orders that make it do by itself what cannot be typed.

import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Sandbox } from "./sandbox.ts";

const SCREEN = fileURLToPath(new URL("./claude-screen.mjs", import.meta.url));

export interface StandInAgent {
  /** Its roster id. */
  id: string;
  /** Its config folder, whose `projects/` its transcripts go to. */
  store: string;
}

export interface StandInOptions {
  /** A turn does by itself what its message says, after this long; without it a turn waits for an order. */
  paceMs?: number;
}

/** Start the stand-in for each of `agents`; Pomade offers no other agent of `hidden`. Before Pomade starts. */
export async function useStandInClaude(sandbox: Sandbox, agents: readonly StandInAgent[], hidden: readonly string[], { paceMs }: StandInOptions = {}): Promise<void> {
  const scripts = join(sandbox.root, "stand-ins");
  const orders = ordersOf(sandbox);
  for (const folder of [scripts, orders, join(sandbox.workspace, ".pomade")]) await mkdir(folder, { recursive: true });
  const commands: Record<string, string> = {};
  // One script for each: Pomade tells the agent in a tab by its command.
  for (const { id, store } of agents) {
    const script = join(scripts, `${id}.sh`);
    const pace = paceMs === undefined ? "" : ` STAND_IN_PACE_MS=${paceMs}`;
    await writeFile(script, `#!/bin/zsh\nexport STAND_IN_STORE="${store}" STAND_IN_ORDERS="${orders}"${pace}\nexec "${process.execPath}" "${SCREEN}" "$@"\n`, { mode: 0o755 });
    commands[id] = script;
  }
  await writeFile(join(sandbox.workspace, ".pomade", "agents.json"), JSON.stringify({ commands, hidden }));
}

const ordersOf = (sandbox: Sandbox): string => join(sandbox.root, "orders");

/** Have the agent of session `id` do `order` (`claude-screen.mjs`). */
export async function orderAgent(sandbox: Sandbox, id: string, order: string): Promise<void> {
  const path = join(ordersOf(sandbox), id);
  await writeFile(`${path}.tmp`, order);
  await rename(`${path}.tmp`, path);
}

/** The projects Pomade's sidebar has when it starts on the sandbox. */
export async function writeProjects(sandbox: Sandbox, projects: readonly { id: string; name: string; root: string }[]): Promise<void> {
  await mkdir(join(sandbox.workspace, ".pomade"), { recursive: true });
  const listed = projects.map(({ id, name, root }, order) => ({ id, name, rootPath: root, visibleAgents: ["*"], order }));
  await writeFile(join(sandbox.workspace, ".pomade", "workspace.json"), JSON.stringify({ groups: [], projects: listed }));
}
