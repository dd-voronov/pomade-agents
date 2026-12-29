---
doc: docs/contracts/sessions.md
audience: engineers
holds: the `Session` shape and the `sessions.*` methods of the app's own list — a session's agent, project, status, kind, name, tab, live state and change notice — and crashes
kind: reference
---

# Sessions and their crashes

Served by the backend; every method with its params and its answer, in one table: [published API](published-api.md).

## Sessions

A session joins four things (ARCHITECTURE §2.4, §2.6, §4), all shapes in `src/shared/sessions.ts`: what
its transcript says (the summary), the record the app keeps for it, where it shows, and what it is
doing now (its live state).

```ts
type SessionSummary = {
  id: string;                         // the provider's session id
  provider: "claude-code" | "codex";
  agent: string;                      // roster id: the agent its store belongs to ("A session's agent" below), or the id
                                      // of an agent provider's agent, for a store in the provider's own folder
  transcript: string;                 // absolute path; unique per summary
  fromCopy: boolean;                  // true: that file is gone, and the summary is read from the app's own copy of it
  addedFolder: string | null;         // the folder the user added that it is read from, absolute: it cannot be resumed; null: its agent's own
  cwd: string | null;                 // start folder: the first recorded working folder
  branch: string | null;              // recorded at the start; null when none recorded
  startedAt: string | null;           // first record time, ISO 8601
  lastActiveAt: string | null;        // last record time
  model: string | null;               // the latest turn's
  effort: string | null;
  tokens: { input; output; cacheRead; cacheWrite };   // summed; input = uncached input
  context: { used: number; window: number } | null;   // latest turn's input-side tokens ÷ window
  costUsd: number | null;             // ~$ est., Claude Code's own total in it; null when any turn's model is not in the price table
  subAgents: { tokens; costUsd } | null; // how much of tokens and costUsd is its sub-agents'; null: nothing
  firstMessage: { text; at } | null;  // the user's first and last real messages
  lastMessage: { text; at } | null;
  lastAnswer: { text; at } | null;    // the agent's last text answer
  prompts: number;                    // how many messages the user sent, the first prompt included, whoever gave it; /exit is none
  turnAt: string | null;              // when its latest turn started; null: none
  unattended: boolean;                // only a script ran it (Claude's `entrypoint` sdk-cli)
  malformedLines: number;             // lines that were not JSON, skipped
};

type SessionRecord = {                // the record file's keys (below); an absent key is absent here
  id; provider; agent; name?; status /* the kit's SessionStatus */;
  moved?: { to: SessionStatus; why?: MoveReason; at }; // the last change of status; no why: the user's; void when `to` is not the status
  note?; kind?: SessionKind;          // the kind the user set
  project?; projectRoot?; projectOverride?: true; launchedFrom?; forkedFrom?;
  startedByRunner?: { job }; closedTask?: { id; madeDone?: true }; outsidePomade?: true; transcript?; cwd?; updated?;
};

type Attribution = {
  projects: string[];                 // stable project ids, sidebar order; [] = the Workspace bucket
  by: "override" | "reported" | "launched" | "folder" | "remembered" | "workspace";
  sharedFolder: boolean;              // several projects share the start folder's root: shown in each
};

type Session = {
  id: string;
  summary: SessionSummary;            // the latest of the session's transcripts
  record: SessionRecord | null;       // null: no workspace, first run still indexing, or the file cannot be used
  recordProblem: string | null;       // why the record file cannot be used
  attribution: Attribution;
  folderInProject: string | null;     // the start folder relative to the folder of attribution.projects[0], both
                                      // with symlinks resolved: "" at its root; null: no project, or it does not hold it
  live: SessionLiveState;             // the kit's: working · needs-you · idle · closed
  liveSince: string | null;           // when the backend saw it enter `live`; null: Closed, not seen live this run
  waiting: boolean;                   // `idle`, and its last turn ended without the user seeing it ("Live state" below): the app's own
                                      // screens show it as Waiting, and `live` stays `idle` for everyone else
  crashedAt: string | null;           // when its agent crashed ("Crashes" below); null: no crash, resumed or dismissed since,
                                      // live, or a provider's session
  tab: { tabId: string; projectId: string } | null;  // the agent tab Pomade lists bound to it (a live one
                                      // first, then the first listed); null: none
  hidden: "empty" | null;             // why the Sessions tab hides it (`HiddenReason`); null: shown
  kind: SessionKind;                  // the kind the user set, else kindFound
  kindFound: SessionKind;             // the kind the app found
  kindByHand: boolean;                // the user set `kind`
  move: { to: SessionStatus; why: MoveReason; at } | null;  // why and when the app moved it to its status; null:
                                      // the user set the status, or it never changed
  work: boolean;                      // a work session: it counts (`isWorkSession`, below)
  agentGone: boolean;                 // its agent is not in the roster, or its folder is gone, so nothing can resume it;
                                      // false for a provider's own agent
  startedByApp: string | null;        // the app of the agent provider whose session it is: the one that reported it, else the
                                      // one whose own folder holds its transcript; null: none's. "Started by" goes by it
  reported: SessionReport | null;     // what the agent provider that runs it said of it ("Agent providers", agent-providers.md); null: none did
};

type SessionKind = "yours" | "crew" | "job" | "background" | "test";
type MoveReason =
  | "tab-closed" | "exit" | "clear" | "quiet" | "ended"   // → finished
  | "run-ended"                                           // → done for a job, finished for any other kind
  | "run-failed" | "run-stopped"                          // → done-skip
  | "new-turn"                                            // → active
  | "task-closed" | "task-opened"                         // → done, → active
  | "first-run" | "no-tab";                               // → finished

type SessionsAnswer = {
  epoch: string;                      // one backend run; revisions count within it
  revision: number;
  full: boolean;                      // true: every session — replace; false: changes since `since`
  sessions: Session[];
  removed: string[];                  // ids of sessions gone since `since` (empty when full)
  indexing: boolean;                  // the first walk of the stores is still running
  recordsOff: string | null;          // why records are not kept now (no workspace, settings.yaml unusable)
};

type SessionsUpdated = { sessions: Session[] };   // the changed sessions as they are now

type SessionsOpenResult = {
  opened: "tab" | "run" | "resumed";  // its tab focused · its Runner run's terminal opened · resumed in a new tab
  tabId: string | null;               // the agent tab in front now; null for a run's terminal
  session: Session;                   // as it is now; opening changes no status
};
```

