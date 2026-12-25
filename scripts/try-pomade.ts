// `npm run try:pomade`: a real, built Pomade with this build of the app in it, for a person to click around in. Its
// home, workspace and user data are a throwaway sandbox full of made-up sessions, its agents are a stand-in, and it
// does not start unless every place it is given lies in that sandbox. Quitting Pomade or stopping the command ends what was
// started and removes the sandbox. Arguments go to Pomade's Electron (`-- --remote-debugging-port=<port>` lets a program drive it);
// `POMADE_MAIN_BACKGROUND=1` leaves the window behind the others.

import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { openSync } from "node:fs";
import { access, readFile, rm } from "node:fs/promises";
import { join, sep } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

import { connectSocket } from "pomade-kit/node";
import type { HostClient } from "pomade-kit/sdk";

import { BUILD_DIR, readManifest } from "../harness/app.ts";
import { BUILT_IN, claudeLimits, fakeClaude } from "../harness/fake-claude.ts";
import { POMADE_ELECTRON, POMADE_MAIN, outsideSandbox, pomadeEnv, requireBuiltPomade } from "../harness/real-pomade.ts";
import { createSandbox, type Sandbox } from "../harness/sandbox.ts";
import { orderAgent, useStandInClaude, writeProjects } from "../harness/stand-in-claude.ts";
import { APP_INFO_METHOD, isAppInfo } from "../src/shared/api.ts";
import { SESSIONS_GET_METHOD, SESSIONS_LIST_METHOD, SESSIONS_OPEN_METHOD, SESSIONS_SET_STATUS_METHOD, isSessionsAnswer, isSessionsGetResult, type Session } from "../src/shared/sessions.ts";
import { CRASHED, FROM_COPY, NEEDS_YOU, PROJECTS, WAITING, WORKING, oldTranscripts, storeOf, transcriptOf, writeTryOut } from "./try-out-sessions.ts";

/** How long the stand-in agent works on a message. */
const PACE_MS = 6000;
/** Pomade gives its backends 3 s to end; past this it is killed. */
const QUIT_MS = 15_000;

const manifest = readManifest();

async function until<T>(what: string, look: () => Promise<T | null | undefined | false>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    stopping.signal.throwIfAborted();
    const found = await look();
    if (found !== null && found !== undefined && found !== false) return found;
    if (Date.now() > end) throw new Error(`${what}: not within ${ms / 1000} s`);
    await wait(200);
  }
}

const stopping = new AbortController();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => stopping.abort(new Error("stopped")));

/** Every process below `pid` now, with the moment each started: a number used again later is another process. */
function below(pid: number): Map<number, string> {
  const rows = execFileSync("/bin/ps", ["-axo", "pid=,ppid=,lstart="], { encoding: "utf8" })
    .split("\n")
    .flatMap((row) => {
      const [, child, parent, started] = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(row) ?? [];
      return started === undefined ? [] : [{ child: Number(child), parent: Number(parent), started }];
    });
  const found = new Map<number, string>();
  const add = (parent: number): void => {
    for (const row of rows) {
      if (row.parent !== parent || found.has(row.child)) continue;
      found.set(row.child, row.started);
      add(row.child);
    }
  };
  add(pid);
  return found;
}

