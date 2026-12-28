// An agent that leads a run, in a real keeper from the sources: the stand-in for Claude Code's screen (`harness/claude-screen.mjs`) is started by a login
// shell, followed by what it draws, ended by its exit command, and lives through a backend that is replaced and a keeper that is.

import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { createAgentTurns } from "pomade-kit/agent-run";
import { connectKeeper } from "pomade-kit/node";
import { POMADE_ENV } from "pomade-kit/protocol";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { POMADE_HOME, createSandbox, type Sandbox } from "../../../../harness/sandbox.ts";
import { agentRuns, orderAgent, useClaudeInShell } from "../../../../harness/stand-in-claude.ts";
import { launchSpec } from "../../roster/launch-spec.ts";
import { createLiveState } from "../../sessions/live-state.ts";
import { openKeeper } from "./keeper.ts";
import { createLeads, type LedRun, type Leads } from "./leads.ts";
import { openLeadStore } from "./store.ts";

const APP = "pomade-agents";
const ENTRY = fileURLToPath(new URL("../../../keeper/entry.ts", import.meta.url));
const SLOW = 60_000;
const within = { timeout: 30_000, interval: 50 };

let sandbox: Sandbox;
let run: LedRun | null;
const lines: string[] = [];
const open: Leads[] = [];

async function backend(version = "one"): Promise<Leads> {
  const env = sandbox.backendEnv();
  // The keeper gets the environment of the process that starts it, which Pomade makes: here it is the test's own, so the sandbox's is put into it.
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const socketPath = env[POMADE_ENV.keeperSocket] ?? "";
  const log = (line: string): void => void lines.push(line);
  const leads = createLeads({
    store: await openLeadStore(env[POMADE_ENV.appState] ?? "", log),
    workspace: sandbox.workspace,
    env,
    app: "Agents",
    appId: APP,
    keeper: (listeners) => openKeeper({ entry: ENTRY, version, socketPath, app: APP, key: sandbox.appKey, logFile: join(sandbox.root, "keeper.log"), keychainCheck: "true", log }, listeners),
    turns: createAgentTurns({ socketPath, app: APP, log }),
    shell: "/bin/zsh",
    live: createLiveState(() => new Date()),
    runOf: () => run,
    findSession: () => null,
    answerOf: () => Promise.resolve("answered"),
    bind: () => undefined,
    closed: () => undefined,
    changed: () => undefined,
    now: () => new Date(),
    log,
  });
  open.push(leads);
  return leads;
}
const start = (leads: Leads): Promise<string> =>
  leads.start({
    what: "sessions",
    agent: "claude",
    provider: "claude",
    spec(sessionId) {
      const built = launchSpec({ command: "claude", provider: "claude", modes: ["normal"] }, { agent: "claude", mode: "normal", sessionId, prompt: "Lead a run" });
      if (!built.ok) throw new Error(built.problem);
      return built.spec;
    },
    sources: [],
    after: 0,
  });
const session = (leads: Leads): string => leads.told()[0]?.session ?? "";
const keeperNow = async (): Promise<{ version: string; pid: number } | null> => {
  const reached = await connectKeeper({ socketPath: sandbox.backendEnv()[POMADE_ENV.keeperSocket] ?? "", app: APP, role: "owner", key: sandbox.appKey });
  if (reached.status !== "connected") return null;
  reached.keeper.close();
  return reached.keeper.keeper;
};

beforeEach(async () => {
  run = null;
  lines.length = 0;
  sandbox = await createSandbox(APP);
  const bin = join(sandbox.root, POMADE_HOME, "bin");
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, "pomade-agents"), "#!/bin/sh\necho the app\n", { mode: 0o755 });
  await useClaudeInShell(sandbox);
});
afterEach(async () => {
  for (const leads of open.splice(0)) await leads.leave();
  await sandbox.cleanup();
  vi.unstubAllEnvs();
});

it("runs in the workspace with the app's command, and ends by its exit command", { timeout: SLOW }, async () => {
  const leads = await backend();
  await start(leads);
  await vi.waitFor(() => expect(lines.join("\n")).toContain("connected"), within);
  const told = await vi.waitFor(() => agentRuns(sandbox, session(leads), "pomade-agents; pwd; echo $CLAUDE_CODE_SESSION_ID $POMADE_PROJECT_ID =$POMADE_APP_KEY_FILE", 2000), within);
  expect(told.stdout.trim().split("\n")).toEqual(["the app", await realpath(sandbox.workspace), `${session(leads)} __workspace__ =`]);

  await orderAgent(sandbox, session(leads), "permission");
  await vi.waitFor(() => expect(leads.told()[0]?.waitsSince).not.toBeNull(), within);
  run = { run: 1, how: "ended", sources: [] };
  await orderAgent(sandbox, session(leads), "say go on");
  await leads.stop(leads.told()[0]?.lead ?? "");
  expect(leads.told()[0]?.ended).toMatchObject({ state: "done" });
});

