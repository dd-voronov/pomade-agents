// The `pomade-agents` command's entry (the manifest's `commands`): Pomade's shim in its command
// folder runs it with Pomade's runtime and the app's identity (HOST-API §2 "Commands"); Pomade's
// terminals add the tab it runs in (`POMADE_TAB_ID`). It talks to the app's backend through
// Pomade's socket, as the app's own command.

import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { connectSocket, resolveWorkspace } from "pomade-kit/node";

import manifest from "../../public/manifest.json" with { type: "json" };
import type { Link } from "./calls.ts";
import { runCli } from "./cli.ts";

/** How long Pomade has to answer the hello. */
const CONNECT_TIMEOUT_MS = 3000;

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

async function connect(): Promise<Link> {
  let result;
  try {
    result = await connectSocket({ role: "command", timeoutMs: CONNECT_TIMEOUT_MS });
  } catch (err) {
    return { status: "no-identity", reason: message(err) };
  }
  if (result.status === "not-running") return { status: "not-running" };
  if (result.status === "rejected") return { status: "refused", reason: result.reason };
  const { host } = result;
  return {
    status: "connected",
    call: (method, params, timeoutMs) => host.apps.call(manifest.id, method, params, { timeoutMs }),
    projectNames: () =>
      host.project.list().then(
        ({ projects }) => new Map(projects.map((p) => [p.id, p.name])),
        () => new Map(),
      ),
    close: () => host.close(),
  };
}

/** An environment variable that is set to something. */
const given = (name: string): string | null => {
  const value = process.env[name];
  return value === undefined || value === "" ? null : value;
};

process.exitCode = await runCli(process.argv.slice(2), {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
  tabId: given("POMADE_TAB_ID"),
  // Claude Code's and Codex's own.
  sessionId: given("CLAUDE_CODE_SESSION_ID") ?? given("CODEX_THREAD_ID"),
  workspace: () => resolveWorkspace(),
  connect,
  read: async (path) => (path !== null ? readFile(path, "utf8") : process.stdin.isTTY ? null : text(process.stdin)),
  // What is written quotes the user.
  write: async (folder, files) => {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    for (const [name, content] of Object.entries(files)) {
      const path = join(folder, name);
      await writeFile(path, content, { mode: 0o600 });
      await chmod(path, 0o600);
    }
  },
});