function startedAt(pid: number): string | null {
  try {
    return execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

function kill(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw err;
  }
}

/** Pomade's own client: it calls the app's API. Throws before Pomade has issued its key. */
async function connected(sandbox: Sandbox): Promise<HostClient | null> {
  const answer = await connectSocket({ socketPath: sandbox.socketPath, appId: "pomade", keyFile: join(sandbox.userData, "app-keys", "pomade"), role: "command", env: {} });
  return answer.status === "connected" ? answer.host : null;
}

/** Live now as the made-up sessions start: one Waiting, one that crashed, one that needs the user, one at work. */
async function setTheStage(sandbox: Sandbox, host: HostClient): Promise<void> {
  const call = (method: string, params: Record<string, unknown>): Promise<unknown> => host.apps.call(manifest.id, method, params as never, { timeoutMs: 20_000 });
  const session = async (id: string): Promise<Session | null> => {
    const answer = await call(SESSIONS_GET_METHOD, { id }).catch(() => null);
    return isSessionsGetResult(answer) ? answer.session : null;
  };
  await until("the app reads the made-up sessions", async () => {
    const answer = await call(SESSIONS_LIST_METHOD, {}).catch(() => null);
    return isSessionsAnswer(answer) && !answer.indexing && answer.sessions.length > 0;
  });
  const info = await call(APP_INFO_METHOD, {});
  const places = isAppInfo(info) ? [info.workspaceReal, info.dataDir, info.stateDir] : [null];
  if (!places.every((place) => place?.startsWith(sandbox.root + sep))) throw new Error(`the app works outside the sandbox: ${JSON.stringify(info)}`);

  await call(SESSIONS_SET_STATUS_METHOD, { ids: [FROM_COPY], status: "done" });
  await until("a copy of the session that is read from its copy", () => access(join(sandbox.workspace, "Apps", manifest.id, "sessions", "claude", `${FROM_COPY}.tar.gz`)).then(() => true, () => false));
  await rm(transcriptOf(sandbox, FROM_COPY));

  // Each opens in front of the one before, whose turn ends unseen.
  const acts: [string, string, (s: Session) => boolean][] = [
    [WAITING, "say Add a bed for the herbs", (s) => s.live === "working"],
    [CRASHED, "say crash", (s) => s.crashedAt !== null],
    [NEEDS_YOU, "say question", (s) => s.live === "needs-you"],
    [WORKING, "say long", (s) => s.live === "working"],
  ];
  for (const [id, order, done] of acts) {
    await call(SESSIONS_OPEN_METHOD, { id });
    await until(`an agent for ${id}`, async () => (await session(id))?.live === "idle");
    await orderAgent(sandbox, id, order);
    await until(`${order} in ${id}`, async () => {
      const now = await session(id);
      return now !== null && done(now);
    });
  }
}

const guide = (sandbox: Sandbox): string => `
Pomade is open on made-up data, with a home folder and a workspace of its own. Your Pomade, agents and sessions are not touched.

  Everything     ${sandbox.root}
  Home folder    ${sandbox.home}
  Workspace      ${sandbox.workspace}
  Pomade's log   ${join(sandbox.root, "pomade.log")}

WHERE TO LOOK
  Press the robot icon in the narrow strip: Live now. Its button Sessions opens the Sessions tab, the gear there opens Settings.

WHAT IS IN IT
  Projects       ${PROJECTS.map(({ name }) => name).join(", ")}. Most sessions are in Quiz Lab.
  Live now       Spring beds: Waiting (amber). Questions by season: Needs you (red). Timer for exam mode: crashed (red). Cards for chapter 3: Working.
  Names          one with no name, one very long, and Import from a table, a fork of Import from a file.
  Kinds          Yours, Crew, Job, Background and Test. Crew and Test are set by hand here.
  Archive        Nightly reports (a job) and Picture captions (a script) are Done for more than 3 days: the archive takes both.
                 The scoring rules is as old, but yours: it stays. The archive first looks a minute after Pomade started.
  From its copy  Swap two answers: its original is deleted, the app reads its own copy. Resume brings it back.
  Old folder     to add in Settings, under Transcript folders: ${oldTranscripts(sandbox).replace(sandbox.home, "~")}

WHAT THE AGENT DOES
  It is a stand-in, no real Claude Code: it costs nothing and answers "Done.". Start one with + in the tab bar. Type into its tab and press Enter:
  question       asks you something after ${PACE_MS / 1000} seconds: Needs you. Enter answers it.
  permission     asks for a permission: Needs you.
  crash          ends with an error: the session gets a red row.
  long           works until you press Esc.
  /clear         starts a new session in the same tab: the next message is its first, and the old session is Finished.
  /exit          ends the agent.
  anything else  gets an answer after ${PACE_MS / 1000} seconds. Look at another tab or window before that, and the session is Waiting.

TO STOP
  Quit Pomade (Cmd+Q in its window, then Quit and Quit anyway), or press Ctrl+C here. Either stops everything and deletes the made-up data.
  Links and folder pickers do nothing in this Pomade. A tab named zsh is a real terminal on this Mac: what you type there is done for real.
`;

requireBuiltPomade();
await access(join(BUILD_DIR, "manifest.json"));
const sandbox = await createSandbox(manifest.id);
let host: HostClient | null = null;
let failed = false;
try {
  await writeTryOut(sandbox);
  await writeProjects(sandbox, PROJECTS);
  await useStandInClaude(sandbox, ["claude", "claude-libra"].map((id) => ({ id, store: storeOf(sandbox, id) })), ["codex"], { paceMs: PACE_MS });
  await (await fakeClaude(sandbox)).signedIn(BUILT_IN, { email: "nora@example.com" }, claudeLimits(34, 61, 20));

  const env = await pomadeEnv(sandbox, {
    POMADE_DEV_APPS: BUILD_DIR,
    // A window like any other, and the question before Pomade quits with agents at work.
    POMADE_TEST_ACTIVATE: "1",
    POMADE_TEST_QUIT_CONFIRM: "1",
    ...(process.env.POMADE_MAIN_BACKGROUND === "1" ? { POMADE_MAIN_BACKGROUND: "1" } : {}),
  });
  const refused = await outsideSandbox(sandbox.root, env);
  if (refused !== null) throw new Error(`Pomade is not started: ${refused}`);

  const log = openSync(join(sandbox.root, "pomade.log"), "a");
  // A process group of its own: Ctrl+C reaches this command alone, which then stops Pomade.
  const pomade = spawn(POMADE_ELECTRON, [POMADE_MAIN, ...process.argv.slice(2)], { cwd: sandbox.workspace, env, stdio: ["ignore", log, log], detached: true });
  const { pid } = pomade;
  if (pid === undefined) throw new Error(`could not start ${POMADE_ELECTRON}`);
  const started = new Map<number, string>();
  const note = (): void => {
    for (const [child, at] of below(pid)) started.set(child, at);
  };
  const noting = setInterval(note, 2000);
  const exited = new Promise<void>((resolve) => pomade.once("exit", () => resolve()));
  // Pomade quit by the user ends everything, also while the stage is being set.
  void exited.then(() => stopping.abort(new Error("Pomade quit")));
  try {
    console.log("Starting Pomade on made-up data. This takes about 20 seconds: agent tabs open by themselves.");
    host = await until("Pomade answers", () => connected(sandbox).catch(() => null));
    await setTheStage(sandbox, host);
    console.log(guide(sandbox));
    await once(stopping.signal, "abort");
  } catch (err) {
    if (!stopping.signal.aborted) {
      failed = true;
      console.error(`${err instanceof Error ? err.message : String(err)}\n${(await readFile(join(sandbox.root, "pomade.log"), "utf8")).split("\n").slice(-30).join("\n")}`);
    }
  } finally {
    clearInterval(noting);
    if (pomade.exitCode === null && pomade.signalCode === null) {
      note();
      pomade.kill("SIGTERM");
      await Promise.race([exited, wait(QUIT_MS, undefined, { ref: false }).then(() => pomade.kill("SIGKILL"))]);
      await exited;
    }
    for (const [child, at] of started) if (startedAt(child) === at) kill(child);
  }
} catch (err) {
  failed = true;
  console.error(err instanceof Error ? err.message : String(err));
} finally {
  host?.close();
  await sandbox.cleanup();
  console.log("Stopped. The made-up data is deleted.");
}
process.exit(failed ? 1 : 0);