- `since` omitted, from another epoch, or ahead of the backend → a full answer.
- **A session's agent** (`summary.agent`; `storeAgent`, `src/backend/stores/roots.ts`) is the
  agent whose profile holds the session's transcript store: the agent whose answering profile
  (["Roster"](roster.md#roster)) names, as its `configDir`, the config folder the store is in — `~/.claude`,
  `~/.codex`, `<workspace>/Agents/<name>`, compared absolute and normalized. When several do,
  the folder's own agent among them, else the first in roster order. The folder's own agent — the
  built-in `claude` or `codex`, or `<name>` — answers only while no profile names the folder. So
  a re-linked agent keeps its sessions under its id, and every read that names a session's agent
  says the same id: `sessions.list` and `sessions.get`, the record's `agent` (kept current like
  the transcript), `sessions.find`, `sessions.agentCounts`, Live now's rows, the published events
  and `pomade-agents show`. The roster's change moves them at once (`roster.relink`,
  `roster.undoRelink`, a profile edited on disk): each session whose agent changed is a session
  change — a new revision, `sessions.changed`, its record rewritten — with no restart.
- A session is listed while a transcript of it exists: the original, where its agent keeps it, or the app's own copy
  (["Transcript copies"](backend.md#backend)). It is one session, never two: the original wins while it is there, and the copy
  (`summary.fromCopy`) gives the same summary, sub-agents' spending included, once it is gone. `summary.transcript` stays the
  original's place, where there is no file then. Every read answers the same for both. The record stays on disk when both are gone, and joins
  again if one comes back.
- Message texts are trimmed and capped at 4000 characters (a longer one ends in "…").
- Context: Claude — the latest turn's `input + cache read + cache write` ÷ the price table's
  window for its model (none for a model missing from the table); Codex — the latest request's
  input ÷ the `model_context_window` the rollout records.
- **Sub-agents** (`src/backend/stores/families.ts`) are not sessions: Claude's `subagents/` transcripts and
  Codex rollouts whose `session_meta.source` is a `subagent`. What they spent is in the `tokens` and
  `costUsd` of the session that started them, and `subAgents` says how much; a Codex one's session is at the top
  of the chain of `parent_thread_id`s. Every other field is the session's own: a sub-agent's work moves no `lastActiveAt`,
  model, context, message or live state. Usage repeated between their transcripts counts once. One
  whose session has no transcript, and a Codex one that names no parent, is in no answer. `indexing: false` says every
  session is listed; on a cold start sub-agents' spending may still be joining them, each time a change of the session.
- **Claude Code's own total** (`src/backend/stores/recorded.ts`): a closed Claude Code session's `costUsd` is the
  total Claude Code recorded in its transcript, and turns after that record add to it. What the total has above the
  turns is in `costUsd` alone: `tokens` and `subAgents` hold what the transcripts hold, so tokens times prices may be less than
  `costUsd`. When a total is not used, and forks: ARCHITECTURE §2.3. A fork's `tokens` and `costUsd` leave out the turns it copied
  from its parent (`forkedFrom` on the transcript's records).
- **Hidden** (`src/backend/sessions/hidden.ts`) — why the Sessions tab leaves a session out,
  from its summary: `"empty"` when it holds no message of the user's and no answer
  (`firstMessage`, `lastMessage` and `lastAnswer` all `null`) — a file that holds only a `/clear`.
  The first message or answer makes it `null`, a change like any other. The field only marks the
  session: every read lists a hidden session as any other — `sessions.list`, `sessions.get`,
  `sessions.find`, `sessions.forRepo`, `sessions.liveIn`, Live now — and only the Sessions tab
  leaves it out (ARCHITECTURE §2.7).
- **Work session** (`isWorkSession` in `src/shared/work-sessions.ts`; ARCHITECTURE §2.9) — whether the
  session counts: every session is one unless its record's status is `done-skip`; a session
  without a record counts. The backend sets `work` from it whenever it builds a session, so a
  status change changes `work` like any other field. Every count and sum the app shows is over
  sessions with `work: true` — the Sessions tab's header count and ~$ sum (of its listed, unhidden
  sessions) and each status group's ~$ sum ("not in totals" for a group that holds none), and
  `sessions.agentCounts` (["Agent counts"](session-reads.md#agent-counts)). A hidden session is a work session all the same;
  only the Sessions tab leaves it out of its own counts. A group's and a status tab's row count is
  of its rows, every status alike.
- **Kind** (`findKind` in `src/backend/sessions/kinds.ts`; ARCHITECTURE §2.4) — found anew whenever the backend
  builds a session, from its start folder, its provider, its Runner mark, `summary.prompts` and
  `summary.unattended`. `keepsCopy(kind)` (`src/shared/session-kinds.ts`) says whether the app keeps a copy of its
  transcript.
- **Moves** (ARCHITECTURE §2.4) — what follows from an event is one table, `src/backend/sessions/status-rules.ts`;
  which event ends a session, `src/backend/sessions/status-moves.ts`:

  | Heard | Taken as |
  |---|---|
  | `agentTab.exited` with `tab-closed` or `exit` | the session's end |
  | `agentTab.exited` with `crash` or `quit` | nothing |
  | `agentTab.changed` `closed` of a tab listed as `exited` | the user closed a tab with no agent in it: `tab-closed` |
  | `agentTab.changed` `closed` of any other tab | nothing: `agentTab.exited` tells which end it is. None told within 5 s (`EXIT_WAIT_MS`): the tab was closed before its agent ran, `tab-closed` |
  | `agentTab.changed` with `session.cause` `clear` | the end of `previousSessionId` |
  | Runner's `run.finished` | the run's end, by `result`; an unknown one moves nothing (logged) |

  The transcript is read once more before a session's end counts, so that a turn and a message written just before are in.
  `turnAt` after `moved.at` is a new turn; for a record without `moved`, `turnAt` after the one the backend first saw
  with that status. The app looks for quiet and silent sessions once a minute, and only while every open tab is
  known: the tabs listed after `pomade.ready`.
- **Done** — `SessionData.onDone(listener)` tells each session that became Done, whatever moved it there, watched or not.

**Attribution** (`src/backend/sessions/attribution.ts`), in order: Move to project (`override`;
no project = the Workspace) → the place its agent provider reported (`reported`: a project, or, for
a group or `"__workspace__"`, the Workspace, whatever the folder) → the project of the first Pomade
tab seen bound to the session (`launched`) → the deepest project folder holding the start folder, every project on it when
several share it (`folder`, `sharedFolder`) → the project the record names, when no project folder
holds the start folder any more — the project was renamed or moved (`remembered`) → the Workspace.
A project that no longer exists never holds a session; a Move to it is dropped, and a report for it is passed over. The start folder
and the project folders are compared absolute with symlinks resolved (the workspace's and the
project root's alike); each start folder is resolved once per backend run — until it is, the
session is placed by the folder as recorded and its record is not written — and one that does not
exist stands as it is. The record keeps the start folder as recorded (`cwd`). A tab in the Workspace scope records
`launchedFrom: "__workspace__"`: the session belongs to the Workspace, in no project.

**Changes.** `sessions.setStatus` sets one status on every id (all are checked first: an unknown id
is `not-found`); `note` — a string sets it (trimmed, one line, at most 500 characters), `null` or
empty removes it, omitted keeps it. `sessions.setKind` sets the kind of every id (checked the same way), or removes
the user's with `null`; no status moves. `sessions.rename` — a name (trimmed, one line, at most 200
characters, the tab title's limit), `null` or empty for unnamed; the record changes, then every
agent tab bound to the session is retitled ("Tab titles" below). `sessions.moveToProject` — a project id, `"__workspace__"` for the Workspace
bucket, or `null` for the automatic project again; an unknown project is `not-found`. Errors:
`invalid-params` for malformed params, `not-ready` without a workspace or before the session has a
record, `io-error` when its record file cannot be used. Every status change, by this call, a move of the app's
or a provider's task (["Agent providers"](agent-providers.md#agent-providers)), goes one way (`changeWithStatus` in
`session-data.ts`); which of them give event C is under ["Published events"](events.md#published-events).

**Open / Resume — `sessions.open`** (`src/backend/sessions/open.ts`; ARCHITECTURE §2.1), through the
connection the API is served on:

- `Session.crashedAt` set → its tab, where nothing runs any more, is passed over: the resume below.
- `Session.tab` set → `agentTabs.focus` of that tab (`opened: "tab"`); no status change. A tab
  that left the list meanwhile (`not-found`) is passed over.
- No tab, and an agent run of the session is live, Runner's or the app's own → `tabs.openAttached` of the run's
  terminal (its job name as the title, in its project; one of the app's own in the project in front; `opened: "run"`): a resume would put a
  second agent on the transcript. A run whose terminal Runner did not name is `not-ready`.
- No tab to focus (none, or a group's own session, which is in no tab strip), no run, and its provider named a
  page for it (`reported.page`) → refused, `not-found` ("No agent tab shows it: the app that runs it, <app id>,
  has a page of its own for it."): a resume would put a second agent on the session, and a backend cannot open
  another app's page. A caller with a visible frame opens it itself:
  `host.apps.open(session.reported.app, session.reported.page)`.
- No tab, no run, no page, and its provider runs it now → refused, `not-ready` ("The app that started it
  runs it now, so it cannot be resumed."), for the same reason. The Sessions tab says it under Resume.
- No tab, no run, no page, and it ran in its provider's own folder → refused, `not-found` ("Its app runs it with
  an agent of its own, so it cannot be resumed in an agent tab.").
- Otherwise, from a folder the user added → refused, `not-ready` ("Its transcript is in <folder>, a folder you added; no agent looks
  there, so it cannot be resumed."), by `roster.launchSpec` with `resume` too.
- Otherwise, when its original is gone, its files are first put back from the app's copy (["Transcript copies"](backend.md#backend)), and
  the resume is refused, `io-error`, when that fails: "Its files could not be put back: <why, in plain words> — <the
  system's words>". A large session takes seconds: a caller gives the call a longer `timeoutMs` when `summary.fromCopy` is true (the Sessions tab, 60 s,
  with "Putting the session’s files back from the app’s copy…" in its toast). Calls for one session made meanwhile get the same answer: one tab.
- Then → `agentTabs.resume` with the session's agent, its id, the first project it shows in
  (`"__workspace__"` when none) and its start folder workspace-relative (as recorded, else with
  symlinks resolved; omitted when none is recorded). Its status stays: the agent's next turn moves it.
- Refusals change nothing: an unknown id `not-found` ("Its transcript is gone."); a session with
  no messages (`hidden: "empty"`) and no tab `not-found` ("It holds no messages, so there is
  nothing to resume." — its bound tab, a fresh `/clear`, is focused as any); an agent the
  roster does not answer for, or an orphan, `not-found`; a start folder outside the workspace
  `outside-workspace`; no workspace `not-ready`; Pomade's own refusal of the resume keeps its code,
  its message "Pomade did not find it in its agent's store — <Pomade's words>" for `not-found`,
  else "Pomade could not resume it — <Pomade's words>". Malformed params are `invalid-params`.

**Change notice — `sessions.changed`.** The backend publishes `{ epoch, revision }` at most every
150 ms after sessions changed. The app's frames subscribe to it (the manifest declares the app's
own event in `events.subscribe`) and, when behind it, ask `sessions.list` with their `since`.
Events are not replayed, so a frame asks once its subscription stands, and again every second
while the backend does not answer; a restarted backend is another epoch and answers whole.

**Tab titles** (`src/backend/sessions/tab-titles.ts`) — a session's name is its agent tab's title,
both ways (ARCHITECTURE §2.5). The backend keeps every agent tab as Pomade last listed or changed it:

- **A rename** (`SessionData.rename` — the UI, the API, the command) calls
  `agentTabs.setTitle(tabId, name)` for every tab bound to the session; `null` for an unnamed one
  (Pomade shows the agent's name in italics with the unnamed dot).
- **The user renaming a tab** (`agentTab.changed` with `titleSource: "user"`) renames its session.
- **Another app titling a tab** (`agentTab.changed` with `titleSource: "app"`, a title the backend did
  not send) names the tab's session when it has no name (`SessionData.nameUnnamed`): the title may
  come before the first session, before the session's record, or later. A session with a name keeps
  it, and the tab shows the app's title until the backend next titles it (a rename, a new connection). A
  title the user gave while the record is awaited wins over an app's.
- **A fork** (`agentTab.changed` with `session: { cause: "fork", previousSessionId }`: Claude's
  `/branch`, Codex's `/fork`) — `SessionData.recordFork` writes `forkedFrom` (`previousSessionId`) into
  the new session's record and, when it has no name, `<name> (fork)` after the session it was forked
  from, cut to the longest name a session can have; a fork of an unnamed session is unnamed. The tab
  shows the result. Claude's `/fork` copies in the background and changes no tab's session, so its copy
  gets neither.
- **A tab bound to a session** — its first session, a new one after `/clear`, the one an
  in-session `/resume` adopts, a tab a resume opens, and every listed tab the backend did not know
  (the tabs Pomade restored) — gets the session's name, or the unnamed mark. The user's title
  names the session instead when the user titled the tab before its first session (never one the
  cause says a `/clear` started), or when a listed
  tab carries a title of the user's and its session is unnamed. A title another app gave before the
  tab's first session (cause `first`) names it the same way. An app's title on a listed tab whose session
  is unnamed does not: Pomade does not say which app gave it, and it may be an old name of the
  backend's own, so the tab gets the unnamed mark.
- A tab waits for its session's record before either way applies; a tab already showing the name
  (or the mark) is left alone; the tabs are forgotten when the connection ends, and listed afresh
  on the next one.

**Bound tabs** (`src/backend/sessions/bound-tabs.ts`) — `Session.tab`: every agent tab Pomade
lists (`agentTabs.list` on each connection and on `pomade.ready`, then every `agentTab.changed`;
forgotten when the connection ends) and the session it names. A tab stays bound while it is
listed, `exited` included (a tab restored from an earlier run revives when focused). A change of
it is a session change: a new revision, and `sessions.changed`.

**Live state** (`src/backend/sessions/live-state.ts`) — detected, never set. The backend keeps one
entry per live thing, each from its live source. Three sources:

- **Agent tabs** (`agentTabs.list` on each connection and on `pomade.ready`, then every
  `agentTab.changed`; the tabs are dropped when the connection ends). A tab is live while its
  `state` is `working`, `needs-you` or `idle`; `exited`, or a tab that left the list, runs nothing.
- **Runner's agent runs** (`src/backend/sessions/runner-runs.ts`, ["Subscribed events"](events.md#subscribed-events)). A
  run is live from its run started to its run finished: `needs-you` while Runner says it waits, else
  `working`; bound to its session once that is known.
- **The sessions agent providers run themselves** (`src/backend/sessions/provider-live.ts`, ["Agent
  providers"](agent-providers.md#agent-providers), `live`), from the report that says so to the one that doesn't.

A session's `live` is the state of the entry bound to it — a tab bound to it over its provider's word,
and that over a run of it (the tab sees the agent wait or ask; a run only that it runs), else the most urgent of several:
`needs-you`, `working`, `idle` (a waiting one first) — else `closed`. `liveSince` is when the backend saw the session enter that state: one already there
at a listing is dated then, a state that stays across listings keeps its date, a session that
stops running is `closed` since that moment, and one never seen live this run is `closed` since
`null`. A live-state change is a session change like any other: a new revision, and
`sessions.changed`.

`waiting` is a tab at rest (`idle`) that Pomade says was not looked at since its last turn ended (`AgentTabInfo.seen`
is `false`). It counts only at rest, since Pomade keeps the mark while the next turn runs. `liveSince` does not
move when the user looks. An older Pomade sends no `seen`: nothing waits. A run and a session its provider runs never wait.
`sessions.liveIn` and `sessions.forRepo` answer `idle` for it.

## Crashes

`src/backend/sessions/crashes.ts` keeps the sessions whose agent crashed, for Live now's rows and `Session.crashedAt`.

- **What counts** — Pomade's `agentTab.exited` with `reason: "crash"` and a session, unless another tab, a run or
  its provider still runs that session. `exit`, `tab-closed` and `quit` never count, nor does a tab that is
  `exited` at a listing: Pomade's quit leaves none.
- **What Pomade calls a crash** — any end with a status other than 0 and 130, or the tab's shell dying under the agent. So
  an agent the user killed, or suspended with Ctrl+Z, is one too; the event does not tell the cause.
- **When it is over** — the session runs again, wherever; the user closes the dead tab it left (a tab that is `exited` when it
  leaves the list, with no other tab holding the session), which makes an Active session Finished too;
  the user sets another status on it (`sessions.setStatus`; a call that keeps the status does not count), and one listed only for its crash is then not in the answer; or
  `sessions.dismissCrash`, which changes nothing else of it: its status and record stay. A crash changes no status. An unknown id is `not-found`; a session without a crash is answered as it is, and one listed only for its crash (`settings.setWatch`) is in the answer no more.
- **What is not known** — a crash while the backend is not connected to Pomade; and the closing of a tab whose shell lived
  on after the crash: it is a plain terminal by then, so that crash waits for a resume or a dismissal.
