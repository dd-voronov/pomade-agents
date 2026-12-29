---
doc: docs/modules/interfaces/api.md
audience: engineers, product
holds: the published API — every method, who reads it, how the API layer is built, validates and dispatches, which sources it reads, the shared types, what Pomade itself reads
kind: reference
---

# The published API

The backend serves its methods through Pomade's broker. Shapes, semantics and error codes per method
are in [CONTRACTS "Published API"](../../contracts/published-api.md#published-api) and the sections it points to;
this page says where each lives in code, how the layer in front of the handlers behaves, and who calls
what.

## How the layer is built

- **Three lists, one order.** `public/manifest.json` `api`, `API_METHODS` (`src/shared/api.ts`) and
  the keys `createApi` returns (`src/backend/interfaces/api.ts`) are the same list in the same order.
  `src/shared/manifest.test.ts` fails when they differ. A method is added in all three, with its
  name constant and shapes in `src/shared/` (one file per family: `api.ts`, `sessions.ts`,
  `work-sessions.ts`, `usage-by-day.ts`, `numbers.ts`, `live-now.ts`, `roster.ts`, `start-options.ts`, `skills.ts`,
  `limits.ts`, `model-choice.ts`, `session-settings.ts`, `graph-page.ts`, `graph-map.ts`, `providers.ts`); the names and shapes of the two report calls are
  the kit's.
- **Serving.** On every Pomade connection `startBackend` calls `connected.api.serve(createApi(...))`
  (`core/backend.ts` `onConnect`), and once it serves publishes `provider.ready`. `createApi` takes `ApiSources`, narrowed with `Pick` to what the
  handlers use, so a test passes a fake of that size:

  | Source | Kind | Used by |
  |---|---|---|
  | `info` | the `AppInfo` built at start | `app.info`, `roster.checkAlias` (the workspace) |
  | `sessions` (`SessionData`) | memory | `sessions.*` |
  | `usage` (`SessionStore`) | memory: what each transcript spent, and when | `sessions.agentCounts`, `sessions.usageByDay`, `sessions.numbers` |
  | `reports` (`Reports`) | memory, mirroring `reports/` and `providers/` in the data folder | `provider.*` |
  | `live` (`LiveState`), `liveNow`, `tabs` (`BoundTabs`) | memory | `sessions.liveIn`, `liveNow.list`, `sessions.ofTab` |
  | `realPath` | 30 s cache of resolved folders | `sessions.forRepo`, `liveIn`, `find` |
  | `roster` | memory for `list`, `agent`, `answer`; the provider's files and `agent.yaml` for `updateProfile`, `permissions`, `memory`, `modelConfig`, `setModel` and the orphan methods | `roster.*` |
  | `projects` (`ProjectReads`) | Pomade, through this connection (`project.list`, `project.getAgents`) | `roster.projectsFor`, `agentsFor`, `connections`, `options` |
  | `open` | Pomade, through this connection (`agentTabs.focus`, `agentTabs.resume`, `tabs.openAttached`) | `sessions.open` |
  | `crashes` (`Crashes`) | memory, mirroring `crashes.json` in the state folder | `sessions.dismissCrash` |
  | `analysis` (`Analysis`) | the app's copies and the analysis database | `analysis.facts`, `analysis.text` |
  | `analysisRuns` (`AnalysisService`) | the analysis database, the graph and the app's copies; params in `analysis-api.ts` and `suggestions-api.ts` | the other `analysis.*` |
  | `analysisStarting` (`AnalysisStarting`) | Runner's job files, `settings.yaml` and [the leads](../analysis/leads.md); params in `analysis-starting-api.ts` | `analysis.run`, `leads`, `stop`, `again`, `schedule`, `setSchedule` |
  | `counting` (`Counting`) | memory: the facts counted so far | `sessions.numbers` |
  | `graphReads` (`GraphReads`) | the graph's files, held in memory until they change; the analysis database and the sessions for what they add; params in `graph-api.ts` | `graph.lately`, `search`, `node` |
  | `graphMaps` (`GraphMaps`) | the map held in memory, laid out when it is asked for; `graph-map.sqlite` in the state folder; `settings.yaml`; params in `graph-map-api.ts` | `graph.map…`, `settings.graphMap`, `setGraphMap` |
  | `bringBack` | the app's copies and the agents' folders | `roster.launchSpec` with `resume` |
  | `sessionSettings` (`SessionSettingsService`) | `settings.yaml`, the sessions and whether each folder is there | `settings.sessions`, `setWatch`, `addTranscriptFolder`, `removeTranscriptFolder`, `setArchive` |
  | `languageProjects` (`LanguageProjects`) | `settings.yaml` | `settings.language`, `setLanguage` |
  | `graphFolder` (`GraphFolderSetting`) | `settings.yaml` and the graph in the folder it names | `settings.graph`, `setGraphFolder` |
  | `skills` (`SkillsCatalogService`) | the disk, read on every call | `skills.catalog`, `settings.setSkillFolders`, `skills.link`, `skills.unlink` |
  | `limits` (`Limits`) | memory: the last reading, never waited for | `limits.*` |
  | `models` (`Models`) | memory and `settings.yaml` | `models.choose`, `roster.options`, `settings.modelChoice`, `setAccount`, `setLevelModel` |
  | `creation` (`AgentCreationSource`) | the disk and a fresh `zsh`; `null` without a workspace, a data folder or a record store | `roster.checkName`, `create`, `checkAlias` |

  Only `projects` and `open` are built from the connection; `creation` reaches Pomade through the
  connection that is up when a step runs (`project.getAgents`, `project.setAgents`,
  `agentTabs.launch`) and fails the step when there is none.
- **Callers.** The UI frames, the `pomade-agents` command, other apps and Pomade all arrive as
  `apps.call`; there is no second path into the backend. Pomade's broker lets an app call
  another's method only when its manifest's `calls` names it, and refuses a method not in `api`
  (HOST-API §4 "`apps` — the broker"). A handler receives the caller's id as `context.from`, and
  **no method is reserved to its caller**: "the app's own frames" in the table below is who reads it,
  not who may. `provider.reportAgent` and `provider.reportSessions` alone use the id: it names the
  provider, never a field of the params.
- **Validation.** Params are checked in `api.ts` before a source is touched; a provider's reports are
  checked in `sessions/reports.ts` with the kit's `checkReportAgentParams` and
  `checkReportSessionsParams`. `paramsOf` takes only a
  JSON object; each handler then reads its keys with `idOf`, `nameOf`, `textOf`, `timeOf`,
  `folderOf` or its own parser. A malformed value is `HostError("invalid-params")` naming the key;
  an unknown session or agent is `not-found`. Lenient by design: `sessions.list`'s `since` (a
  malformed one reads as none, a full answer). Rules the layer adds on top of the contracts:

  | Method | Checked here |
  |---|---|
  | `sessions.setStatus` | `ids` a non-empty list of non-empty strings (repeats collapse); `status` one of the five; `note` a one-line text of at most 500 characters (trimmed) or `null`, or absent |
  | `sessions.setKind` | `ids` as above; `kind` one of the five, or `null` |
  | `sessions.rename` | `name` required: a one-line text of at most 200 characters (trimmed) or `null` |
  | `sessions.moveToProject` | `project` required: a non-empty string or `null` |
  | `sessions.forRepo`, `liveIn`, `find` | `folder` / `cwd` absolute, no line break or NUL; `branch` and `agent` non-empty when given; `startedFrom` / `startedTo` ISO 8601 with a zone, in order |
  | `roster.launchSpec` | `resume` `[A-Za-z0-9][A-Za-z0-9._:-]{0,127}`; `sessionId` a UUID and not with `resume`; `model` and `effort` by the kit's rule for `agentTabs.launch` (`parseAgentTabsParams`): trimmed, one word, no leading `-`; `prompt` non-blank, at most `AGENT_PROMPT_MAX` (16 384), no NUL; then `launchSpec` refuses an unknown or disabled mode |
  | `roster.checkName` | `name` a string of at most 256 characters; the name rules run in the service |
  | `roster.create` | `name` at most 256; `role` one line, at most 200; `tags` at most 20, one line, at most 40 each, trimmed and each once; `projects` at most 200 non-empty ids; `createId` at most 128; `clone` a non-empty id of at most 256 |
  | `roster.updateProfile` | `checkProfileEdit` (`roster/profile-edit.ts`): `role` one line of at most 200 or `null`; `tags` at most 20, at most 24 characters each, none repeated; `modes` one or more of `normal`, `full-autonomy` mapped to booleans, `normal: false` refused; `hidden` a boolean; at least one key |
  | `roster.setModel` | `model` a name of at most 128 characters (`[A-Za-z0-9][A-Za-z0-9._:@/[\]-]*`) or `null`; `effort` one of `EFFORT_LEVELS` or `null`; at least one |
  | `roster.undoRelink` | `agentText` a non-empty string, `profileText` a string or `null`, each at most `PROFILE_TEXT_MAX` (65 536) |
  | `models.choose` | `level` one of the four; `agents` a non-empty list of non-empty strings; `model` a model name of at most 128 characters |
  | `settings.setAccount` | `account` an id; `name` `null` or a name of at most 24 characters, never an e-mail; `automatic` a boolean; at least one of the two |
  | `settings.setLevelModel` | `level` one of the four; `model` one of `haiku`, `sonnet`, `opus`, `fable` |
  | `sessions.agentCounts` | `weekFrom` and `projectsFrom` ISO 8601 with a zone; `timeZone`, when given, an IANA name (without it `providers` is `[]`) |
  | `sessions.usageByDay` | `ids` a non-empty list of session ids, each taken once, unknown ones left out of the answer; `timeZone` an IANA name |
  | `sessions.numbers` | `period` one of the four; `timeZone` an IANA name; `project`, when given, a non-empty string |
  | `settings.setSkillFolders` | `folders` a list of strings; the folder rules are the service's (refusals answer `{ ok: false }`) |
  | `settings.setWatch`, `settings.setArchive` | `watch` one of `all`, `workspace` · `on` a boolean |
  | `settings.setGraphFolder` | `folder` a path that is not blank, or `null` |
  | `settings.setLanguage` | `project` a non-empty string, `on` a boolean |
  | `settings.addTranscriptFolder`, `removeTranscriptFolder` | `folder`, `path` a string; the folder rules are the service's (refusals of an added one answer `{ ok: false }`) |
  | `roster.options` | `project`, when given, a non-empty string |
  | `provider.reportAgent` | the kit's `ProviderAgent`; an id the roster or another provider has is refused |
  | `provider.reportSessions` | the kit's `{ sessions }`; a malformed call is refused whole, a session not taken is listed in `refused` |

  `roster.checkAlias` resolves the folder itself: the agent must be a non-orphan folder agent the
  roster holds (`not-found` otherwise), and its `configDir` is resolved against the workspace.
  `roster.connections` takes no params and asks `projectsFor`'s question for every agent that is
  not an orphan; without a workspace it answers every agent with `[]` and asks Pomade nothing.
  `creating()` makes the three creation methods `not-ready` while `creation` is absent.