it("answers a program that asks its terminal for the background with Pomade's, told before the session or after", { timeout: SLOW }, async () => {
  const env = sandbox.backendEnv();
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const keeper = openKeeper(
    { entry: ENTRY, version: "one", socketPath: env[POMADE_ENV.keeperSocket] ?? "", app: APP, key: sandbox.appKey, logFile: join(sandbox.root, "keeper.log"), keychainCheck: "true", log: (line) => void lines.push(line) },
    { heard: () => undefined, exited: () => undefined, wanted: () => false },
  );
  const asked = async (id: string): Promise<string> => {
    const file = join(sandbox.root, `${id}.txt`);
    await keeper.spawn({ id, title: id, argv: ["/bin/sh", "-c", `stty raw -echo; printf '\\033]11;?\\007'; dd bs=64 count=1 2>/dev/null > '${file}'`], cwd: sandbox.workspace });
    return vi.waitFor(async () => {
      const text = await readFile(file, "utf8");
      expect(text).toContain("rgb:");
      return text;
    }, within);
  };
  try {
    keeper.setTheme({ base: "dark", colours: ["#ffffff", "#120b1f", "#ff4fa3"] });
    expect(await asked("first")).toContain("rgb:1212/0b0b/1f1f");
    keeper.setTheme({ base: "light", colours: ["#000000", "#f8f2e7", "#c2603c"] });
    expect(await asked("second")).toContain("rgb:f8f8/f2f2/e7e7");
  } finally {
    await vi.waitFor(async () => {
      await keeper.end();
      expect(await keeperNow()).toBeNull();
    }, within);
    keeper.close();
  }
});

it("types the exit command once the turn is done, and says that a run was never begun", { timeout: SLOW }, async () => {
  const leads = await backend();
  await start(leads);
  await vi.waitFor(() => agentRuns(sandbox, session(leads), "true", 2000), within);
  await orderAgent(sandbox, session(leads), "done");
  await vi.waitFor(() => expect(leads.going()).toBe(0), within);
  expect(leads.told()[0]?.ended).toMatchObject({ state: "failed", reason: "the agent ended its turn without beginning a run" });
  const [file] = await vi.waitFor(async () => [await readFile(join(sandbox.home, ".claude/projects", sandbox.workspaceReal.replace(/[^a-zA-Z0-9]/g, "-"), `${session(leads)}.jsonl`), "utf8")], within);
  expect(file).toContain("<command-name>/exit</command-name>");
});

it("goes on while another backend with another keeper takes it up", { timeout: SLOW }, async () => {
  const first = await backend();
  await start(first);
  const id = session(first);
  await vi.waitFor(() => agentRuns(sandbox, id, "true", 2000), within);
  const before = await keeperNow();
  await first.leave();

  const second = await backend("two");
  second.takeUp();
  await vi.waitFor(async () => expect(await keeperNow()).toMatchObject({ version: "two" }), within);
  expect((await keeperNow())?.pid).not.toBe(before?.pid);
  expect(second.going()).toBe(1);
  expect((await agentRuns(sandbox, id, "echo still here")).stdout).toBe("still here\n");
  run = { run: 1, how: "ended", sources: [] };
  await orderAgent(sandbox, id, "done");
  await vi.waitFor(() => expect(second.told()[0]?.ended).toMatchObject({ state: "done" }), within);
  // One that holds nothing goes with its backend.
  await second.leave();
  expect(await keeperNow()).toBeNull();
});

it("says why when its agent crashed, and ends it when Pomade quits", { timeout: SLOW }, async () => {
  const leads = await backend();
  await start(leads);
  await vi.waitFor(() => agentRuns(sandbox, session(leads), "true", 2000), within);
  await orderAgent(sandbox, session(leads), "crash");
  await vi.waitFor(() => expect(leads.told()[0]?.ended).toMatchObject({ state: "failed", reason: "the agent exited with status 1" }), within);

  await start(leads);
  await vi.waitFor(() => agentRuns(sandbox, session(leads), "true", 2000), within);
  await leads.quit();
  expect(leads.told()[0]?.ended).toMatchObject({ state: "failed", reason: "Pomade was quit" });
  expect(await keeperNow()).toBeNull();
});
