// The real Runner app beside this one in a real Pomade on a sandbox. `RUNNER_DIST` names its build folder, which is only read. Pomade starts
// Runner's scheduler as a login item, which a test Pomade does not: the harness starts it as that would, everything it reads and writes in the
// sandbox. The scheduler starts a keeper, which outlives it and holds the terminals of its runs; `stop` ends both and what runs in them.

import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";

import { connectKeeper } from "pomade-kit/node";

import { POMADE_ELECTRON, pomadeEnv } from "./real-pomade.ts";
import type { Sandbox } from "./sandbox.ts";

export const RUNNER_ID = "pomade-runner";
/** Runner's build folder; `undefined`: there is none to test with. */
export const RUNNER_DIST = process.env.RUNNER_DIST;

export interface Runner {
  output(): string;
  /** `pomade-runner <args>`, through the command Pomade put into its command folder. */
  command(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }>;
  stop(): Promise<void>;
}

/** The sandbox's user data for a Pomade with Runner in it, and for Runner: its socket lies in there, and a socket's path must fit in 103 bytes, so
 *  macOS's temporary folder goes by its shorter name. */
export function shortUserData(sandbox: Sandbox): Record<string, string> {
  const userData = sandbox.userData.replace(/^\/private\/var\//, "/var/");
  return { POMADE_MAIN_USER_DATA: userData, POMADE_USER_DATA: userData };
}

/** Pomade's commands on the `PATH` of the sandbox's login shells, as the line Pomade adds to the user's own shell profile does. */
export const commandsOnPath = (sandbox: Sandbox, pomadeHome: string): Promise<void> => appendFile(join(sandbox.home, ".zlogin"), `export PATH="${pomadeHome}/bin:$PATH"\n`);

/** Start Runner's scheduler for the Pomade that runs on the sandbox with `pomadeHome`; resolves once the two are connected. */
export async function startRunner(sandbox: Sandbox, pomadeHome: string): Promise<Runner> {
  if (RUNNER_DIST === undefined || !existsSync(join(RUNNER_DIST, "backend/scheduler.mjs"))) throw new Error("RUNNER_DIST names no built Runner");
  const { socket } = JSON.parse(await readFile(join(pomadeHome, "host.json"), "utf8")) as { socket: string };
  const keeperSocket = join(sandbox.userData, "run", "keepers", `${RUNNER_ID}.sock`);
  const env = await pomadeEnv(sandbox, { ...shortUserData(sandbox), POMADE_HOME: pomadeHome });
  const child = spawn(POMADE_ELECTRON, [join(RUNNER_DIST, "backend/scheduler.mjs")], {
    env: { ...env, ELECTRON_RUN_AS_NODE: "1", POMADE_APP_ID: RUNNER_ID, POMADE_APP_KEY_FILE: join(env.POMADE_USER_DATA ?? "", "app-keys", RUNNER_ID), POMADE_CLIENT: "backend", POMADE_SOCKET: socket, POMADE_KEEPER_SOCKET: keeperSocket },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));

  const runner: Runner = {
    output: () => output,
    command: (...args) =>
      new Promise((resolve) => {
        execFile(join(pomadeHome, "bin", "pomade-runner"), args, { env, timeout: 30_000 }, (err, stdout, stderr) => resolve({ code: err === null ? 0 : typeof err.code === "number" ? err.code : 1, stdout, stderr }));
      }),
    async stop() {
      if (child.exitCode === null && child.signalCode === null) {
        const gone = once(child, "exit");
        child.kill("SIGKILL");
        await gone;
      }
      const connected = await connectKeeper({ socketPath: keeperSocket, app: "pomade", timeoutMs: 1000 });
      if (connected.status !== "connected") return;
      // Each session leads a process group of its own.
      const groups = (await connected.keeper.list().catch(() => [])).flatMap(({ pid }) => (pid === null || pid <= 1 ? [] : [-pid]));
      const { pid } = connected.keeper.keeper;
      connected.keeper.close();
      for (const one of [pid, ...groups]) {
        try {
          process.kill(one, "SIGKILL");
        } catch {
          // It ended by itself.
        }
      }
    },
  };
  for (const until = Date.now() + 20_000; !output.includes("connected to Pomade"); await new Promise((resolve) => setTimeout(resolve, 50))) {
    if (Date.now() < until && child.exitCode === null) continue;
    await runner.stop();
    throw new Error(`Runner's scheduler did not reach Pomade:\n${output}`);
  }
  return runner;
}
