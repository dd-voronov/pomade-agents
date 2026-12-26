---
doc: docs/contracts/test-harness.md
audience: engineers
holds: what the tests are run with — the fake Pomade, the fixtures and the hooks specs use
kind: reference
---

# Test harness

- `createSandbox(appId, { workspaceLink? })` (`harness/sandbox.ts`) — `{ root, home, workspace,
  workspaceReal, userData, socketPath, appKey, backendEnv(), snapshot(folder), cleanup() }`. `home`
  and the workspace start as copies of `harness/fixtures/`, their stores seeded with three of the
  synthetic transcripts in `harness/fixtures/transcripts/` (`SEEDED_TRANSCRIPTS`), which the unit
  tests read too. The fixtures are copied with their symlinks as they are. The fixture workspace
  holds a look-alike `Agents/Claude Agent Template` (`CLAUDE.md`, `settings.json`, an own skill and
  a link to a shared one) and `Agents/_shared/skills/` (two skills); both are skipped by the agent
  scan. `workspaceReal` is where the workspace's files are; `workspace` is what Pomade
  and the backend are given — the same folder, or with `workspaceLink` a symlink to it.
- **The stand-in `claude`** (`harness/fixtures/home/bin/claude`) — the sandbox's `.zlogin` puts it first on
  every shell's `PATH`, so no test reaches a real one. With nothing set it fails every call.
  `fakeClaude(sandbox)` (`harness/fake-claude.ts`) sets what it answers per agent — `signedIn`,
  `signedOut`, `prints` (any text and exit status), `slow` — and `calls()` reads what it was run with.
- `startFakePomade({ manifest, socketPath, appKey, host })` (`harness/fake-pomade.ts`) —
  `{ fake, serveWindow(appUrl, port?), env(role?), backendCount(), close() }`: pomade-kit's fake host, reached
  by the backend over the kit's socket side (`serveFakeHost` from `pomade-kit/fake-host/node`, at
  the sandbox's `socketPath` with its `appKey`) and by frames through the kit's
  frame relay (`serveFrameRelay`), whose page `serveWindow` serves and answers the address of. `env()` is the
  environment the kit gives a backend. The app's tabs are the fake host's own (`fake.appTabs`,
  `fake.onAppTab`): `tabs.openApp` opens, focuses or navigates them, `tabs.setRoute` records a
  tab's route; the page shows each open tab with a frame attached to it (`{ tabId }`), so a frame
  reload opens at the tab's recorded route.
- `spawnBackend(sandbox, { entry, nodeArgs?, echo?, pomade?, env? })` (`harness/backend-process.ts`) —
  `{ pid, output(), running(), stop() }`. It runs with `sandbox.backendEnv()` — Pomade's backend
  environment, with `POMADE_APP_STATE` at `<userData>/app-state/<appId>` — then `pomade.env()` over
  it when given, then `env` (`undefined` unsets a variable). It refuses a `HOME`, workspace or state folder outside the sandbox: the
  archive removes agents' files.
- `shimHome(sandbox)`, `shimEnv(sandbox, appId, pomadeHome, terminal)`, `runCommand(entry, args, env)`
  (`harness/command-process.ts`) — the built command (`BUILT_COMMAND` in `harness/app.ts`) run as
  Pomade's shim runs it: `shimHome` writes `<root>/pomade-home/` with `host.json` (the sandbox's
  socket) and the workspace pointer; `shimEnv` is the shim's environment (`POMADE_HOME`,
  `POMADE_APP_ID`, `POMADE_APP_KEY_FILE`, `POMADE_CLIENT=command`, `POMADE_APP_STATE`) plus, for a
  `terminal` `{ tabId, projectId }`, a Pomade terminal's (`POMADE_WORKSPACE`, `POMADE_TAB_ID`,
  `POMADE_PROJECT_ID`) — no `POMADE_SOCKET`, as with the real shim; `runCommand` resolves
  `{ code, stdout, stderr }`.
