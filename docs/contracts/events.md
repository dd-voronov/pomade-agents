---
doc: docs/contracts/events.md
audience: engineers
holds: the events the app publishes for other apps, with their payloads and when each goes out, and the events it subscribes to and what each does
kind: reference
---

# Events

## Published events

Events B and C (ARCHITECTURE §6) go out on Pomade's bus (HOST-API §4 `events`); a subscriber declares
`pomade-agents:session.closed` and `pomade-agents:session.statusChanged` in its manifest's
`events.subscribe`. Names and payloads are in `src/shared/session-events.ts`, which also has
the guards `isSessionClosedEvent` and `isStatusChangedEvent`. `session.turnFinished` (A) is
declared and never published. Events are not replayed: a subscriber that is not connected when
one goes out misses it, and so does every subscriber when the backend is not connected to
Pomade then (the backend logs it).

```ts
type SessionEventBase = {
  sessionId: string;
  provider: "claude-code" | "codex";
  agent: string;                                // roster id: the session's agent ("Sessions", sessions.md)
  project: { id: string; root: string } | null; // the project it shows in — the first, on a shared
                                                // folder; root workspace-relative; null: the Workspace bucket
  cwd: string | null;                           // start folder, absolute, symlinks resolved
  transcript: string;                           // the latest transcript file, absolute
  name: string | null;                          // null: unnamed
  status: "active" | "on-hold" | "finished" | "done" | "done-skip";
  startedByRunner: boolean;                     // the record has startedByRunner
  job: string | null;                           // its job name when startedByRunner, else null
  at: string;                                   // ISO 8601: when it happened
};

type SessionClosedEvent = SessionEventBase & { reason: "exit" | "tab-closed" | "crash" | "run-finished" };
type StatusChangedEvent = SessionEventBase & { from: SessionStatus; to: SessionStatus }; // status = to
```

A session is told of only with a usable record (it has the status); one without is logged and
left out.

**B `session.closed`** — from Pomade's `agentTab.exited` (HOST-API §4 `events`), which fires once
per end of an agent process in a tab and names the session bound to the tab then, and from
Runner's run finished of an agent run ("Subscribed events" below); `at` is when the backend heard
it. `reason` is the platform's, or `run-finished`:

| `reason` | Pomade's `agentTab.exited` reason means |
|---|---|
| `exit` | the agent quit with status 0 — `/exit`, or interrupted with Ctrl+C (status 130); the two are not told apart |
| `tab-closed` | the tab was closed with the agent running — by the user or a bulk action; also an agent a bulk "exit all agents" had to kill |
| `crash` | it ended with any other status, or the tab's shell died under it; the cause is not told |
| `run-finished` | an agent the app ran itself for an analysis ended, without the mark; or a Runner agent run of the session finished — whatever its `result` (`done`, `failed`, `stopped-by-you`); `startedByRunner: true` and `job` the job's name, whether or not the record holds the mark yet |

- Pomade's `quit` (it quit or closed the workspace, and resumes the session at its next launch)
  is a pause, not an end: no event.
- An exit with no session bound (an agent never prompted, or a binding Pomade was unsure of) has
  no session to tell of: no event.
- `status` is the session's as it ended; the move that follows is event C's to tell, or, for a run's end, nobody's.
- A session the app does not know yet (its transcript is still being read) is waited for up to
  5 s (`CLOSED_WAIT_MS`), then left out.
- **One end, one B.** A run's session ends when the run finishes: an `agentTab.exited` of a tab
  bound to it (the user attached) while the run runs, or within 5 s after its run finished
  (`RUN_END_GRACE_MS`), publishes nothing. A session resumed in a tab after that ends as a tab's.
- A run finished whose session the app cannot name (none in the payload, none placed, none found
  by its folder and start) publishes nothing; the backend logs it.
- `agentTab.changed` alone does not tell these apart: `closed` is both a closed tab and an agent
  handing the shell back, and `state: "exited"` carries no cause.
- Subscribers treat a `reason` they do not know as an end too.