- **Answers.** Every answer is plain JSON. Shapes are type aliases, so they are JSON values to the
  broker as they are; the kit's interface types (`SessionsForRepoResult`, `RosterAgent`,
  `ReportSessionsResult`) are not, hence the `json()` cast in `api.ts` and `as unknown as JsonValue` on the roster answers. The
  change-writing session methods answer `SessionsUpdated` (the changed sessions as they are
  now), so a caller needs no second read.
- **Types the kit owns.** `sessions.forRepo` and `sessions.liveIn` take their method names, params
  and results from `pomade-kit/protocol`, and `roster.list` answers the kit's `RosterAgent`
  (`ROSTER_LIST_METHOD = ROSTER_METHOD`). Changing any of these shapes is a change to the platform
  contract, not to this app. So are the params, answers and checks of `provider.reportAgent` and
  `provider.reportSessions`.

## The methods

Params are the caller's; the answer's shape is in CONTRACTS (section named per family). "Reads"
names who calls it today.

### App

| Method | Answer | Reads |
|---|---|---|
| `app.info` | `AppInfo`: version, start time, workspace as Pomade names it and resolved, data folder, state folder ([Published API](../../contracts/published-api.md#published-api)) | the app's frames (`useBackendInfo`) |

### Sessions ([Sessions](../../contracts/sessions.md#sessions))

| Method | What it answers | Reads |
|---|---|---|
| `sessions.list` | every session, or the changes since `{ epoch, revision }` (`SessionsAnswer`) | the Sessions tab |
| `sessions.setStatus` | sets one status on a list of sessions; `SessionsUpdated` | the Sessions tab |
| `sessions.setKind` | sets the kind of a list of sessions, or lets the app find it again; moves no status; `SessionsUpdated` | the Sessions tab |
| `sessions.rename` | names or unnames a session and retitles its tabs; `SessionsUpdated` | the Sessions tab |
| `sessions.moveToProject` | sets or clears the project override; `SessionsUpdated` | the Sessions tab |
| `sessions.open` | focuses the session's tab, opens its run's terminal, or resumes it (`SessionsOpenResult`); a session with neither whose provider named a page is refused (`not-found`) | the Sessions tab (Open / Resume), the Live now panel (a crashed session) |
| `sessions.dismissCrash` | takes a crashed session out of Live now; its status stays; `SessionsUpdated` | the Live now panel (×), the Sessions tab |
| `sessions.get` | one `Session` ([Reads for Runner](../../contracts/session-reads.md#reads-for-runner)) | the command (`--session`), Runner, git |
| `sessions.lastMessage` | the agent's last answer, capped at 4000 characters | Runner (result cards) |
| `sessions.find` | sessions started exactly in a folder within a time window | Runner (runs without a pre-set id) |
| `sessions.forRepo` | sessions at or below a folder, optionally on a branch ([The sessions contract (git)](../../contracts/session-reads.md#the-sessions-contract-git)) | Pomade (git views), git |
| `sessions.liveIn` | live agent tabs and Runner agent runs at or below a folder | Pomade (merge block, In progress), `pomade-git` |
| `sessions.ofTab` | the session bound to an agent tab ([Session of a tab](../../contracts/session-reads.md#session-of-a-tab)) | the command (default target) |
| `sessions.agentCounts` | per-agent counts over work sessions in two caller-named windows, and per agent provider the part it reported ([Agent counts](../../contracts/session-reads.md#agent-counts)) | the Roster's frames |
| `sessions.usageByDay` | what named sessions spent on each calendar day ([Usage by day](../../contracts/session-reads.md#usage-by-day)) | the Sessions tab (**Days active** of a group's session), other apps |
| `sessions.numbers` | what sessions of every kind and status cost and took in a period ([Numbers](../../contracts/session-reads.md#numbers)) | the Numbers page |

### Live now ([Live now](../../contracts/session-reads.md#live-now))

| Method | What it answers | Reads |
|---|---|---|
| `liveNow.list` | one row per running agent tab, Runner agent run and crashed session, whole; a tab whose provider reported it for a group is a row of its own kind, one reported on a task or in a project is no row | the Live now panel |

### Roster ([Roster](../../contracts/roster.md#roster))

| Method | What it answers | Reads |
|---|---|---|
| `roster.list` | `{ agents: RosterAgent[] }`: agents neither hidden nor orphaned, with their enabled modes | Pomade ("+" menu, launches), Runner |
| `roster.launchSpec` | the command line for one launch (`LaunchSpec`) | Pomade, Runner, the agent page |
| `roster.projectsFor` | the projects an agent is connected to | Runner (job form) |
| `roster.agentsFor` | the agents connected to a project | Runner (job form) |
| `roster.options` | every agent that can be started, its models, account, limits and what blocks it ([The project roster](../../contracts/models-and-limits.md#the-project-roster)) | other apps |
| `roster.agents` | every agent with its profile, hidden ones and orphans included | the Roster's frames |
| `roster.connections` | every agent's connected projects in one read | the Roster's frames |
| `roster.checkName` | whether a name can be had for a new agent (`NameVerdict`); a provider's agent id is taken | the New agent page |
| `roster.create` | creates a folder agent from the template or a clone, answering when every step has run (`CreateAgentResult`) | the New agent page |
| `roster.checkAlias` | whether a fresh zsh resolves the agent's alias (`AliasCheck`) | the New agent page |
| `roster.updateProfile` | edits role, tags, modes, hidden in `agent.yaml`; `{ profile }` | the agent page, the Roster's menus |
| `roster.permissions` | the permissions, MCP servers and plugins of the agent's provider config | the agent page |
| `roster.memory` | the project memory files a Claude Code agent keeps | the agent page |
| `roster.modelConfig` | the agent's default model and effort from its provider config | the agent page |
| `roster.setModel` | sets or removes the default model, and the effort kept for it, in a Claude Code `settings.json`; the config as written | the agent page |
| `roster.unclaimedFolders` | the agent folders an orphan can be re-linked to | the Roster's menus |
| `roster.relink` | points an orphan's profile at an unclaimed folder; `{ profile, undo }` | the Roster's menus |
| `roster.undoRelink` | takes a re-link back from its `undo`; `{ profile }` | the Roster's menus |
| `roster.delete` | deletes a folder agent: its folder to the Trash, its sessions kept; `{ agent, left }` | the agent page's menu |
| `roster.removeOrphan` | removes an orphan's profile, alias and project connections, never a folder; `{ agent, left }` | the Roster's menus |

### Skills ([Skills](../../contracts/skills-and-settings.md#skills))

| Method | What it answers | Reads |
|---|---|---|
| `skills.catalog` | the listed skill folders, their skills and every Claude Code agent's `skills/` entries | the Settings page, the agent page's Skills tab |
| `settings.setSkillFolders` | replaces the list of skill folders; the catalog or the folder refused | the Settings page |
| `skills.link` | makes a symlink in an agent's `skills/`; the catalog after the write | the Skills tab |
| `skills.unlink` | takes a symlink away; the catalog after the write | the Skills tab |

### Limits ([Limits](../../contracts/models-and-limits.md#limits))

| Method | What it answers | Reads |
|---|---|---|
| `limits.list` | every account's limits as last read and how each agent stands (`LimitsAnswer`) | the Roster, Live now, the agent page |
| `limits.refresh` | starts a round of reads and answers at once | **Read the limits now** in the Roster's popover and Live now |

### Model choice ([Model choice](../../contracts/models-and-limits.md#model-choice))

| Method | What it answers | Reads |
|---|---|---|
| `models.choose` | an agent and a model for a level or a named model, or a refusal with its reason | for other apps; the app's frames do not call it |
| `settings.modelChoice` | the levels, the switches, what a start would get for each level, and the limits | the Settings page |
| `settings.setAccount` | renames an account or turns **Allow automatic starts**; the settings after | the Settings page |
| `settings.setLevelModel` | sets a level's model; the settings after | the Settings page |

### Session settings ([Session settings](../../contracts/skills-and-settings.md#session-settings))

| Method | What it answers | Reads |
|---|---|---|
| `settings.sessions` | the watch choice, the transcript folders and the archive, with their numbers (`SessionSettings`) | the Settings page |
| `settings.setWatch` | sets which sessions are watched; the settings after | the Settings page |
| `settings.addTranscriptFolder` | adds a folder to read, or says why not | the Settings page |
| `settings.removeTranscriptFolder` | takes an added folder off the list, its files left as they are; the settings after | the Settings page |
| `settings.setArchive` | turns the archive on or off; the settings after | the Settings page |
| `settings.graph` | the knowledge graph's folder, whether it can be used, and what it holds ([the folder](../../contracts/knowledge-graph.md#the-knowledge-graphs-folder)) | the Settings page; the Runs page |
| `settings.setGraphFolder` | names another folder, or the usual one again | the Settings page |
| `settings.language` | the projects the language stream is switched off for ([Language](../../contracts/analysis.md#language)) | the Settings page |
| `settings.setLanguage` | switches it off or on for one or several, all of them or none | the Settings page |

### Agent providers ([Agent providers](../../contracts/agent-providers.md#agent-providers))

| Method | What it does | Reads |
|---|---|---|
| `provider.reportAgent` | keeps the caller's one agent; `{}` | agent providers |
| `provider.reportSessions` | keeps what the caller says of up to 200 sessions; `{ refused }` | agent providers |
| `provider.agents` | the agent each provider reported, with `present` and `idTaken` (`ProviderAgentsAnswer`) | the Sessions tab, Live now, the Roster; other apps |

The app calls no provider. `sessions/reports.ts` keeps what is told in the data folder,
`providers/<app id>.yaml` and `reports/<session id>.yaml`; which providers reported in this launch of
Pomade is `providers.json` in the state folder (`sessions/provider-starts.ts`). A reported agent is in
no roster read. A reported session with a transcript says so in `Session.reported` in every read; one
without is kept and listed nowhere.

### Analysis

| Method | What it answers | Reads |
|---|---|---|
| `analysis.facts` | the numbers of one session, counted from its copy ([Analysis](../../contracts/analysis.md#analysis)) | the command |
| `analysis.text` | its prepared text, in pieces | the command |
| `analysis.start`, `next`, `work`, `handIn`, `fail`, `end` | the work for agents, and what they hand in ([Analysis runs](../../contracts/analysis.md#analysis-runs)) | the command |
| `analysis.ask`, `retry`, `list`, `results`, `mark`, `contradictions`, `settle`, `job` | what came of it, and what the user says of it | the page Suggestions (`retry`, `contradictions`, `settle`); the Runs page (`ask`, `retry`, `list`, `results`, `mark`); the part Analysis of a session's panel; the command; the tab's bar for its number |
| `analysis.glance` | what there is to say of one source in a line | the part Analysis of a session's panel; the menu of a session's row |
| `analysis.suggestions`, `suggestion`, `accept`, `refuse`, `apply`, `takeBack`, `forAgent`, `notes` | the suggestions for how to work, what the user makes of them, and the notes ([Suggestions](../../contracts/analysis.md#suggestions)) | the page Suggestions; the command; the tab's bar for its number |
| `analysis.language` | what was found in how the user writes, with their words counted ([Language](../../contracts/analysis.md#language)) | the command; the part Analysis of a session's panel |
| `analysis.documents`, `addDocument`, `setDocument` | the user's own texts that are read, one more, and for whom one was | the command; the Runs page (`documents`, `addDocument`) |

### The knowledge graph ([looking through it](../../contracts/knowledge-graph.md#looking-through-the-knowledge-graph))

| Method | What it answers | Reads |
|---|---|---|
| `graph.lately` | what was added or changed last, as one list, by project or by session, with what became of each find | the command |
| `graph.search` | signals by words, by a topic or by id, by the session they come from and what became of them there, filtered, in groups, in pages; what is linked to nothing | the Graph page, the command |
| `graph.node` | a signal or an entity, all of it, with its neighbours | the Graph page, the command |

`analysis/graph/page.ts` answers all three; `changes.ts` says when each signal changed last. It lays a graph out once (`lay`), and a graph never changes: an edit makes another one. Its words are in `word-index.ts`, two FTS5 tables in memory, stems and
plain words, brought from one graph to the next by what differs, in steps between which the backend goes on. `analysis/graph/watch.ts` publishes `graph.changed`.

### The map of the graph ([its contract](../../contracts/knowledge-graph.md#the-map-of-the-graph))

| Method | What it answers | Reads |
|---|---|---|
| `graph.map` | areas, ties, what is hidden, the mark of this map | the Graph page |
| `graph.mapTiles`, `mapTopics`, `mapLinks` | what is in view: dots, things, links | the Graph page |
| `graph.mapAround`, `mapCard`, `mapLink`, `mapTie` | what is around one node, and the cards | the Graph page |
| `graph.mapNames`, `mapPlaces`, `mapSpots` | names and places of nodes known by number or id | the Graph page |
| `settings.graphMap`, `setGraphMap` | the look, and what is hidden | the Graph page, the Settings page |

`analysis/graph/map/map.ts` answers them ([the map](../analysis/map.md)).

## Session of a tab

`sessions.ofTab({ tabId })` answers `{ agentTab, session }`: the session bound to the agent tab
Pomade lists under that id. `createApi` takes `BoundTabs.ofTab` (`sessions/bound-tabs.ts`) as
`tabs` and reads the tab's `sessionId` through `sessions.get`. Three outcomes: no agent tab with
that id (a plain terminal's tab, or a tab that is gone) is `{ agentTab: false, session: null }`; an
agent tab not prompted yet, or one naming a session the app has no transcript of, is
`{ agentTab: true, session: null }`; a bound tab is `{ agentTab: true, session }`. An empty or
non-string `tabId` is `invalid-params`. `isSessionsOfTabResult` (`shared/sessions.ts`) rejects a
session without an agent tab. `bound-tabs.ts` holds an exited tab too, so a tab whose agent exited
still answers its session.

## What Pomade itself reads

Pomade calls three methods as the platform ("Platform reads of app APIs", Pomade's HOST-API §4);
each answer must pass the kit's own check unchanged (`checkRosterList`, `checkRepoSessions`,
`checkLiveIn`), which `e2e/for-git.spec.ts` and `e2e/roster.spec.ts` assert:

- `roster.list` — builds the "+" menu. Answered from the in-memory roster; the backend reads the
  roster once before it connects, so the first call is whole. A hidden agent or an orphan is left
  out.
- `sessions.forRepo` — the sessions of a repo and branch, for Pomade's git views; limit 1.5 s.
- `sessions.liveIn` — the live sessions in a folder; limit 1.5 s.

`forRepo` and `liveIn` compare folders with symlinks resolved (`core/real-paths.ts`, 30 s cache).
They list a session the Sessions tab hides, as every read does. Runner reads `sessions.get`,
`lastMessage` and `find` (`e2e/for-runner.spec.ts` drives them as another app through the fake
Pomade), and `roster.launchSpec`, `projectsFor` and `agentsFor` (`e2e/roster.spec.ts`).

## Shared types (`src/shared/`)

Everything the UI, the backend and the command both know, with no Node or DOM imports. Every value
that crossed the broker or came from disk has a guard; a consumer checks before it uses.

| File | Holds |
|---|---|
| `api.ts` | `API_METHODS`, `app.info`, `AppInfo`, `isAppInfo` |
| `sessions.ts` | session method names, `sessions.changed`, `Session` (with `work` and `reported`), `SessionSummary`, `SessionRecord`, `Attribution`, params and answers, `SESSION_RECORD_KEYS`, `SESSION_NAME_MAX`, `SESSION_NOTE_MAX`, `contextPercent`, guards |
| `session-kinds.ts` | `SessionKind`, `MOVE_REASONS` (why the app moved a status, and where each reason leads), the shapes of a move, `keepsCopy`, guards |
| `session-settings.ts` | the session settings' method names, `sessionSettings.changed`, their shapes, `ARCHIVE_AFTER_DAYS`, `LEFT_REASONS`, guards |
| `graph-settings.ts` | the graph folder's method names, its state and the answers' shapes, the usual folder |
| `graph-page.ts` | the methods that look through the graph, `graph.changed`, their shapes |
| `graph-map.ts` | the map's methods and settings, `graphMap.changed`, their shapes, the columns of rows, `rowsIn`, `rowsText`, guards |
| `work-sessions.ts` | `isWorkSession` (the one rule), `sessions.agentCounts`, `AgentCountsAnswer`, `agentCounts`, `providerCounts`, `agentsWithSessions`, guards |
| `usage-by-day.ts` | `sessions.usageByDay`, its shapes, `daysSpent`, guard |
| `numbers.ts` | `sessions.numbers`, its periods and shapes, guard |
| `analysis.ts` | `analysis.facts`, `analysis.text`, the prepared text's and the facts' shapes, guards |
| `analysis-leads.ts` | `analysis.leads`, `analysis.stop` and their shapes |
| `analysis-answers.ts` | the guards of what the methods of the analysis answer, for the UI |
| `analysis-runs.ts` | the methods of the runs, `analysis.changed`, their shapes, `RUN_LIMIT`, `SOURCE_KINDS`, `SOURCE_STATES` |
| `language.ts` | the language methods, the find types, the documents' and the switch's shapes |
| `suggestions.ts` | the methods of the suggestions and the notes, their shapes, `STRENGTHS`, `SUGGESTION_STATES`, `NOTE_STATES` |
| `providers.ts` | `provider.agents`, `provider.changed`, `provider.ready`, `SessionReport`, `ReportedAgent`, `startedByChain`, `worksForGroup`, guards |
| `live-now.ts` | `liveNow.list`, `liveNow.changed`, the row types (tab, run, group, crashed), the strip icon `LIVE_NOW_ICON` |
| `roster.ts` | roster method names, `roster.changed`, `roster.creating`, `AgentProfile`, `RosterEntry`, `LaunchSpec`, the creation, edit, model, connection and orphan shapes, `CREATE_STEP_IDS`, `CLONED_ENTRIES`, limits (`ROLE_MAX`, `TAG_MAX`, `PROFILE_TEXT_MAX`), guards |
| `agent-name.ts` | the name rules (`nameRuleProblem`, `AGENT_NAME_MAX`, `NEW_AGENT_WORD`) the New agent page and the backend share |
| `model-choices.ts` | `CLAUDE_MODEL_CHOICES`, `CLAUDE_ALIASES` (the full name each alias stands for), `OWN_EFFORT_SINCE`, `EFFORT_LEVELS`, `isEffortLevel`, `CLAUDE_EFFORTS` |
| `start-options.ts` | `roster.options`, `StartOptions`, `isStartOptions` |
| `skills.ts` | skill method names, `skills.changed`, the catalog shapes, `DEFAULT_SKILL_FOLDERS`, guards |
| `limits.ts` | `limits.list`, `limits.refresh`, `limits.changed`, the account, window and agent shapes, `readingKnown`, guards |
| `limits-pace.ts` | the pace of a window: `windowSignals`, `runsOutAt` |
| `model-choice.ts` | `models.choose` and the settings methods, `models.changed`, levels, models, `STARTING_MAP`, refusal codes, `modelOf`, `accountNameProblem`, guards |
| `session-events.ts` | events A, B and C: names, payloads, `STATUS_WINDOW_MS`, guards |
| `runner-events.ts` | Runner's run events: names, payloads, `readRunStarted` / `readRunFinished` |
| `test-sessions.ts` | builders for tests |

Shapes are type aliases, not interfaces. Guards (`isSession`, `isSessionsAnswer`,
`isAgentCountsAnswer`, `isRosterAgentsAnswer`, `isCreateAgentResult`, `isSkillsCatalog`,
`isStatusChangedEvent`, `isProviderAgentsAnswer`, ...) are what the UI and the command run on an answer before they use it.

## Invariants

- The manifest, `API_METHODS` and `createApi` list the same methods in the same order.
- Pomade's three reads return what the kit's checks accept, unchanged.
- A handler holds no state of its own: session data changes only through `SessionData`, profiles
  and settings only through the roster and the record store, links only through the catalog service,
  provider reports only through `Reports`.

## Tests

`src/backend/interfaces/api.test.ts` (params, answers, the roster API, the skills links API);
`graph-api.test.ts`, `graph-map-api.test.ts` and `analysis-api.test.ts` beside it (their params);
`src/backend/analysis/graph/page.test.ts` (the graph's reads and its change notice), `map/map.test.ts` (its map);
`src/backend/limits/models.test.ts` (the choice and its settings methods);
`src/shared/manifest.test.ts` (manifest, `API_METHODS` and `createApi` agree, in order);
`src/shared/api.test.ts`, `sessions.test.ts`, `work-sessions.test.ts`, `roster.test.ts`,
`agent-name.test.ts`, `runner-events.test.ts`, `providers.test.ts` (guards, readers, the
work-session rule and the counts, the name rules, the chain of starters);
`src/backend/sessions/for-git.test.ts`, `bound-tabs.test.ts` (`ofTab`), `open.test.ts`,
`reports.test.ts` (the report calls).
End to end through the fake Pomade: `e2e/backend.spec.ts` (`app.info`, the backend's lifecycle),
`e2e/for-git.spec.ts`, `e2e/for-runner.spec.ts`, `e2e/roster.spec.ts`, `e2e/model-choice.spec.ts`
(another app choosing), `e2e/provider-reports.spec.ts` (an agent provider reporting),
`e2e/graph-page.spec.ts` (the graph looked through), `e2e/graph-map.spec.ts` (its map),
`e2e/started-by.spec.ts` (`sessions.open` refusing a session with a page).

Tickets: T-016, T-017, T-018, T-020, T-021, T-022, T-023, T-024, T-025, T-026, T-033, T-035, T-051, T-053, T-060, T-061, T-062, T-063, T-070, T-071, T-073, T-076, T-089.