- Playwright fixtures (`e2e/fixtures.ts`): `manifest`, `sandbox`, `pomade`, `backend`, `openShell`
  (`openWindow(page, pomade)` for a fake Pomade of the spec's own), the finders `tabFrameOf`,
  `tabFrameElement` and `tabButton` by project, and
  the options `seed` — `test.use({ seed: { into(sandbox) } })` writes into the sandbox before the
  backend starts (`null` by default) — `workspaceLink` (`false` by default) and `pomadeSeed` — what
  the fake Pomade has at start besides the fixture projects: its agent tabs, the sessions
  `agentTabs.resume` finds and its workspace files (folders a resume runs in),
  `test.use({ pomadeSeed: { agentTabs: [...], sessions: [...], files: {...} } })` (nothing by default); also its projects and groups, the active project, the roster and the other apps with their screens. A spec that reports as a provider waits for `apiServed` first.
- A real Pomade on a sandbox (`harness/real-pomade.ts`): `POMADE_MAIN`, `POMADE_ELECTRON` and `POMADE_BIN` of the checkout
  `POMADE_REPO` names, `requireBuiltPomade()`, `pomadeEnv(sandbox, extra?)` — its whole environment, nothing of the caller's —
  and `outsideSandbox(root, env)`, the reason not to launch with it, or `null`.
- The full-screen stand-in for Claude Code (`harness/claude-screen.mjs`; its header lists what it takes):
  `useStandInClaude(sandbox, agents, hidden, { paceMs? })` puts it behind the named agents and hides others, `orderAgent(sandbox, id, order)`
  has one act by itself, `agentRuns(sandbox, id, command)` has it run a shell command in its terminal (`{ code, stdout, stderr }`), `writeProjects(sandbox, projects)` writes Pomade's project list (`harness/stand-in-claude.ts`).
- The real Runner beside it (`harness/runner.ts`): `RUNNER_DIST`, its build folder; `startRunner(sandbox, pomadeHome)` → `{ output(), command(...args), stop() }`, its scheduler on the
  sandbox and the `pomade-runner` command; `commandsOnPath(sandbox, pomadeHome)` for the login shells its runs start in; `shortUserData(sandbox)`, the names under which its socket's path fits.
- The Pomade smoke (`e2e/pomade/`, `npm run e2e:pomade`): `e2e/pomade/pomade.ts` launches a built
  Pomade on a sandbox (`launchPomade(sandbox, devApps?, pomadeHome?)` — with `pomadeHome` its
  commands are on: shims in `<pomadeHome>/bin`, first on its terminals' `PATH`; `pomadeApps`), connects Pomade's own client
  (`platformClient`) or an app's (`appClient(sandbox, appId)`) and holds the stand-in agent (`STAND_IN_AGENT`): a zsh script mapped onto the
  fixture folder agent that says what it was started with (`AGENT_ARGS[…]`), writes a Claude-shaped transcript on its first
  prompt — with an answer on the model and at the effort it was started with, when it was —, takes
  `--resume <id>` as Pomade's resume starts it, and on the prompt `/show` runs
  `pomade-agents show --json` from its `PATH` into `<store>/show.json`.
- Fixture files the agent page reads (`harness/fixtures/`): the folder agent's `settings.json` (permissions, an
  enabled and a disabled plugin) and `.claude.json` (one MCP server), the built-in Claude's
  `settings.json` permissions and the home `.claude.json` (two MCP servers), Codex's approval policy,
  sandbox and MCP server in `config.toml`. Memory folders are named after the sandbox's own path, so a
  spec writes them (`e2e/agent-page.spec.ts`).
- Transcript helpers (`e2e/transcripts.ts`): `prompt` and `answer` (Claude Code lines; a prompt
  may record a git branch, an answer carries its model, effort, usage and text), `claudeSession(sandbox, id, lines)`, `projectFolder(sandbox,
  projectId)`, and `seedIntoProject(sandbox, projectId)`, which moves the seeded transcripts' start
  folders into a fixture project.