**C `session.statusChanged`** — every status change (the UI's, another app's `sessions.setStatus`, a
move of the app's), per session, published **5 s after the session's last
change** (`STATUS_WINDOW_MS`, `src/backend/sessions/status-window.ts`):

- **Not told:** the moves `run-ended`, `run-failed`, `run-stopped`, `ended`, `first-run` and `no-tab`, and a task's
  closing from before its first report. Nobody watched those end, and a job that runs when a session becomes
  Done would start on the end of its own run.
- A setting that leaves the status as it was is no change.
- Changes inside the window are one event: `from` is the status before the first, `to` the
  status after the last; each change restarts the window. A status back at `from` when the
  window ends publishes nothing — that is how the Sessions tab's Undo takes a change back.
- A bulk change is one window per session: three sessions set Done are three events.
- `at` is when the last change was written.
- A requested stop (SIGTERM, SIGINT) publishes every pending change at once, before the backend
  lets go of Pomade; a backend killed or crashed loses them.

## Subscribed events

Pomade's own `app.backend` ends the sessions of an agent provider whose backend stopped (["Agent
providers"](agent-providers.md#agent-providers)). A Pomade that does not know the event accepts the subscription and never sends it.

Runner's run events (`src/shared/runner-events.ts`: `RUN_STARTED_EVENT`, `RUN_WAITING_EVENT`, `RUN_FINISHED_EVENT`, the
readers `readRunStarted` / `readRunWaiting` / `readRunFinished`), declared in the manifest's `events.subscribe` and
taken by the backend (`src/backend/sessions/runner-runs.ts`). The app never calls Runner (PLATFORM
rule 4). Events are live only: one published while the backend is not connected is never heard.

```ts
// pomade-runner:run.started
type AgentRunStarted = {
  job: string;             // the job's id, non-empty
  name: string;            // the job's name, non-empty: startedByRunner.job and LiveSession.job
  run: string;             // the run's id, non-empty; job + run name one run
  kind: "agent";
  folder: string;          // workspace-relative
  project: string | null;  // stable project id, non-empty; null: a workspace job
  trigger: string;
  sessionId: string | null; // non-empty; null while Runner does not know it (Codex)
  agent: string;           // roster id, non-empty
  mode: string;            // non-empty
  cwd: string;             // absolute, symlinks resolved
  startedByRunner: true;
  startedAt: string;       // ISO 8601 with a zone (Z or ±hh:mm): when the run's session started
  terminal?: string | null; // optional: the run's session in Runner's keeper (`run:<encoded job>:<run>`),
                            // what Live now's click attaches to; absent, null or not a keeper session id: none
};
// pomade-runner:run.waiting
type AgentRunWaiting = AgentRunStarted & {   // sessionId, terminal: as Runner knows them now
  waiting: {
    prompt: string;        // non-empty: permission · trust · question · consent · unknown · not-started, or a new one
    since: string;         // ISO 8601 with a zone: when the wait began, kept when it turns into another kind
  } | null;                // null: the run is at work
};
// pomade-runner:run.finished
type AgentRunFinished = AgentRunStarted & {
  result: string;          // non-empty: done · failed · stopped-by-you
  exitCode: number | null; // an integer
};                         // sessionId: the one Runner found by then, else null
```

- **Which payloads count.** Only `kind: "agent"` with every field above well-formed (`terminal` is optional and never refuses a payload); extra fields
  are ignored. Another `kind` (script, service, git) is not the app's: ignored silently. A payload
  with no `kind`, or an agent run missing a field, is logged (one line per event, naming the
  field) and ignored.
- **Run started** — a live entry for the run (["Live state"](sessions.md#sessions)) and a Live now row, and the session's record gets
  `startedByRunner: { job: name }` through the record machinery (only that key and `updated`
  change; a later job's run of the same session takes its name). With `sessionId`, at once, or
  when the session's record is written — a session whose transcript is not read yet is marked on
  first sight. Without it, the run is **placed**: the earliest session of the run's `agent`
  started exactly in `cwd` (symlinks resolved) from 5 s before `startedAt` to 60 s after
  (`PLACE_BEFORE_MS`, `PLACE_AFTER_MS`, the `sessions.find` matching), that no other run, no
  agent tab and no provider holds — tried again whenever the sessions change, until the run is placed or finishes.
- **Run waiting** — the run's live entry is `needs-you` since `waiting.since`, whatever the `prompt`, and
  `working` again with `waiting: null`. The payload replaces what the app holds of the run, but a session it
  placed stays when `sessionId` is `null`. Runner sends it when a wait begins, changes kind or ends, and
  of every running agent run once the event gains a subscriber: a run the app never heard start is taken from it as
  from a run started. Nothing follows a run's `run.finished`.
- **Run finished** — its live entry goes; B with `reason: "run-finished"` ("Published events"
  above) for the payload's `sessionId`, else the session the app placed, else one placed now by
  the same rule; that session gets the mark too. A run finished the app never heard start (it
  started while the backend was not connected) ends its session the same way.
- **Runs held** live in the backend's memory only: all of them are let go of when the connection
  to Pomade ends (no run finished can be heard while it is down) and when the backend stops — no
  live entry stays and no B is published for them; the ones still running come back by `run.waiting`. `pomade.ready` drops nothing. A record's
  `startedByRunner` stays.
