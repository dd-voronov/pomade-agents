---
doc: docs/modules/core/testing.md
audience: engineers, product
holds: how the app is tested — the gate, unit tests, the fake Pomade and its window, the sandbox, the command process harness, the Playwright fixtures, dev:fake, the specs inside a real Pomade, and the try-out for a person
kind: reference
---

# Testing

Three layers, each with one job, all running off the real machine: **unit tests** for logic with no
host, **e2e against a fake Pomade** for the built app's frames and backend together, and a **smoke
inside a real Pomade** for what only Pomade can show. Interfaces of the harness:
[CONTRACTS "Test harness"](../../contracts/test-harness.md#test-harness).

## The gate

```
npm run lint && npm run typecheck && npm run build && npm run test:unit && npm run e2e
```

`npm run e2e:pomade` (build, then the real-Pomade smoke) is outside the gate: it needs a built Pomade
checkout and runs one Electron app at a time.

- **Lint** — type-aware typescript-eslint with hand-picked rules (floating and misused promises,
  exhaustive switches, unused bindings), the React hooks rules for the UI and Playwright's
  missing-await rules for the e2e; `--max-warnings 0`. Each glob is checked against exactly one tsconfig
  (`eslint.config.mjs`).
- **Typecheck** — three programs: `tsconfig.ui.json` (`src/ui`, `src/shared`),
  `tsconfig.node.json` (backend, shared, unit tests, `harness/`, `scripts/`, configs) and
  `tsconfig.e2e.json` (`e2e/`, the Playwright configs). `src/shared` is in both UI and node programs: keep it free of
  Node and DOM APIs.
- **Build** is part of the gate because the e2e runs the **built** app, backend and command
  (`dist/`), not the source. It ends with `scripts/check-build.ts`, which fails when `dist/` is not an
  installable folder ([interfaces](../interfaces/command.md#the-build-check)).

## Unit tests

Vitest, in Node (no DOM): `src/**/*.test.ts`, `harness/**/*.test.ts`, `scripts/**/*.test.ts`, each
next to the code it tests. UI logic is therefore tested as pure models (`*-model.test.ts`, `routes.test.ts`),
and anything that needs rendering goes to e2e. Fixtures: synthetic transcripts in
`harness/fixtures/transcripts/` (`TRANSCRIPTS`, read by the stores' tests and seeded into sandboxes).
Core's own: `locations`, `run-record`, `routes`, `pomade-command`, and `manifest.test.ts` (the manifest
against the code, [App shell](app-shell.md#manifest-and-capabilities)). `harness/fake-pomade.test.ts`
runs the **real backend from source** (`SOURCE_BACKEND`) against the fake Pomade: connect, `app.info` with
every location inside the sandbox, SIGTERM stop with status 0 and nothing written but the state folder and the
app's data, a wrong key refused.

## The fake Pomade

`startFakePomade({ manifest, socketPath, appKey, host })` (`harness/fake-pomade.ts`) is one
`pomade-kit` fake host (`createFakeHost`) reachable the two ways the real Pomade is:

- **Socket** — `serveFakeHost` (`pomade-kit/fake-host/node`) listens at `<userData>/run/pomade.sock` and
  checks the app key at `<userData>/app-keys/<appId>`; the backend connects as it does to Pomade
  (`stayConnected`). `pomade.env()` is the environment the kit gives a backend; `backendCount()` is how
  many are connected and welcomed.
- **Frames** — the kit's **frame relay** (`serveFrameRelay`), started by `pomade.serveWindow(appUrl, port?)`,
  which answers the address of a page standing in for Pomade's window: a strip with the Agents icon, a
  side panel with its frame (`panel-frame-agents`), and a tab area where each app tab the host opens gets
  a button (`tab-<tabId>`) and a frame (`tab-frame-<tabId>`, with `data-project-id`). The relay attaches
  each frame to the fake host. One fake host therefore answers both the backend's socket and the frames,
  so a frame's `apps.call` reaches the backend that called `api.serve`. The frames are not sandboxed.
- **Tabs** are the fake host's: `tabs.openApp` opens, focuses or navigates, `tabs.setRoute` records a
  route; `fake.openedTabs` (every call), `fake.appTabs` (open tabs with their routes), `fake.badges`,
  `fake.openedAgentTabs`, `fake.focusedAgentTabs`, `fake.openedPages` (every `apps.open`) and
  `fake.callApi` are what specs assert on. A frame reloaded in a tab opens at that tab's recorded
  route, as in Pomade.
- The window and the app are served on **different origins**, as Pomade serves an app on its own origin.

`FakeHostOptions` pass through `host`: `projects`, `activeProject`, `workspaceRoot`, `pomadeVersion`,
`hostApi` (a newer one shows the "needs an update" state), `agentTabs`, `sessions` (what
`agentTabs.resume` finds), `files`, `groups`, `roster`, `startId` (which launch of Pomade it is) and
`apps` (the other installed apps: their API, tab kinds and screens; `apps.open` of an app not listed
is `app-absent`). Fixture projects are `alpha` and `beta` (`FIXTURE_PROJECTS`);
`FIXTURE_AGENTS` is the roster the fixture home and workspace give (`claude`, `codex`, `claude-libra`).

### The test provider

An agent provider in a test is the kit's `createTestProvider` (`pomade-kit/fake-host`): an invented
app, `harbor` unless named, with one agent and a chain of three sessions (`reports.started`, and the
later steps of the story), whose `reportAgent(fake)` and `reportSessions(fake, sessions)` call the
app under test through `fake.callApi` as that app. The options name its app id, project, group,
session ids (to match seeded transcripts) and start time. The backend serves a moment after it
connects, so a spec awaits `apiServed(pomade, output)` (`e2e/fixtures.ts`) before the first report.
`src/backend/sessions/reports.test.ts` uses the same provider. To have the provider's pages open, a
spec lists its app in `apps`.

## The sandbox

`createSandbox(appId, { workspaceLink? })` (`harness/sandbox.ts`) makes one throwaway folder under the
real tmp path holding everything a run may touch: `home/` (copies of `.claude`, `.codex`, `.zshrc` from
`harness/fixtures/home`, and the stand-in `claude` and `codex` below), `workspace/` (a copy of `harness/fixtures/workspace`: two projects, the
folder agent `claude-libra`, the agent template `Agents/Claude Agent Template` and the shared
skills in `Agents/_shared/skills`; symlinks are copied as they are, so the template's skill links
point inside the copy), `ud/` (Pomade's user data: `run/pomade.sock`, `app-keys/<appId>`), and
three seeded transcripts (`SEEDED_TRANSCRIPTS`: one per kind of store). `backendEnv()` is the **whole**
environment a backend gets — `HOME`, a minimal `PATH`, `POMADE_*` — and nothing of the caller's, so a
test can never read the real stores or the real `Apps/`.

- **Stand-in `claude` and `codex`** (`harness/fixtures/home/bin/`): `.zlogin` puts that folder first on
  the shell's `PATH`, so a run never reaches an installed one. They answer, agent by agent, from
  `<sandbox>/claude/` and `<sandbox>/codex/`, which `fakeClaude` (`harness/fake-claude.ts`: signed in with
  limits, signed out, exact output, slow) and `fakeCodex` (`harness/fake-codex.ts`: the same over
  `app-server` JSON lines, a refusal, and `rate_limits` records for transcripts) write; each logs its calls.
  Without its folder a stand-in fails every call, so an agent's sign-in stays unknown. Every name and address
  in them is made up.
- `workspaceLink: true` names the workspace through a symlink, as a symlinked Pomade workspace is.
  `workspaceReal` is where the files are.
- `snapshot(folder)` hashes every file under a folder inside the sandbox; the e2e compare it with
  `fixtureSnapshots()` to prove what the backend wrote (the state folder, `Apps/pomade-agents/`) and
  that the stores stayed byte-identical.
- The socket path must fit the OS limit; a too-long temp path throws at creation.

`spawnBackend(sandbox, { entry, nodeArgs?, echo?, pomade?, env? })` (`harness/backend-process.ts`) runs
the backend as Pomade does — Node in the build folder, SIGTERM then SIGKILL after the grace the manifest names — and
exposes `output()`, `running()` and `stop()` (`{ code, signal, killed }`). Environment layers: sandbox,
then `pomade.env()`, then `env` (`undefined` unsets). It refuses to start a backend whose `HOME`, workspace or state folder lies
outside the sandbox: the backend can delete agents' files ([archive](../stores/archive.md)).

**An agent the app starts itself:** `useClaudeInShell(sandbox)` (`harness/stand-in-claude.ts`) makes the full-screen stand-in the `claude` of the sandbox's shell, `orderAgent` and `agentRuns` tell it what to do, and `placeShim` puts the built
command where it finds it. `cleanup()` ends the sandbox's keeper and what runs in it.

`runCommand(entry, args, env)` (`harness/command-process.ts`) runs the built `pomade-agents` command
(`BUILT_COMMAND` in `harness/app.ts`, `dist/cli/pomade-agents.mjs`) on Node as Pomade's shim does and
resolves `{ code, stdout, stderr }` (killed after 20 s). `shimHome(sandbox)` writes
`<sandbox>/pomade-home` with `host.json` (the sandbox's socket) and the workspace pointer, and
`shimEnv(sandbox, appId, home, terminal)` is the shim's environment — `POMADE_HOME`, `POMADE_APP_ID`,
`POMADE_APP_KEY_FILE`, `POMADE_CLIENT=command`, `POMADE_APP_STATE`, and, for a terminal
(`{ tabId, projectId }`), `POMADE_WORKSPACE`, `POMADE_TAB_ID`, `POMADE_PROJECT_ID`; with `null` it is
outside Pomade's terminals. Like the real shim it gives no `POMADE_SOCKET`: the command finds the socket
through `host.json`.

## Playwright e2e

`playwright.config.ts`: `e2e/` minus `e2e/pomade/`, fully parallel, no retries, `forbidOnly`. One web
server: the built app (`npm run build && vite preview`), on 4337 (`e2e/ports.ts`); each fake Pomade's
window takes a free port. `AGENTS_E2E_PORT_BASE` moves the app's port (the other family repos have their
own), so two worktrees can run suites at once.

Each test starts its **own** sandbox, fake Pomade and, when it asks for `backend`, built backend
(`e2e/fixtures.ts`), so tests share nothing. Fixtures: `manifest`, `sandbox`, `pomade`, `backend`
(waits until it is connected), `openShell(page)` (returns `{ panel, tabFrame(projectId) }`; `openWindow(page, pomade)` does it for a
fake Pomade the spec started itself). `tabFrameOf`, `tabFrameElement` and `tabButton` find a project's app
tab. Options,
set with `test.use`:

| Option | Default | Effect |
|---|---|---|
| `seed` | `null` | `{ into(sandbox) }` writes into the sandbox before the backend starts (transcripts, records) |
| `workspaceLink` | `false` | the workspace is named through a symlink |
| `pomadeSeed` | `{}` | what the fake Pomade has at start: `agentTabs`, `sessions`, `files`, and — in place of the fixture projects `alpha` and `beta` — `projects` (each with the agents it offers), `groups`, `apps`, `activeProject`, and the `roster` that `agentTabs.launch` accepts |

A spec that does not use `backend` runs with none, which is how "backend not answering" is tested.
`e2e/transcripts.ts` writes Claude Code transcript lines into a sandbox (`prompt`, `answer`,
`claudeSession`, `projectFolder`, `seedIntoProject`). `e2e/old-sessions-fixtures.ts` seeds sessions old enough for the archive and a folder of an old Mac. `e2e/roster-fixtures.ts` is a roster to look
at: `seedRoster(sandbox)` writes agent folders and profiles (a very long id and role among them)
and each agent's work sessions (`SESSION_PLAN`, `agentSession`) before the backend starts, and
`ROSTER_PROJECTS` is the projects, with long names and the agents each offers, that the fake
Pomade starts with; `planned(agent, windows)` is the counts a spec expects from the plan. Specs assert on `data-testid`s, roles and the
fake host's records; waits that depend on the backend pass `backend.output()` as their message. Screenshots for
review (`look.spec.ts` and others) go to `e2e/artifacts/` (gitignored); computed-style assertions
(the panel's and the tab's backgrounds) pin what screenshots cannot.

`command.spec.ts` runs the built command through `runCommand` against the fake Pomade, with agent tabs
seeded in `pomadeSeed` and, for most cases, the real backend: `show --json` in an agent tab equals
`sessions.get`'s `Session`; `--session` outside any terminal; text output; and every exit status
(tab with no session, plain terminal, unknown id, no tab, usage, backend absent, Pomade closed, no
app identity, a key Pomade did not issue). Interfaces: [interfaces](../interfaces/command.md#the-pomade-agents-command).

Core's specs: `no-host` (outside Pomade; a Pomade with a newer Host API), `panel` (the strip icon's panel,
no tabs opened, no badge), `tabs` (open, focus, one tab per project, the switch navigating by itself),
`backend` (broker round trip, absent backend and recovery, `app.info` locations, clean SIGTERM and what is
written, `POMADE_APP_STATE` handling, reconnect after Pomade goes away), `look` (light surfaces, screenshots).
Feature specs live with their module's tickets. The specs of [limits](limits.md) also write screenshots to
the folder named by `LIMITS_SHOTS` (`limits`, `codex-limits`) or `CHOICE_SHOTS` (`model-choice`).

## `npm run dev:fake`

`scripts/dev-fake.ts` is the app without Pomade for development: a sandbox, a fake Pomade, the backend
from source under `node --watch` with its output echoed, a Vite dev server for the app
(5327) and the fake Pomade's window (5328). It prints the window's URL, the standalone app URL (the no-host state) and the
sandbox path. Nothing touches the real home or `Apps/`; the sandbox is removed on Ctrl-C.
`npm run dev` is the other kind: it builds, dev-links `dist/` into a **real** Pomade
(`pomade apps link dist`) and rebuilds on change (`scripts/pomade.ts` finds the command: `POMADE_BIN`,
`PATH`, then `../Pomade/bin/pomade`).

## The Pomade smoke

`npm run e2e:pomade` builds, then runs `e2e/pomade/*.spec.ts` (`playwright.pomade.config.ts`: one worker,
60 s timeout) against a real, built Pomade driven through Electron. `POMADE_REPO` names the checkout
(default `../Pomade`); it is only read — its `out/main/index.js`, Electron binary and `bin/pomade` —
and a missing piece fails with "point POMADE_REPO at a built Pomade checkout". `launchPomade`
(`e2e/pomade/pomade.ts`) isolates it completely: `pomadeEnv` (`harness/real-pomade.ts`) is its **whole** environment, with every place in the
sandbox — the home folder macOS answers too (`CFFIXED_USER_HOME`) — and nothing of the caller's, whose
`CLAUDE_CONFIG_DIR`, `CODEX_HOME` or `ZDOTDIR` would lead its agents to real stores. `outsideSandbox` checks those places
before the launch and refuses one outside. `NODE_ENV=test` keeps Pomade's own home folder and shell-profile line off and its window off the screen
(transparent, at the display's edge, never active, no Dock icon), and `POMADE_DEV_APPS` dev-links the build folder. Its
third argument, `pomadeHome`, sets `POMADE_HOME` and so turns Pomade's commands on (they are off without
it): Pomade writes its shims into `<pomadeHome>/bin` and puts that folder first on its terminals' `PATH`.

The specs cover what a fake cannot:

- `smoke` — dev-linked: the strip icon and the panel's Live now, the backend through Pomade's broker
  and its run record; Pomade's own client (`platformClient`, the platform key) getting well-formed
  `sessions.forRepo` / `sessions.liveIn` answers; the one tab opened, focused and navigated; Pomade's "+"
  menu filled from the app's roster, and from Pomade's own scan while the backend is stopped
  (`SIGSTOP`); quitting Pomade stops the backend and leaves the stores unwritten. Installed
  (`pomade apps install dist`): the backend runs from a copy with no `node_modules`; installing a changed
  build updates the open panel and restarts the backend with no Pomade restart.
- `tab-titles` — a rename in the app becomes the tab's title on Pomade's tab strip, and the user's
  tab rename renames the session.
- `open-resume` — a Finished session resumes in a new agent tab bound to it and keeps its status; a second
  open focuses it; the session has no tab once the agent quits.

- `command` — an agent in a real agent tab runs `pomade-agents show --json` off its terminal's `PATH`
  (the shim, `POMADE_TAB_ID`, the socket and the broker are Pomade's) and gets the session that tab is
  bound to; run with a `pomadeHome`.
- `analysis` — the [analysis](../analysis/runs.md) on Pomade's own runtime, shim and tabs: the skills placed, a session marked Done copied and due, a Word document dropped into
  the folder read. Run now starts an agent with no tab, which gets the message whole; the session is a Job and a second start is refused. Open shows it in a tab, a second click brings that to the front, and closing it stops nothing. That agent leads a
  run from its terminal, over extract, review, merge and language, into the graph and the database, ends by itself, is resumed and never analysed; one stopped in the middle ends its run; a run
  over how the work goes ends in a suggestion.
- `analysis-runner` — the analysis' two jobs with the real Runner app, whose built `dist/` `RUNNER_DIST` names (skipped without it). Runner takes both files, plans the times this app
  tells, and shows them on and off; what is switched with `pomade-runner` or saved in Runner's form is what `analysis.schedule` answers. At its time Runner starts the
  run in a terminal of its own, the agent leads it, and Runner ends it as done. It waits for a minute to come round. `harness/runner.ts` starts Runner's scheduler as its login item would,
  on the sandbox alone, and stops it with its keeper.
- `start-on-model` — another app (a dev-linked stand-in with a command of its own) launches agents with
  `agentTabs.launch` on a named model and effort: the agent gets exactly the arguments `roster.launchSpec`
  answers for them, Claude Code's and Codex's forms, and the Agents app shows the session on that model; a
  launch without them passes nothing.

The [status model](../sessions/status.md), each through the app's API, Live now, the badge on the strip icon and the Sessions tab:

- `live-states` — Working, Waiting, Needs you and Idle as real tabs are looked at or left, and amber or red on the badge.
- `status-moves` — closing a tab, `/exit`, `/clear` (with a long pause after it too), the keys 1 to 5, a resume and the turn after it, and Pomade quitting and
  starting again.
- `crash` — an agent that exits with an error is red until it is resumed, dismissed or its dead tab is closed, over a restart too.
- `originals-gone` — a session resumes from the app's copy, and the archive, turned on in Settings, removes only what it may.

These four and the two of the analysis drive a **`Desk`** (`e2e/pomade/desk.ts`): one sandbox, Pomade started and quit on it as often as the spec needs, and a
person's acts — start an agent, type, look at a tab, close it, set a status. Its agents are `harness/claude-screen.mjs`, a stand-in for
Claude Code's **full-screen interface**. Pomade learns of a turn from what the agent prints and from its transcript, so the stand-in
prints and writes what Claude Code does. What an agent does by itself is an order (`desk.order(id, "question")`), since
typing into a tab is also looking at it. Its header lists the orders. With `claude` the stand-in is Claude Code itself too, with `commands` Pomade's commands are on, and `apps` are
other apps' build folders; `desk.runs(id, command)` has the agent run a shell command in its terminal, as Claude Code's Bash tool does. A long paste is recorded in
`<pasted_content>` tags, as Claude Code records it.

Agent tabs of the other specs run `STAND_IN_AGENT`, a zsh script mapped onto the fixture folder agent
(`.pomade/agents.json`; one script per agent, since Pomade tells the agent in a tab by its command): ready at
once, says what it was started with (`AGENT_ARGS[…]`), echoes every prompt, writes a Claude-shaped transcript
on its first prompt (with an answer on its `--model` and `--effort`, when given), takes `--resume <id>`, and on the prompt `/show` runs `pomade-agents show --json` into `<store>/show.json`
and says `AGENT_SHOWED <exit status>`. The specs kill any backend pid still alive in `afterAll`.

## A try-out for a person

`npm run try:pomade` builds, then opens the same real Pomade (`POMADE_REPO`) for a person to click around in: a normal window in front, on a
sandbox full of made-up sessions (`scripts/try-out-sessions.ts`) that show every status, kind and live state, and what the archive takes. It
prints where everything is, what each made-up thing is for and what to type to the stand-in agent, which at its own pace
(`STAND_IN_PACE_MS`) needs no orders.

- **It cannot start on real places.** `scripts/try-pomade.ts` launches with `pomadeEnv` and refuses when `outsideSandbox` finds a place outside; once
  the app answers, it checks where the app works too. A plain terminal tab is still a real shell of the user's.
- **It runs beside other Pomades.** Its workspace lock, sockets and keys are in the sandbox, and Pomade's command folder and
  background jobs are off. The one thing shared is macOS's own preferences file of every unpackaged Electron
  (`com.github.Electron`), which holds no data of Pomade.
- **It ends whole.** When Pomade quits or the command is stopped, it ends the processes it saw start below its Pomade and removes its sandbox.
- For a program: `POMADE_MAIN_BACKGROUND=1` leaves the window behind the others, and arguments go to Electron
  (`node scripts/try-pomade.ts --remote-debugging-port=<port>`). A window without the focus looks at no tab, so there a turn ends Waiting.

Tickets: T-002, T-020, T-027, T-029, T-031, T-032, T-048, T-051, T-052, T-053, T-054, T-060, T-061, T-062, T-063, T-075, T-091.
