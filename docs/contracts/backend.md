---
doc: docs/contracts/backend.md
audience: engineers
holds: the backend's environment, every file it keeps with its format and guarantees, its watchers, connection and timings, transcript copies, the archive
kind: reference
---

# Backend

- **Environment** — what Pomade gives a backend (HOST-API §2 "Backends"), and what the backend
  needs of it:
  - `POMADE_APP_STATE` — the machine-local state folder, absolute. Required: without it the
    backend refuses to start (`POMADE_APP_STATE is not set: the backend is started by Pomade`,
    exit status 1); a relative path is refused the same way.
  - `POMADE_WORKSPACE` — the open workspace's root, absolute; unset or empty: no workspace open.
  - `POMADE_SOCKET`, `POMADE_APP_ID`, `POMADE_APP_KEY_FILE`, `POMADE_CLIENT` — the connection to Pomade,
    taken by the kit's `stayConnected` (`pomade-kit/node`).
  - `HOME` — where the built-in agents' stores are.
  - `ZDOTDIR`, else `HOME` — where the rc file a new agent's alias goes into is; with `SHELL` (a
    zsh, else `/bin/zsh`) and `PATH`, the environment every zsh the backend asks runs with.
- **App data** (`src/backend/records/`) — `<workspace>/Apps/pomade-agents/`; session records,
  agent profiles, reports of sessions and providers' agents (["Agent providers"](agent-providers.md#agent-providers)) are sets of files kept by one machinery (`FileSet`), with one set of
  guarantees:
  - `sessions/<session-id>.yaml` — one record per session (ARCHITECTURE §4), beside the agents' folders of transcript copies, which are passed over; written when the app first
    sees the session and on every change. YAML 1.2 core schema (times stay strings); a key with no
    value, and `false` for `projectOverride` / `outsidePomade`, read as absent. A rewrite changes
    only the keys whose values change — comments, extra keys, order and quoting stay. New records
    are linked into place (never over a file that is there), changes are written to a temporary
    file and renamed, one at a time per file, each applied to the file as it is on disk then. A
    write the system refuses fails naming the file it was for, never the temporary one, and the
    system's reason (`<path> could not be written (EACCES: permission denied)`). A
    file that is not valid YAML, not a mapping, or not a record of its session is never written
    over; its session answers `record: null` with `recordProblem`. A record deleted by hand is
    written again with its session's first-sight values.
  - `agents/<id>/agent.yaml` — one profile per agent (["Roster"](roster.md#roster)), written at first sight and on
    every change, under the same rules as a record: keys changed one by one, linked into place, never
    over an unusable file. A profile deleted by hand is written again with its first-sight values
    while its agent exists. A profile is removed (`FileSet.remove`, which answers the text it held)
    only by `roster.relink` (the folder's first-sight one) and `roster.removeOrphan`: the file, then
    its `agents/<id>/` folder when nothing else is in it. `FileSet.restore` puts a removed text back
    (`roster.undoRelink`), never one that is not a usable file of the id.
  - `reports/<session-id>.yaml` — what an agent provider reported of one session: `app`, `closedBefore` (["The
    task"](agent-providers.md#agent-providers)) and the kit's `ProviderSession`; `providers/<app-id>.yaml` — `id` (the app's) and `agent`, the kit's `ProviderAgent`
    (["Agent providers"](agent-providers.md#agent-providers)). Under the same rules as a record, and held to the kit's checks when read, so a
    hand edit is taken when it is a valid report; the next report of the session replaces it. They are
    beside the records, not in them: a report may come before its session has a record.
  - `settings.yaml` — `levels`: the model of each level, an absent one its starting model, and `accounts`: by
    account id, `name` and `automatic` (["Model choice"](models-and-limits.md#model-choice)), an entry kept when the account signs out.
    An account's first `automatic` is written when the round of reads that found it ends: `true` when no account
    has one yet and it is the first in the roster's order, else `false`. A `name` that is an e-mail
    or too long reads as none; a model or a switch that is neither makes both keys unusable.
    `skillFolders`: the skill folders (["Skills"](skills-and-settings.md#skills)). `watch` (`all`, `workspace`; absent: `all`), `transcriptFolders` (`[{ path, provider }]`, the
    path as `shown`) and `archive` (`true` alone turns it on): ["Session settings"](skills-and-settings.md#session-settings); a value none of them
    takes makes the three unusable, and then the archive is off and the other two stay as last read. `graphFolder` (a path as `shown`; absent:
    `Knowledge/02-Graphs/Test`): ["The knowledge graph's folder"](knowledge-graph.md#the-knowledge-graphs-folder); while it names no folder, or the file cannot be read, there is no graph. `analysisSessions` (how many sources a run takes, 1–100 or `all`; absent: 10), `workAim` (`speed`, `effort`, `tokens`; absent:
    `speed`), `analysisAgents` (how many sub-agents a run has at a time, 1–10; absent: 4) and `analysisModels` (a map from `lead`, `extract`, `review`, `merge`, `language`, `suggest` to `sonnet`, `opus` or `haiku`; an absent one: `sonnet` for the lead, `opus` for the others): ["Starting an analysis"](analysis.md#starting-an-analysis); a value that cannot be used counts as absent. `mapLook` (`auto`, `night`, `ink`; absent: `auto`), `mapHidden` (ids), `mapHiddenKinds`, `mapUser` and `mapOrphans` (`true`; absent: not shown): ["The map of the graph"](knowledge-graph.md#the-map-of-the-graph); a value that cannot be used counts as absent and is told. All are written through the same document model,
    so the file's other keys, comments and order stay; a settings write is one at a time with the first run's, starts from the file on disk, and is never made over
    an unusable file. `adoptedAt`: when the first run adopted the sessions that existed. The first
    run waits for the first walk of the stores, writes a Finished record for every session found (no
    notice, no prompt), then sets `adoptedAt`, keeping anything else in the file. Afterwards a
    session without a record gets one: Finished when it started before `adoptedAt`, else Active and
    `outsidePomade` until a tab is seen bound to it or it is an agent provider's. `finishedSince`: when the sessions there were sorted into the status Finished
    (`SessionData.tabsKnown`): once, after the first walk and once every open tab is known. A session of the first run in an
    open tab becomes Active; an Active one whose record keeps no `moved`, in no open tab, not live and not first seen
    in this backend run becomes Finished, unless a tab of its agent with no session bound may hold it. The time is
    written last, so a sorting cut short goes on with the ones left. An unusable `settings.yaml` stops new records
    (`recordsOff` says why) and is never written over.
  - The backend writes these files itself, not through the Host API's file methods (PLATFORM
    rule 3 allows either): records must be written whether or not the socket is up — the first
    run adopts the moment indexing ends — and one writer keeps one set of guarantees. One
    recursive `fs.watch` on the folder re-reads what changes on disk (a record, a profile, the
    settings; an agent's folder appearing or going away re-reads every profile); a file that changed is read
    once more 500 ms later (FSEvents may swallow a second change to a path that just changed).
  - No workspace open: no records and no profiles; `recordsOff` and `profilesOff` say so, the change
    methods are `not-ready`, and the roster answers the built-ins from their first-sight values.
- **Pomade** (`src/backend/interfaces/platform.ts`) — on each connection the backend lists the
  projects (again on `project.created`, `project.renamed`, `project.removed`, `pomade.ready`) and the agent tabs (again
  on `pomade.ready`), and takes every `agentTab.changed`: the first project each session is seen
  bound in is its `launchedFrom`; every tab's binding feeds `Session.tab` (["Bound tabs"](sessions.md#sessions)), its state and folder the live state; its session and
  title feed the tab titles (["Tab titles"](sessions.md#sessions)), retitled through `agentTabs.setTitle`. Every
  `agentTab.exited` feeds the crashes (["Crashes"](sessions.md#crashes)) and event B. Runner's `run.started` / `run.waiting` / `run.finished` come in on the same
  connection (["Subscribed events"](events.md#subscribed-events)). A rename refreshes `projectRoot` in the records of that project.
  A removed project leaves the list at once; its sessions fall to their next attribution step
  (ARCHITECTURE §2.6): a project that no longer exists holds no session.
- **Roster** (`src/backend/roster/`) — the agents (`roster.ts`), their first-sight values
  (`first-sight.ts`: the scan, `.pomade/agents.json`, the role line), default model and effort
  (`model-config.ts`, `claude-effort.ts`), launch specs (`launch-spec.ts`), the connection (`connections.ts`), the
  edit of a profile's role and tags (`profile-edit.ts`) and the reads of an agent's permissions and
  memory (`agent-files.ts`).
  The backend reads the roster once before it connects, so Pomade's first `roster.list` is whole,
  then again on every profile change and every 2 s; each change publishes `roster.changed`.
- **Knowledge graph** (`src/backend/analysis/graph/`) — `openKnowledgeGraph` (`graph.ts`) is the app's one way to the graph: `state`, `similar`, `write`, `node`, `entities`,
  `sessionsBehind`. A hand-in that is wrong is answered `{ ok: false, problems }`; without a graph that can be used the calls fail (`GraphUnusableError`), and with another writer that does
  not end too (`GraphBusyError`). Its index is `<stateDir>/graph-index.sqlite`. `createGraphMaps` (`map/map.ts`) lays it out as a map, whose places are kept in `<stateDir>/graph-map.sqlite`. [The knowledge graph](../KNOWLEDGE-GRAPH.md).
- **Limits** (`src/backend/limits/`) — a round at start, every 5 minutes (looked for every 15 s, so a Mac
  that slept past one reads soon after it wakes) and on `limits.refresh`; Claude's
  and Codex's agents side by side, up to three programs of each at once; everything in memory only.
  - **The program** — `claude`, `codex` as a fresh interactive zsh finds it (`findProgram`,
    `src/backend/roster/shell.ts`): on its `PATH`, else through an alias that is only a path. Looked for
    once, and again after a call that did not answer.
  - **The calls** — `claude auth status` (30 s at most) per agent, then per account `claude -p "/usage"
    --output-format stream-json --verbose --no-session-persistence --strict-mcp-config --settings
    '{"disableAllHooks":true}'` (60 s at most) through its first agent; stdin closed. A call past its
    limit is killed with whatever it started.
  - **The calls to Codex** — `codex app-server` (15 s at most), JSON lines over stdin and stdout: `initialize`,
    `initialized`, then `account/read` per agent, `account/rateLimits/read` or `model/list` per account, and stdin closed. `model/list` is
    asked on through its `nextCursor`, ten pages at most; a longer list is not read at all. A
    server that has not ended a second later is killed, as on a timeout and when the backend stops.
  - **Codex's models** (`codex-models.ts`) — read once an account's limits have been read or have failed, outside the
    round, then once an hour, and after a failure with the next round. Neither read touches the other's outcome.
  - **The environment** — `HOME`, `USER`, `LOGNAME`, `SHELL`, the locale, `TMPDIR`, `TZ`, the proxy and
    certificate variables from the backend's own, `PATH` from the shell, `DISABLE_AUTOUPDATER=1`, and
    `CLAUDE_CONFIG_DIR` for a folder agent; for Codex `CODEX_HOME`, and no `DISABLE_AUTOUPDATER`; nothing else. The folder is `<stateDir>/neutral/`, empty.
  - **The answers** — `loggedIn: false` is signed out, whatever the exit status. A report without an
    account-wide limit, or with one that cannot be read, fails whole rather than showing part. Codex: no `account` is signed out, or no subscription
    when no OpenAI login is needed; an API key or Amazon Bedrock is no subscription. The windows are those of the limit
    `codex`; another limit's stand beside them with the scope of a model.
  - **The transcripts** — the session store keeps the last `rate_limits` of each Codex transcript it
    indexes (`codexLimits`); the newest stands in when a Codex read fails.
  - **The log** — one line per lasting problem, by agent id; never what the program printed.
- **Locations** (`src/backend/core/locations.ts`) — app data in `<workspace>/Apps/pomade-agents/`,
  machine-local state in `POMADE_APP_STATE` (`<userData>/app-state/pomade-agents/`), the built-in agents' stores under
  `HOME`.
- **Session stores** (`src/backend/stores/`) — `~/.claude/projects/<encoded-cwd>/*.jsonl`,
  `<workspace>/Agents/<name>/projects/<encoded-cwd>/*.jsonl` for every folder agent (a folder with
  a `CLAUDE.md`, not `_shared`, no "template" in its name) and every agent provider's own folder, `~/.codex/sessions/**/rollout-*.jsonl`, and the folders the user
  added (["Session settings"](skills-and-settings.md#session-settings)), each laid out as its provider's; beside a
  Claude Code session, its sub-agents' `<sessionId>/subagents/**/agent-*.jsonl`, read after every session, two at a time.
  One recursive `fs.watch` per store root (FSEvents on macOS: no descriptor per file), walked when
  its watch starts and once more 1 s later (the stream misses what changes before it runs); a root
  that does not exist yet, and roster changes, are checked every 2 s. Each transcript is read from the
  offset its last parse reached, opened and closed per read, and read once more 500 ms after it
  changed.
- **Transcript copies** (`src/backend/copies/`) — `<workspace>/Apps/pomade-agents/sessions/<agent>/`, beside the session records: the app's own copy of every
  session's transcript, kept when the original is gone. The originals are only read here, except that putting back creates files
  that are not there.
  - `<agent>` — the roster id of the session's agent, as in its record; `_other` when the agent is not known, or its id cannot name a folder: it is not letters, digits,
    `.`, `_` or `-`, beginning with a letter or digit, 128 at most, or it ends in `.yaml`. Names that differ in case only are one folder. A symlink is not followed. A session
    has one copy, found by its id whichever folder it is in.
  - `<session id>.tar.gz` — the whole session, nothing left out or redacted; `tar -xzf` unpacks it. First
    `copy.json`: `{ format: 1, id, provider, folder, transcript, copiedAt, files: [{ path, size, mtimeMs }] }`, where
    `folder` is the sessions folder the files belong in (`~/.claude/projects`, `~/.codex/sessions`, absolute) and every path is
    relative to it. Then the files, the session's transcript first: for Claude Code all of `<encoded-cwd>/<session id>/` too
    (sub-agents, tool results), for Codex its sub-agents' rollouts.
  - `<session id>.json` — the same facts, each file with its `sha256`, and `archive: { size, mtimeMs }` of the
    compressed file, so what is copied is known without unpacking. When it is missing or its `archive` is not
    the file's, it is made again from the archive.
  - `.gitignore` with `*`, in each agent's folder. The folder is `0700`, its files `0600`: transcripts hold live secrets. `sessions/` itself has the
    modes of any folder.
  - **When the agent changes** (`CopyStore.place`, `write`) — the copy moves in the next round or `copyNow`, though nothing is left to copy or no copy is due: a hard link in the new
    folder, then the old name goes, by way of `.pomade-agents-away.<pid>.<random>.<session id>`, which the next process puts back when this one was killed. Two copies of one session become one: the
    one that counts (an agent's own folder before an added one, then the longer transcript, then the later) takes in the files only the other has and the
    transcripts that go on where its own end; the other is removed when all of it is held, else kept as `<session id>.tar.gz.other-<time>-<random>`.
  - **When** — a round once the stores are read, then every hour by the clock (looked at every minute): each session whose files' sizes or modified
    times differ from the copy's is copied again, whole (a file of the same size and another time is compared by its hash, once, and counts as changed
    only when that differs); one at a time, with a pause as long as the copy took (30 s at most).
    `Copying.copyNow(id)` copies one at once and answers `copied`, `unchanged`, `kept` (what is there is shorter), `not-wanted` or `no-original`.
    `wanted`, given by the caller, says which sessions get a copy: all but those of kind Test (`keepsCopy`), watched or not, as the kind is when
    a copy is due; a copy that exists stays. A session that becomes Done (`SessionData.onDone`) is copied at once; a failure
    there is logged and leaves the status, and the next round tries again.
  - **How** — each file up to the size it had when it was looked at; into a temporary file (`.pomade-agents-copy.<pid>.<random>.tmp`), brought to
    the disk, unpacked and compared by hash with what was read, then renamed into place. A write that fails, is stopped or
    killed leaves the copy before it; what a dead process left is removed by the first write of the next one. When another process wrote or moved the copy meanwhile, the write starts over, three times
    at most, then rejects.
  - **Nothing is lost from a copy** — a `.jsonl` shorter than its copy, and a file that is gone, stay in the next copy as they
    were. A session found in another folder takes its copy along, unless its transcript there is shorter. A copy that cannot be read is
    renamed to `<session id>.tar.gz.damaged-<time>-<random>` when the next one is made. Nothing deletes a copy, but one of two that hold the same.
  - **Putting back** (`CopyStore.putBack`) — writes the files to their places with the time of now, never over a file that is there,
    the session's transcript last; all of them, checked by hash, or none. The agent's folder (`~/.claude`) must exist. It is asked for only before a
    resume (`bring-back.ts`: `sessions.open`, `roster.launchSpec` with `resume`), for a session whose transcript is not on disk. The copy keeps the
    time the original was last written, and the store reads a file put back as written then, so Claude Code's own total counts as before.
  - **Of a folder the user added** — `added: true` in `copy.json` and the `.json`: the copy is never put back for a resume, and never takes the place
    of one of an agent's own folder.
  - **Reading** — `CopyStore.glance()` says what every copy holds without unpacking any; `read(id, onFile, only)` unpacks no further than the last file of
    `only`; `onWrite` tells of each copy written, by another process too (`follow`: the agents' folders are looked at every 5 s, new ones too; a copy that only moved is not told of). The session store reads a transcript whose original is gone from its copy
    (`src/backend/stores/held-copies.ts`): one archive at a time, sessions before Claude Code sub-agents, and not again while the copy holds the same.
  - **The Harvester** (`harvester.ts`) — `takeIn(copies, store, ids, signal)` takes chosen sessions from a Harvester store, which it only reads:
    `manifest.csv` and the gzip files of its `stored_raw`. A copy that is there gets only what it lacks. The agent: the session's record's; else the one whose sessions folder the
    row's `path` is in; else the row's `agent`, where `claude-default` is `claude`. Nothing in the app calls it;
    `scripts/take-in-harvester.ts` does.
  - No workspace open: no copies.
- **The archive** (`src/backend/archive/`) — removes the originals of old sessions (ARCHITECTURE §4). Looked at every 5 s, a round every
  hour, when it is turned on and when Pomade connects, once Pomade has been there for 60 s.
  - `<stateDir>/archive.json`: `{ format: 1, archived: { <id>: { at, files, bytes, whole } }, witnessed: { <id>: { status, since } } }`. A removal is
    written there before its first file goes (`whole: false`) and once it is over. Without the file, undated sessions wait 3 days more and
    the numbers start at zero.
  - One log line per session: "archive: <id> archived: <n> files, <n> bytes removed from its agent's folder"; "archive: <id> left as it is: <why>" when that is new.
  - `bringBack` asks it first (`Archive.spare`): a removal of that session under way is undone or over before its files are put back, and it is left alone for an hour.
- **Parse index** — `<stateDir>/session-index.json`: `{ parser, prices, files: { <path>: { mark:
  { ino, offset, copy? }, state } } }`, `copy` the hash of the content when it was read from the app's copy (`ino` 0), sub-agents' transcripts included; a state leaves out the fields that are as in a
  new one. Valid only for the same `PARSER_VERSION` and price-table
  fingerprint; anything else, or a corrupt file, is a cold start. Saved at most every 5 s while
  summaries change, and on stop; it stays when the backend stops.
- **Providers of this launch** (`src/backend/sessions/provider-starts.ts`) — `<stateDir>/providers.json`:
  `{ startId, apps }`, the apps that reported their agent in that launch of Pomade. Machine-local: an
  app is installed per Mac. Written once per launch and provider.
- **Crashes** (`src/backend/sessions/crashes.ts`) — `<stateDir>/crashes.json`: `{ "<sessionId>": "<ISO time>" }`, the crashes
  neither resumed nor dismissed. Machine-local, as the tabs are; written on each change. One that cannot be used starts empty.
- **Run record** — `<stateDir>/backend.json`: `{ pid, version, startedAt }`, written atomically at
  start and removed on a requested stop. A record left behind names a backend that crashed or was
  killed.
- **Stop** — on SIGTERM or SIGINT the backend publishes the status changes still inside their
  window, ends the calls to `claude` under way, closes its connection, removes its run record and exits with status 0.
