// Before an install: whether the Pomade that runs is new enough for this app. A Pomade updated on disk goes on as the old one until it is reopened.
// It is the Pomade the install goes to (`pomade-command.ts`): its `host.json` names its socket, and its `welcome` its version.

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { connectSocket } from "pomade-kit/node";

import manifest from "../public/manifest.json" with { type: "json" };
import { LEAST_POMADE, olderThan } from "../src/shared/least-pomade.ts";
import { findPomadeCommand } from "./pomade-command.ts";

/** Why it must not be installed into the Pomade of `home`, or `null`; one that does not run or was never told of the app cannot be asked. */
export async function pomadeProblem(home: string): Promise<string | null> {
  let socketPath: string;
  try {
    socketPath = (JSON.parse(readFileSync(join(home, "host.json"), "utf8")) as { socket: string }).socket;
  } catch {
    return null;
  }
  const keyFile = join(dirname(dirname(socketPath)), "app-keys", manifest.id);
  if (!existsSync(keyFile)) return null;
  const result = await connectSocket({ socketPath, appId: manifest.id, keyFile, role: "command", env: {}, timeoutMs: 3000 });
  if (result.status !== "connected") return null;
  const have = result.host.welcome.pomadeVersion;
  result.host.close();
  return olderThan(have) ? `Pomade ${have} is running; this app needs Pomade ${LEAST_POMADE} or later. Quit and reopen Pomade, then install again.` : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() === true;
  const command = findPomadeCommand(process.env, fileURLToPath(new URL("..", import.meta.url)), isFile);
  const problem = command === null ? null : await pomadeProblem(dirname(dirname(command)));
  if (problem !== null) {
    console.error(problem);
    process.exitCode = 1;
  }
}
