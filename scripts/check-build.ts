// The last step of `npm run build`: fails the build when `dist/` is not an installable app folder, or when its keeper does not run a session from a
// copy of it, as an installed app does: beside the repo, what the build forgot would be found in the repo's own `node_modules`.

import { randomBytes } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { connectKeeper, endKeeper, startKeeper } from "pomade-kit/node";
import { POMADE_ENV } from "pomade-kit/protocol";

import { buildFolderProblems } from "./build-folder.ts";
import { KEEPER_ENTRY } from "./keeper-build.ts";

const SESSION_MS = 15_000;

/** Why the keeper of the build folder `dir` does not run a session; `null`: it does. */
async function keeperProblem(dir: string): Promise<string | null> {
  const root = await mkdtemp(join(await realpath(tmpdir()), "pa-build-"));
  const app = "pomade-agents";
  const key = randomBytes(16).toString("hex");
  const socketPath = join(root, "keeper.sock");
  const logFile = join(root, "keeper.log");
  try {
    await cp(dir, join(root, "app"), { recursive: true });
    await mkdir(join(root, "home"));
    await writeFile(join(root, "key"), key, { mode: 0o600 });
    const env = { HOME: join(root, "home"), PATH: "/usr/bin:/bin", SHELL: "/bin/zsh", [POMADE_ENV.appId]: app, [POMADE_ENV.keyFile]: join(root, "key"), [POMADE_ENV.keeperSocket]: socketPath };
    const started = await startKeeper({ entry: join(root, "app", KEEPER_ENTRY), args: ["build-check"], socketPath, app, logFile, env });
    if (started.status === "failed") return `it does not start: ${started.reason}\n${await readFile(logFile, "utf8").catch(() => "")}`;
    const reached = await connectKeeper({ socketPath, app, role: "owner", key });
    if (reached.status !== "connected") return `it does not answer: ${reached.status}`;
    const { keeper } = reached;
    await keeper.watch();
    const code = new Promise<number | null | string>((resolve) => {
      keeper.onEvent((event) => event.type === "exit" && resolve(event.exit.code));
      setTimeout(() => resolve(`no end within ${SESSION_MS} ms`), SESSION_MS).unref();
    });
    await keeper.spawn({ title: "check", argv: ["/bin/sh", "-c", "exit 7"], cwd: root });
    const ended = await code;
    keeper.close();
    return ended === 7 ? null : `a session in it ended with ${String(ended)}, not with 7`;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  } finally {
    await endKeeper({ socketPath, app, key });
    await rm(root, { recursive: true, force: true });
  }
}

const dist = fileURLToPath(new URL("../dist", import.meta.url));
const problems = await buildFolderProblems(dist);
if (problems.length === 0) {
  const problem = await keeperProblem(dist);
  if (problem !== null) problems.push(`${KEEPER_ENTRY}: ${problem}`);
}
if (problems.length > 0) {
  for (const problem of problems) console.error(`dist/${problem}`);
  process.exit(1);
}
