---
doc: docs/CONTRACTS.md
audience: engineers
holds: the interfaces this app offers and the ones its parts share — manifest, surfaces and routes, published API, published events, backend, test harness
kind: reference
---

# pomade-agents — Contracts

The interfaces this app offers and the ones its own parts share. Pomade's conventions apply
(`../Pomade/docs/CONTRACTS.md` "Conventions"); the protocol under all of it is the Host API
(`../Pomade/docs/HOST-API.md`).

## Manifest

`public/manifest.json` is the single source of the app's id, name, version and API list; every
build copies it into the app folder, with everything else in `public/` (the strip icon, the skill, the notices of code ported from other
projects in `THIRD-PARTY-NOTICES.txt`: a bundle keeps no comment that would carry them).
`src/shared/manifest.test.ts` keeps `package.json`'s version, the backend's handlers, the command's
build entry and the skill's master copy in step with it; `npm run build` ends with
`scripts/check-build.ts` (`scripts/build-folder.ts`), which fails when `dist/` is not installable:
an invalid manifest, a file it names (UI entry, icon, backend, command entry) missing, a keeper (`backend/keeper.mjs`) that does not run a session, or a skill
folder without a `SKILL.md` whose frontmatter `name` is the folder's and whose `description` is set
(at most 1024 characters).

| Key | Value |
|---|---|
| `id` · `name` | `pomade-agents` · Agents |
| `hostApi` | `0` |
| `capabilities` | `project.read` (projects, their stable ids, names and folders, their visible agents) · `agentTabs.read` (each agent tab's session, folder, title and live state) · `agentTabs.write` (an agent tab's title, the unnamed mark) — the backend's project attribution, live state, tab titles and the project ↔ agent connection; the Sessions tab's and Live now's project names · `tabs.open` — Live now focuses agent tabs (`agentTabs.focus`) and opens a Runner run's attached terminal (`tabs.openAttached`), and opens the page an agent provider reported for a session that works for a group (`apps.open`, "Live now" below); the backend's `sessions.open` does the same and resumes sessions (`agentTabs.resume`); the Sessions tab opens the page of a session an agent provider reported, and the Roster the provider's settings page (`apps.open`, "Agent providers" below) · `files.read` — the Settings page's **Add folder…** asks Pomade's folder picker (`files.pickFolder`) · `project.write` — a new agent is connected to the projects chosen for it (`project.setAgents`, `roster.create`), and the agent page's Projects tab connects and disconnects an agent (`project.setAgents`, from the frame) |
| `strip` | one icon, `agents` — action `panel` |
| `tabViews` | the pages Pomade can open the wide tab at, in the order of the bar: Sessions (route `""`), Numbers, Roster, Suggestions, Graph, Runs; none has a tab of its own |
| `events` | publishes `sessions.changed`, `roster.changed`, `liveNow.changed` and `roster.creating` (for its own UI frames) and `session.turnFinished` (declared, never published), `session.closed`, `session.statusChanged` ("Published events" below); subscribes to `pomade-agents:sessions.changed`, `pomade-agents:roster.changed`, `pomade-agents:liveNow.changed` and `pomade-agents:roster.creating` (its own, for its UI frames), `project.created`, `project.renamed` and `project.removed` (the backend, and the UI frames for project names), `project.updated` (every UI frame's project list, and the Roster's and the agent page's frames for the agents each project offers and its group) and, for the backend, `pomade.ready`, `agentTab.changed`, `agentTab.exited` and Runner's `pomade-runner:run.started`, `pomade-runner:run.waiting`, `pomade-runner:run.finished` ("Subscribed events" below); publishes `skills.changed` and subscribes to `pomade-agents:skills.changed` (its own, for the Settings page and the Skills tab; "Skills" below); publishes `limits.changed` and subscribes to `pomade-agents:limits.changed` (its own, for the Roster's and Live now's frames; "Limits" below); publishes `models.changed` and subscribes to `pomade-agents:models.changed` (its own, for the Settings page; "Model choice" below); publishes `sessionSettings.changed` and subscribes to `pomade-agents:sessionSettings.changed` (its own, for the Settings page; "Session settings" below); publishes `provider.changed` and subscribes to `pomade-agents:provider.changed` (its own, for its UI frames), and publishes `provider.ready` for agent providers ("Agent providers" below); publishes `analysis.changed` and subscribes to `pomade-agents:analysis.changed` (its own, for its UI frames; "Analysis runs" below), and `graph.changed`, subscribed to as `pomade-agents:graph.changed` (the same; "Looking through the knowledge graph" below), and `graphMap.changed`, subscribed to as `pomade-agents:graphMap.changed` (the same; "The map of the graph" below) |
| `backend` | `backend/main.mjs`, mode `with-pomade`, `stopGraceMs` 10000: on a quit it ends the agents it runs itself |
| `api` | the methods of "Published API" below — `sessions.forRepo`, `sessions.liveIn` and `roster.list` among them, which Pomade reads (HOST-API §4, "Platform reads of app APIs") |
| `commands` | one, `pomade-agents` — entry `cli/pomade-agents.mjs` ("Command" below) |
| `skills` | one, `skills/pomade-agents-sessions` — the session-data format skill ("Command" below). The `skills/analysis-*` of the build are not declared: the backend places them ("Analysis runs" below) |
| `outsideWorkspace` | `~/.claude/`, `~/.codex/`, `~/.zshrc` — the paths outside the workspace the backend uses (`~/.zshrc`: a new agent's alias is appended there, "Creating an agent" below); Pomade shows them at install (HOST-API §1). A folder of transcripts the user adds in Settings may be anywhere and is only read ("Session settings" below) |

## Surfaces and routes

One UI bundle; `welcome.surface` and the frame's route pick the view (`src/ui/core/routes.ts`).

| Surface | Route | View |
|---|---|---|
| panel (the `agents` icon) | any | Live now |
| tab | `sessions`, `""`, anything else | Sessions — the table |
| tab | `sessions/<id>` | Sessions — the list with the detail panel, session `<id>` selected |
| tab | `sessions/<id>/results` | the same, with the session's analysis results open (`sessionResultsRoute`) |
| tab | `numbers` | Sessions — the Numbers page |
| tab | `analysis/suggestions`, `analysis/graph`, `analysis/runs`; any other `analysis…` is the first | Analysis — the page; `analysis/<page>/<target>` with one suggestion or node of the graph open (`analysisRoute`). The Graph takes its search too, with a node or without: `?session-id=<id>` or `?session-name=<part>`, and `&outcome=new\|repeat\|replaces\|contradicts` (`graphRoute`); a value that is empty or not known is left out. The keyed tab `graph`, titled "Agents · Graph", is the same page, opened from a session's card |
| tab | `roster` | Roster |
| tab | `roster/new` | Roster — the New agent page (`NEW_AGENT_ROUTE`) |
| tab | `roster/new?clone=<id>` | Roster — the New agent page as a clone of agent `<id>` (`newAgentRoute`, `cloneSourceOf`) |
| tab | `roster/<agent>`, `roster/<agent>/<tab>` | Roster — the agent's page on `<tab>` (below) |
| tab | `roster/<agent>/sessions?project=<id>` | Roster — the agent's Sessions tab with its Project filter on `<id>` (`agentSessionsRoute`, `agentProjectOf`) |
| tab | any other `roster/…` | Roster |
| tab | `settings` | the app's Settings — the sessions to watch, the transcript folders and the archive ("Session settings" below), the accounts and the models by difficulty ("Model choice" below), the skill folders ("Skills" below) |
| tab | any `sessions…` route with `project=<id>`, `project=__workspace__` or `project=__all__` in its query | Sessions — the sessions of that project, of no project, or of all projects; without it the tab keeps the choice it has ("Whose sessions" below) |
| tab | `sessions?agent=<id>&startedBy=<app id>` | Sessions — as `sessions`, with the Agent and Started by filters preset, each part optional (below) |

- **The Roster list's navigation** (`RosterActions`, `src/ui/roster/list/actions.ts`): the name and
  **Open ›** of a card or row navigate the tab to `agentRoute(agent, "overview")`, **Connected to** to
  `agentRoute(agent, "projects")`, **New agent** to `NEW_AGENT_ROUTE`.
- **An agent's actions** — one implementation (`src/ui/roster/commands/`: `useAgentCommands`,
  `AgentMenus.tsx`) for a card, a list row and the agent page's header; a toast says what was done,
  or what was not and why (by the error's code, `refusedText`), the backend's words on hover:
  - **Start session ▾** — a segment of the enabled modes (`launchModes`: the profile's, Normal always;
    both when no usable profile answers; none shown when only Normal is), then the projects the
    agent is connected to (`roster.connections`), the others, each in the Projects panel's order,
    then the Workspace (`launchTargets`). A pick is `agentTabs.launch({ agentId, projectId, mode })`
    — Pomade builds the line from `roster.launchSpec`; nothing is said when it works (Pomade switches
    to the tab). Off, with the reason as its tooltip (`cannotStart`), without a workspace, for an
    orphan, and for a hidden agent: Pomade launches only what `roster.list` holds.
  - **Sessions** (a card's button, the ⋯ menu's entry on the Roster) — Open in Sessions with the
    agent only (below).
  - **The ⋯ menu** (`agentMenuEntries`): on the Roster **Open agent page** and **Sessions**, then on
    both **Clone…** (a Claude Code folder agent), **Hide from the “+” menu** / **Show in the “+” menu**
    (off without a usable profile), **Open CLAUDE.md** (Claude Code agents), **Open agent.yaml**. Hide
    and Show are `roster.updateProfile({ agent, hidden })`; the frame takes the profile from the
    answer, and the toast's Undo sets the mark back.
  - **An orphan's Re-link ▾** asks `roster.unclaimedFolders` each time it opens and lists them
    (`Agents/<name>`), or says there are none; a pick is `roster.relink`, its toast's Undo
  `roster.undoRelink` with the answer's `undo`. **Remove** asks in place
    first (the card's notice, the row's second line, **Remove** and **Cancel**), then
    `roster.removeOrphan`.
  - **A provider's agent** (`ProviderCard.tsx`: `ProviderCard`, `ProviderRow`) — a click anywhere on it,
    on its name or on **Sessions** opens the sessions of all projects with the Started by filter:
    `sessions?project=__all__&startedBy=<app id>`, as "Open in Sessions" below does. The name of an agent it runs on navigates
    to that agent's page.
  - **The role line and tags on a card** are the agent page's `RoleLine` (cut to two lines; its field
    grows over what follows while edited) and `TagList` (one row, `add="hover"`) with
    `useProfileEdit`, in a room of fixed height: hovering or editing moves nothing. A list row shows
    the role line only.
- `sessions` is the route Pomade's History icon opens (HOST-API §4 `apps`, "Platform reads of app
  APIs").
- **The selection is the route.** `<id>` is the session id, URI-encoded (`sessionsRoute`,
  `selectedSessionOf`). Selecting a session, moving the selection and closing the panel are the
  tab navigating by itself (`navigate`, `src/ui/core/usePlaces.ts`): the view changes at
  once and Pomade records the route for the tab (`tabs.setRoute(route)`), sending no `route.changed`
  back (`src/ui/sessions/useSelection.ts`). Every `route.changed` selects what its route names. A
  reload and a restart of Pomade open the tab at its last route, so the selection stays. An `<id>`
  the list does not hold shows the table.
- **Whose sessions** the list shows is a choice in the route (`src/ui/core/sessions-project.ts`; the menu
  beside the title, `scope-model.ts`): a project's id, `__workspace__` for the sessions of no project, or
  `__all__` for every session, with a Project column. It starts on the tab's own: the project it was opened in,
  `welcome.project`, and all projects in the Workspace project's tab and in the second tab. The tab's own choice is
  left out of the route (`settledRoute`). A Sessions route without `project` keeps the choice made last in the tab;
  `project.changed` is ignored. Another choice clears the Folder filter and the checked rows.
- **A link to a session** (`OpenTargets.tsx`, the one way from a page to a thing on another) opens in the same tab
  when its list holds the session, else in the app's second tab in the same project: `tabs.openApp({ route:
  "sessions/<id>?project=__all__", key: "all-projects", title: "Agents · All projects" })` (`ALL_PROJECTS_TAB`),
  which Pomade opens once in a project and then navigates. No link names a `projectId`, so the project in
  front stays; only opening and resuming an agent session may change it.
- **The way back** (`places.ts`, `usePlaces.ts`): a link to another page in the same tab keeps the page it came
  from, up to 10 of them, and the bar shows **Back to <page>** after the areas, one step for each link. A page
  goes on living off the document (`KeptPage.tsx`), so it comes back as it was left: rows unfolded, filters, the
  selection, the place scrolled to and the focus. What it hears from the window, and what would navigate by itself, it turns off by
  `usePageShown()`, and it measures itself by `watchSize`, which skips what is off the document. A page chosen in the bar,
  and `route.changed`, end it. It is not in the route: after a reload there is none.
- **Project names** and roots come from `project.list`, asked again on `project.created`,
  `project.renamed` and `project.removed`; the detail panel's "started in" is the start folder relative to the folder of
  the session's first project, as the backend resolves it (`Session.folderInProject`: symlinks in
  the start folder and in the project's root resolved), else relative to the workspace `app.info`
  names — with symlinks resolved (`workspaceReal`) or as Pomade names it (`workspace`) — else as
  recorded.
- **The agent's page** — `roster/<agent>/<tab>` (`agentRoute`, `agentPageOf`, `src/ui/core/routes.ts`),
  `<agent>` the roster id URI-encoded, `<tab>` one of `overview`, `skills`, `projects`, `model`,
  `permissions`, `memory`, `sessions` (`AGENT_TABS`, in the page's order). A route with no tab, or
  one this build does not know, opens `overview`; `roster/new` is not an agent. Switching tabs and
  ← Roster are the tab navigating by itself (`navigate`, `tabs.setRoute`), so a reload and a
  restart of Pomade open the same tab. An `<agent>` the roster does not hold shows "No such agent"
  with a way back. The page (`src/ui/roster/agent-page/`) reads `roster.agents` and
  `roster.changed` like the Roster, and `roster.permissions` / `roster.memory` /
  `roster.modelConfig` / `roster.launchSpec` for its tabs; each
  tab is one file under `tabs.tsx` that takes an `AgentContext` (`agent-context.ts`).
- **The Sessions tab's Project filter is the route's** — `roster/<agent>/sessions?project=<id>`
  (`agentSessionsRoute`, the id URI-encoded; `agentProjectOf` reads it, `AgentContext.sessionsProject`).
  Choosing a project in the filter, **Clear**, and a row of the Projects tab are the tab navigating
  to that route, so a reload and a restart of Pomade keep the filter. `agentPageOf` ignores the query.
- **The Projects tab** (`ProjectsTab.tsx`, `projects-model.ts`) reads `project.list`
  (`ProjectInfo.groupId`, `groupPath`: the sidebar's groups, in the Projects panel's order), each
  project's `project.getAgents` (`useVisibleAgents.ts`, again on `project.created`,
  `project.renamed`, `project.removed` and `project.updated`) and the agent's `ProjectCounts` from
  `sessions.agentCounts` ("Agent counts" below): **Sessions (90 d)** is `sessions`, **Last session**
  is `lastAt`, and a project missing from `projects` shows "—". A project is connected when its
  list names the agent or is `["*"]` (locked). **Connect** and **Disconnect** (`project-offers.ts`)
  read the project's list, edit that list and write it back whole with `project.setAgents`
  (capability `project.write`), so another change made meanwhile is kept; a project offering
  `["*"]` is never rewritten from here, and the list is not rewritten when the agent is already in
  (or out of) it. Undo is the inverse edit on the list read again: a Connect is undone by removing
  the agent, a Disconnect by inserting it at its old place. The Workspace is not a row: it offers
  every agent.
- **Open in the editor** — Open CLAUDE.md, Open agent.yaml, Open `settings.json` and a memory
  file are `tabs.openFile` in the project in front (HOST-API §4): the path is workspace-relative
  inside the workspace (as Pomade names it, or resolved), else absolute (`openPathOf`). A refusal
  (`not-found`, `outside-workspace`, …) is a toast naming the file.
- **Open in Sessions** — `sessions?agent=<id>&project=<id>` (`sessionsFilterRoute`, ids URI-encoded;
  `project=__all__` when the agent's own Project filter is off): in the same tab when its list shows that choice, else
  in the second tab ("A link to a session" above). The Sessions tab starts its Agent and Started by filters on the route's values
  (`sessionsPresetOf`; `startedBy` is the app id of an agent provider, and one with no sessions shows as
  the chosen filter all the same) — on mount, and again whenever the tab is navigated to such a route; every
  other Sessions route leaves the filters as they are.
- **Status and note** are set through `sessions.setStatus` ("Sessions" below) — a status from the
  detail panel, the bulk bar, the row menu or a drag onto a status, the note from the panel — one
  call at a time; a status change of several sessions is one call with every id whose status
  differs, without `note`. The frame takes the changed sessions from its answer, so the rows move
  at once, and a refused change leaves the rows as they were. The panel, or for a change made
  elsewhere the toast, says what was not done and why in plain words, by the error's code
  (`failureText`, `src/ui/sessions/detail-model.ts`: `io-error` "The record file could not be
  written.", `not-ready`, `not-found`, `app-absent`, `app-not-responding`, else "Something went
  wrong."); the backend's message is its hover text.
- **Undo.** Every status change shows a toast for 4 s (`TOAST_MS`,
  `src/ui/core/useToast.ts`) with Undo, which sets each session's earlier status back —
  one `sessions.setStatus` per earlier status. The toast leaves before the backend's 5 s window
  ("Published events", C) can close, so an Undo lands inside it and `session.statusChanged` is
  never published for the change taken back.
- **Name and project** are set through `sessions.rename` and `sessions.moveToProject` ("Sessions"
  below), one session at a time, from the detail panel (Rename, a click on the name, F2; Move to
  project) or the row menu (`src/ui/sessions/useSessionEdits.ts`). The frame takes the session from
  the answer; a toast says what was done, or what was not and why (`failureText`). A move's toast
  has Undo, which moves the session back where the record had it: the project or Workspace the user
  had chosen (`projectOverride`), else `null` — its automatic project.
- **Open / Resume** — the detail panel's primary button ("Open tab", "Open run terminal" or
  "Resume"; for a session with a page of its provider's, "Open first mate" after the role), a table row's hover button before ⋯, the row menu's first entry (the menu on one
  session), Enter on the selected row (the marked one in the table), and a double-click — which
  opens the row its first click was on, since that click turns the table into the list. A session
  whose report names a `page` opens it in the provider's app with `host.apps.open` ("Agent providers"
  below). For any other, each is one `sessions.open` ("Sessions" below; `src/ui/sessions/useOpenSession.ts`): the label follows
  `Session.tab` (bound: "Open tab"), else its live state (live with no tab: a Runner run), else
  "Resume". The frame takes the session from the answer; the toast says what was done ("Focused
  the open tab “…”", "Resumed in a new agent tab in <project>", "Opened
  the terminal of the run “…”"), or "The session was not opened." and the backend's plain words
  — what follows " — " in its message (Pomade's own words) shows on hover only.
- **Live now** (the panel) follows the project in front — `welcome.project`, then each
  `project.changed` — for its group order and "current" tag. A row's click is `agentTabs.focus` of
  its tab (Pomade switches to the tab's project); a group header's is `project.activate` of
  the group's project, which focuses no tab; a refusal (`not-found`: Pomade no longer has the project)
  leaves the panel as it is. Its rows come from
  `liveNow.list` ("Live now" below).
- **`roster/new` wins over `roster/<agent>`**: no agent is ever named `new` (the name rules refuse
  it, "Creating an agent" below). The page's Roster crumb, Cancel and Back to Roster go to `roster`;
  Open its page goes to `roster/<agent>/overview` (`agentRoute`). All are the tab navigating
  by itself. **Clone…** — in the agent page's ⋯ menu and the Roster card's, for a Claude Code folder
  agent only — navigates the tab to `roster/new?clone=<id>` (`newAgentRoute(id)`, the id
  URL-encoded); a route naming no cloneable agent opens the clone form with no source picked.
- **The new agent's tab** — `roster.create`'s `open` step launches it from the backend
  (`agentTabs.launch`, "Creating an agent" below). When the alias needed fixing, the page launches
  it itself once Check again passes (`agentTabs.launch({ agentId, projectId: openIn })`). **Go to its
  tab** is `agentTabs.focus` of that tab; a `not-found` (it was closed) launches another the same way.
  The setup prompt is never passed as `prompt`: the agent starts logged out.
- **Needs login** — the agent page's header, the Roster's card and its list row show the chip, and the
  page and the card a notice with **Copy setup prompt** (the row has it on its second line; the chip
  stays at every width) for a Claude Code folder agent, not an orphan, that is missing from
  `sessions.agentCounts`' `withSessions` (`needsLogin`, `src/ui/roster/needs-login.ts`); nothing
  while the answer says `indexing`. The counts are asked again on `sessions.changed`, so the agent's
  first session clears it without a reload. An agent known to have no login (`isSignedOut`, "Limits" below)
  shows the chip **Not signed in** in its place, never both (`LoginChip`); the notice stays. The prompt (`setupPrompt`): `Use the
  creating-claude-agent skill to set up <name>: role “<role>”, tags <a>, <b>.` — a part the profile
  lacks is left out.
- The app has one tab per project — Pomade's icon-less app tab — and a second one, "Agents · All projects",
  when a link needs it, and "Agents · Graph" (`key: "graph"`) for what a session's own results open in the Graph.
  `tabs.openApp({ route })` opens the first
  or navigates it (the panel's Sessions, Roster and Analysis); the frame follows `route.changed`. The tab's
  switch of areas and pages is the tab navigating by itself (`navigate`, `tabs.setRoute`), as the
  selection is (`src/ui/core/TabView.tsx`).
- **Settings** — the gear at the right end of that bar navigates the tab to `settings` the same
  way; while it is open no area is marked current and the gear is
  (`aria-current="page"`).

## Published API

Served by the backend through Pomade's broker (`api.serve`); callers use `apps.call`. The UI calls
it the same way. Method names and shapes are in `src/shared/api.ts`, `src/shared/sessions.ts`,
`src/shared/roster.ts`, `src/shared/skills.ts`, `src/shared/live-now.ts`, `src/shared/limits.ts`, `src/shared/model-choice.ts`, `src/shared/start-options.ts`, `src/shared/usage-by-day.ts`, `src/shared/numbers.ts`, `src/shared/providers.ts`, `src/shared/session-kinds.ts`, `src/shared/session-settings.ts`, `src/shared/graph-settings.ts`, `src/shared/analysis.ts`, `src/shared/analysis-runs.ts`, `src/shared/language.ts`, `src/shared/suggestions.ts` and `src/shared/work-sessions.ts`; the sessions contract's, `RosterAgent` and a provider's reports are `pomade-kit/protocol`'s.

| Method | Params | Answer |
|---|---|---|
| `app.info` | — | `AppInfo` |
| `sessions.list` | `{ since?: { epoch, revision } }` | `SessionsAnswer` |
| `sessions.setStatus` | `{ ids: string[], status, note?: string \| null }` | `SessionsUpdated` |
| `sessions.setKind` | `SetKindParams` `{ ids: string[], kind: SessionKind \| null }` | `SessionsUpdated` |
| `sessions.rename` | `{ id, name: string \| null }` | `SessionsUpdated` |
| `sessions.moveToProject` | `{ id, project: string \| null }` | `SessionsUpdated` |
| `sessions.open` | `SessionsOpenParams` `{ id }` | `SessionsOpenResult` `{ opened, tabId, session }` |
| `sessions.dismissCrash` | `DismissCrashParams` `{ id }` | `SessionsUpdated` (the app's own frames; "Crashes" below) |
| `sessions.forRepo` | `SessionsForRepoParams` `{ folder, branch? }` | `SessionsForRepoResult` `{ sessions: RepoSession[] }` |
| `sessions.liveIn` | `SessionsLiveInParams` `{ folder }` | `SessionsLiveInResult` `{ live, sessions: LiveSession[] }` |
| `sessions.get` | `SessionsGetParams` `{ id }` | `SessionsGetResult` `{ session: Session }` |
| `sessions.lastMessage` | `SessionsLastMessageParams` `{ id }` | `SessionsLastMessageResult` `{ message: { text, at } \| null }` |
| `sessions.find` | `SessionsFindParams` `{ cwd, startedFrom, startedTo, agent? }` | `SessionsFindResult` `{ sessions: FoundSession[] }` |
| `liveNow.list` | — | `LiveNowAnswer` (the app's own frames) |
| `limits.list` | — | `LimitsAnswer` |
| `limits.refresh` | — | `LimitsAnswer`, `reading: true` |
| `models.choose` | `ChooseParams` `{ project?: string, level?, agents?: string[], model?: string }` | `ModelChoice` (other apps) |
| `settings.modelChoice` | — | `ModelSettings` (the app's own frames) |
| `settings.setAccount` | `SetAccountParams` `{ account, name?: string \| null, automatic?: boolean }` | `ModelSettings` (the app's own frames) |
| `settings.setLevelModel` | `SetLevelModelParams` `{ level, model }` | `ModelSettings` (the app's own frames) |
| `settings.sessions` | — | `SessionSettings` (the app's own frames; "Session settings" below) |
| `settings.setWatch` | `SetWatchParams` `{ watch }` | `SessionSettings` (the app's own frames) |
| `settings.addTranscriptFolder` | `AddTranscriptFolderParams` `{ folder }` | `AddTranscriptFolderResult` (the app's own frames) |
| `settings.removeTranscriptFolder` | `RemoveTranscriptFolderParams` `{ path }` | `SessionSettings` (the app's own frames) |
| `settings.setArchive` | `SetArchiveParams` `{ on }` | `SessionSettings` (the app's own frames) |
| `settings.graph` | — | `GraphSettings` (the app's own frames) |
| `settings.setGraphFolder` | `SetGraphFolderParams` `{ folder: string \| null }` | `SetGraphFolderResult` (the app's own frames) |
| `settings.language` | — | `LanguageSettings` ("Language" below) |
| `settings.setLanguage` | `SetLanguageParams` `{ project: string \| string[], on }` | `LanguageSettings` |
| `roster.list` | `{}` | `{ agents: RosterAgent[] }` (the kit's) |
| `roster.launchSpec` | `LaunchSpecParams` `{ agent, mode, resume?, sessionId?, model?, effort?, prompt? }` | `LaunchSpec` `{ command, args, line, sessionId, exit }` |
| `roster.projectsFor` | `RosterProjectsForParams` `{ agent }` | `RosterProjectsForResult` `{ projects: string[] }` |
| `roster.agentsFor` | `RosterAgentsForParams` `{ project }` | `RosterAgentsForResult` `{ agents: string[] }` |
| `roster.options` | `StartOptionsParams` `{ project?: string }` | `StartOptions` (other apps) |
| `roster.agents` | — | `RosterAgentsAnswer` (the app's own frames) |
| `sessions.ofTab` | `SessionsOfTabParams` `{ tabId }` | `SessionsOfTabResult` `{ agentTab, session: Session \| null }` (the command) |
| `sessions.agentCounts` | `AgentCountsParams` `{ weekFrom, projectsFrom, timeZone? }` | `AgentCountsAnswer` (the app's own frames) |
| `sessions.usageByDay` | `UsageByDayParams` `{ ids: string[], timeZone }` | `UsageByDayAnswer` `{ sessions: SessionUsage[] }` (other apps; the Sessions tab, for Days active) |
| `sessions.numbers` | `NumbersParams` `{ period, timeZone, project? }` | `NumbersAnswer` ("Numbers" below; the Numbers page) |
| `skills.catalog` | — | `SkillsCatalog` (the app's own frames) |
| `settings.setSkillFolders` | `SetSkillFoldersParams` `{ folders: string[] }` | `SetSkillFoldersResult` (the app's own frames) |
| `roster.checkName` | `{ name }` | `NameVerdict` `{ name, problem, detail }` (the app's own frames) |
| `roster.create` | `CreateAgentParams` `{ name, role, tags, projects, createId, clone? }` | `CreateAgentResult` (the app's own frames) |
| `roster.checkAlias` | `AliasCheckParams` `{ agent }` | `AliasCheck` `{ ok, aliasLine, rcFile, detail }` (the app's own frames) |
| `roster.updateProfile` | `RosterUpdateProfileParams` `{ agent, role?: string \| null, tags?: string[], modes?: { [mode]: boolean }, hidden?: boolean }` | `RosterUpdateProfileResult` `{ profile: AgentProfile }` (the app's own frames) |
| `roster.permissions` | `{ agent }` | `AgentPermissions` (the app's own frames) |
| `roster.memory` | `{ agent }` | `AgentMemory` (the app's own frames) |
| `roster.modelConfig` | `{ agent }` | `AgentModelConfig` (the app's own frames) |
| `roster.setModel` | `RosterSetModelParams` `{ agent, model?: string \| null, effort?: string \| null }` | `AgentModelConfig` (the app's own frames) |
| `skills.link` | `SkillLinkParams` `{ agent, name, target }` | `SkillLinkResult` (the app's own frames) |
| `skills.unlink` | `SkillUnlinkParams` `{ agent, name }` | `SkillLinkResult` (the app's own frames) |
| `roster.connections` | — | `RosterConnectionsAnswer` `{ connections: { agent, projects }[] }` (the app's own frames) |
| `roster.unclaimedFolders` | — | `UnclaimedFoldersAnswer` `{ folders: { name, configDir }[] }` (the app's own frames) |
| `roster.relink` | `RosterRelinkParams` `{ agent, folder }` | `RosterRelinkResult` `{ profile: AgentProfile, undo: RelinkUndo }` (the app's own frames) |
| `roster.removeOrphan` | `RemoveOrphanParams` `{ agent }` | `RemoveOrphanResult` `{ agent }` (the app's own frames) |
| `roster.undoRelink` | `RelinkUndo` `{ agent, agentText, folder, profileText }` | `RosterUpdateProfileResult` `{ profile: AgentProfile }` (the app's own frames) |
| `provider.reportAgent` | the kit's `ProviderAgent` | `{}` (agent providers) |
| `provider.reportSessions` | the kit's `{ sessions: ProviderSession[] }`, at most 200 | the kit's `{ refused: { index, id?, message }[] }` (agent providers) |
| `provider.agents` | — | `ProviderAgentsAnswer` `{ epoch, revision, agents: ReportedAgent[] }` (the app's own frames, other apps) |
| `analysis.facts` | `{ id }` | `SessionFacts` (the command; "Analysis" below) |
| `analysis.text` | `PreparedTextParams` `{ id, stream?, from? }` | `PreparedText` (the command) |
| `graph.lately` · `graph.search` · `graph.node` | `GraphLatelyParams` · `GraphSearchParams` · `GraphNodeParams` | `GraphLately` · `GraphFound` · `GraphNodeAnswer` (the command; "Looking through the knowledge graph" below) |
| `graph.map` · `graph.mapTiles` · `graph.mapTopics` · `graph.mapLinks` · `graph.mapAround` · `graph.mapNames` · `graph.mapPlaces` · `graph.mapSpots` · `graph.mapCard` · `graph.mapLink` · `graph.mapTie` | — · the mark of a map and what is asked of it | the graph as a map, in parts (the app's own frames; "The map of the graph" below) |
| `settings.graphMap` · `settings.setGraphMap` | — · `SetGraphMapParams` | `GraphMapSettings` (the app's own frames; "The map of the graph" below) |

```ts
interface AppInfo {
  version: string;          // the manifest's
  startedAt: string;        // ISO 8601 — when this backend process started
  workspace: string | null; // the open workspace's root, absolute, as Pomade names it; null when none is open
  workspaceReal: string | null; // the same root with symlinks resolved (how transcripts record folders in it); workspace when it cannot be resolved
  dataDir: string | null;   // <workspace>/Apps/pomade-agents; null without a workspace
  stateDir: string;         // <userData>/app-state/pomade-agents
}
```

### Sessions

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
  startedByApp: string | null;        // the app of the agent provider whose session it is: the one that reported it, else the
                                      // one whose own folder holds its transcript; null: none's. "Started by" goes by it
  reported: SessionReport | null;     // what the agent provider that runs it said of it ("Agent providers" below); null: none did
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
  ("Roster" below) names, as its `configDir`, the config folder the store is in — `~/.claude`,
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
  ("Transcript copies" below). It is one session, never two: the original wins while it is there, and the copy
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
  `sessions.agentCounts` ("Agent counts" below). A hidden session is a work session all the same;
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
or a provider's task ("Agent providers" below), goes one way (`changeWithStatus` in
`session-data.ts`); which of them give event C is under "Published events".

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
- Otherwise, when its original is gone, its files are first put back from the app's copy ("Transcript copies" below), and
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
- **Runner's agent runs** (`src/backend/sessions/runner-runs.ts`, "Subscribed events" below). A
  run is live from its run started to its run finished: `needs-you` while Runner says it waits, else
  `working`; bound to its session once that is known.
- **The sessions agent providers run themselves** (`src/backend/sessions/provider-live.ts`, "Agent
  providers" below, `live`), from the report that says so to the one that doesn't.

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

### Crashes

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

### Live now

The Live now panel's rows (ARCHITECTURE §2.8), shapes in `src/shared/live-now.ts`, built by
`src/backend/sessions/live-now.ts` from the live state above.

```ts
type LiveTabRow = {
  kind: "tab";
  tabId: string;              // the agent tab: what a click focuses (agentTabs.focus)
  project: string;            // the tab's project id; "__workspace__" for the Workspace
  sessionId: string | null;   // null before the tab's first prompt
  agent: string;              // roster id: its session's agent ("Sessions" above) once the session is known, else the tab's agentId
  agentName: string;          // the roster's name for it (roster.agents); its id when the roster has none
  state: LiveRowState;        // "working" | "needs-you" | "waiting" | "idle"
  since: string;              // ISO 8601: when the backend saw the tab enter it; Waiting and the Idle after it, when the turn ended
  name: string | null;        // the session record's name; null: unnamed, or no session
  firstMessage: string | null; // the session's first message without the tags Claude Code puts around a paste, whitespace folded to one line
};
type LiveRunRow = {
  kind: "run";
  app?: string;               // the app whose run it is; absent: Runner. "pomade-agents": an agent that leads an analysis
  job: string;                // the job's id; of the app's own the app's
  run: string;                // the run's id, within its job
  name: string;               // the job's name: the row's title
  project: string;            // the job's project id; "__workspace__" for a workspace job
  sessionId: string | null;   // the session it runs; null while not known
  agent: string;              // roster id: as LiveTabRow's — its session's agent once known, else the run's
  agentName: string;          // as LiveTabRow's
  state: "working" | "needs-you";  // Needs you while it waits for the user, else Working
  since: string;              // ISO 8601: a wait since it began; else when the backend heard of it
  terminal: string | null;    // its session in the keeper of its app: what a click attaches to; null: not named
};
type LiveGroupRow = {         // a session an agent provider reported for a group ("Agent providers" below), in a tab or run by it
  kind: "group";
  tabId: string | null;       // null: its provider runs it itself, in no tab
  focusable: boolean;         // false: a group's own session (AgentTabInfo.groupId), in no tab strip; agentTabs.focus refuses it; or no tab
  project: string;            // the tab's project id; "__workspace__" for a group's own session and one its provider runs
  sessionId: string;
  agent: string;              // as LiveTabRow's: the agent that runs it; its provider's agent until its transcript is known
  agentName: string;
  state: LiveRowState;
  since: string;
  app: string;                // the provider's app id
  role: { id; label; labelMany };  // the provider's own; labelMany titles the section
  group: string;              // the Pomade group's id; its name is project.list's
  page: AppPage | null;       // what a click opens
  started: { app: string; role: { id; label; labelMany }; working: number }[];  // by role label: every role it started, 0 when none of them works
};
type LiveCrashedRow = {       // a session whose agent crashed ("Crashes" above)
  kind: "crashed";
  sessionId: string;          // what a click resumes and × dismisses
  project: string;            // the first project it shows in, where a resume opens it; "__workspace__" when none
  agent: string;
  agentName: string;
  state: "needs-you";
  since: string;              // ISO 8601: when it crashed
  name: string | null;
  firstMessage: string | null;
};
type LiveRow = LiveTabRow | LiveRunRow | LiveGroupRow | LiveCrashedRow;
type LiveNowAnswer = {
  epoch: string;
  revision: number;
  rows: LiveRow[];            // every row, whole
  needsYou: number;           // the rows in Needs you, crashed ones included
  waiting: number;            // the rows in Waiting
};
```

- **Rows** — one per live agent-tab entry (a tab whose `state` is not `exited`), bound to a
  session or not, except the reported ones below, and one per Runner agent run from its run started to its run finished ("Subscribed
  events" below), and one per agent the app runs itself (`analysis.leads`). The answer is unordered; the panel groups and orders
  (`src/ui/sessions/live-now-model.ts`); a run that waits for the user counts in Needs you.
- **Crashed rows** — one per session with a `crashedAt`, wherever it started and whatever is watched (`settings.setWatch`), except one that holds no messages: there is nothing to resume.
- **Reported sessions** — a tab whose session has a report, and a session its provider runs itself, is a
  `group` row when the report names a group and no task (`worksForGroup`), and no row otherwise. A session
  both in a live tab and run by its provider is one row, the tab's. The report is read as it is kept, so a session
  without a transcript yet follows it too. A Runner run stays a run row, reported or not.
- **`started`** — over the reported sessions whose chain of `startedBy` leads to a session of the row's
  member (same `app` and `member`), at any depth: by role, how many of them are live and `working`. Each
  session counts once; one of the member itself does not count; an id without a report, or a loop,
  ends the chain. A session without a transcript (`own`) counts while its provider reports it `live`.
- **Clicks** — a group row: `apps.open(app, page)`; without a page `agentTabs.focus`, or, when it is not
  `focusable`, `sessions/<sessionId>?project=__all__` in the second tab of the project in front (in the Workspace, in its
  own tab). A click that opened nothing is
  told in the panel. A tab row: `agentTabs.focus`. A run row: `tabs.openAttached({ session: { app:
  "pomade-runner", session: terminal }, title: name, projectId: project })`; a run whose `terminal`
  is `null` is not clickable. A crashed row: `sessions.open`, and its × `sessions.dismissCrash`. A group header: `project.activate` of its project.
- **Change notice — `liveNow.changed`** `{ epoch, revision }`: the rows are built again whenever the
  live entries, the sessions (`sessions.changed`), the crashes, the providers' reports or the roster change; an answer that differs is a
  new revision, published at once. A frame behind it asks `liveNow.list` again; it asks once its
  subscription stands, and every second while the backend does not answer.
- **The badge** (`keepBadge`) — the backend sets the `agents` icon's badge (`strip.setBadge`) whenever it
  changes: `needsYou` with `urgent: true` (red); when that is 0, `waiting` with `waiting: true` (amber; an older Pomade
  shows its plain badge); when both are, `0`, which clears it. It runs from
  Pomade's start, so the badge is right before the panel's frame exists. A new connection starts from
  no badge (Pomade clears an app's badges when the app restarts); on `pomade.ready` a non-zero badge is
  set again, for a window that came up after the backend first set it.

### Limits

The accounts' usage limits (ARCHITECTURE §3.9), shapes, guards and `readingKnown` in
`src/shared/limits.ts`, the pace of a window in `src/shared/limits-pace.ts`; read by
`src/backend/limits/`, shown by `src/ui/limits/`.

```ts
type LimitsAnswer = {
  epoch: string; revision: number;
  reading: boolean;             // a round of reads is under way
  checkedAt: string | null;     // ISO 8601: when the last round ended; null before the first has
  problem: string | null;       // why no Claude Code agent could be asked (no `claude` found), one sentence
  accounts: LimitAccount[];     // Claude's, then Codex's; each in the roster's order of their first agent
  agents: LimitAgent[];         // Claude Code's, then Codex's, no orphan; no Codex agent without a `codex` command
};
type LimitAccount = {
  id: string;                   // opaque, the same across restarts
  provider: "claude" | "codex";
  name: string;                 // the user's ("Model choice" below), else the provider's while it is its only account, else the e-mail
  email: string | null;
  plan: string | null;          // the provider's word: "max", "team", "go"
  agents: string[];             // roster ids, in the roster's order
  state: "pending" | "ok" | "unreadable"; // the latest try; unreadable keeps the windows read before it
  readAt: string | null;        // ISO 8601: when `windows` were read
  windows: LimitWindow[];       // the whole account's first, shortest first; then the scoped ones
  extraUsage: { state: "off" | "available" | "spent"; usedPercent: number | null } | null; // null: not told, as for Codex
};
type LimitWindow = {
  id: string;                   // unique in its account, the same from read to read: "session", "weekly_scoped:fable", "primary"
  seconds: number | null;       // its length, any; null: not told
  scope: { kind: "model" | "surface"; name: string } | null; // null: the whole account
  usedPercent: number;          // 0 to 100, unrounded
  resetsAt: string | null;      // ISO 8601; null: not started, or not told
};
type LimitAgent = {
  agent: string;                // roster id
  state: "account" | "signed-out" | "no-subscription" | "unknown"; // unknown: it could not be asked
  account: string | null;       // an id of `accounts` when `state` is "account"
};
```

- **Age** — a reading is worth something for 30 minutes (`READING_KNOWN_MS`); past that a reader shows
  its numbers as unknown (`readingKnown(account, now)`). The answer does not say it: it depends on the clock.
- **An account** is one e-mail and organisation, as `claude auth status` gives them; for Codex, the e-mail
  `account/read` gives. The same e-mail at both providers is two accounts.
- **A Codex account that is `unreadable`** may hold the last reading its sessions recorded; `readAt` is then the
  record's time, and `email` is `null` if Codex never said who is signed in.
- **`limits.refresh`** starts a round, or joins the one under way, and answers at once.
- **Change notice — `limits.changed`** `{ epoch, revision }`: published when `limits.list` answers
  differently — a round began or ended, an account was read or renamed. It names no account.
- **Privacy** — `email`, and `name` with several accounts, hold an e-mail. The backend writes neither to a
  file, a log or an event; a caller of `limits.list` keeps to the same.

### Model choice

An agent and a model for a start, by difficulty and remaining limits (ARCHITECTURE §3.10). Shapes and guards in
`src/shared/model-choice.ts`; chosen by `src/backend/limits/choose.ts`; the settings kept by
`src/backend/settings/model-settings.ts` and shown by `src/ui/settings/ModelChoice.tsx`.

**`models.choose`** — for other apps:

```ts
type ChooseParams = {
  project?: string;             // a Pomade project id, "__workspace__" for the Workspace project: only
                                // agents it offers are chosen; absent: no such bound
  level?: "low" | "medium" | "high" | "premium"; // absent: medium; not looked at with `model`
  agents?: string[];            // roster ids to choose among, at least one; absent: every signed-in
                                // Claude agent that is not hidden
  model?: string;               // this model and no other: "opus", "opus[1m]", "claude-opus-5-6"
};
type ModelChoice =
  | {
      chosen: true;
      agent: string;            // roster id
      model: string;            // what `claude --model` takes: "haiku", "sonnet", "opus", "fable",
                                // or the named model as given
      account: string;          // an id of `limits.list`
      level: Level | null;      // the level whose model it is; null for a named model
      code: "level"             // the model of the level asked for
          | "fallback"          // of another level: the asked one's is used up on every account
          | "named";            // named by the caller
      band: "room" | "conserve" | "near-floor" | "unknown";
      leftPercent: number | null; // 0 to 100, unrounded: the share left of the tightest limit; null: not known
      reason: string;           // one plain sentence
    }
  | {
      chosen: false;
      code: "used-up"           // no account that may be used has anything left for a model that would do
          | "none-automatic"    // "Allow automatic starts" is off for every account of the candidates
          | "not-signed-in"     // no candidate is signed in to a Claude subscription
          | "not-read-yet"      // who the candidates are signed in as is not known: ask again in a moment
          | "not-in-project"    // the project offers none of the named agents, or no Claude agent at all
          | "codex-unsupported" // only Codex agents were named
          | "unknown-model"     // the named model is of none of the four families
          | "settings-unusable"; // settings.yaml cannot be read
      resetsAt: string | null;  // ISO 8601, with "used-up": the first reset that would allow a start;
                                // null: none is known, and with every other code
      reason: string;
    };
```

- **A refusal is an answer, not an error.** Errors are for a malformed call: `invalid-params`, and
  `not-found` for a named agent that is not in the roster or is an orphan, and for a project Pomade does not have.
- **With `project`** the choice is among the agents `roster.agentsFor` answers for it: a hidden agent is offered by
  none, so it is not chosen even when named. Of several named agents, those outside the project are passed over;
  `not-in-project` is for when none is left. Without `project` a named agent is taken wherever it is connected.
- **It never waits** for a read of the limits: the answer is from what was read last. With `project` it asks Pomade
  which agents that offers. It holds for now; ask
  right before the start.
- **`band`** — how the account stands for that model: `room` lasts through its resets, `conserve` would run
  out before one at the pace so far, `near-floor` has a tenth or less left, `unknown` has no usable reading
  (older than 30 minutes, failed, pending, or its reset has passed since) or none its pace can be told from.
  Accounts rank in that order, then by `leftPercent`.
- **`resetsAt`** — an account is back when all its spent limits for the model are; the earliest of these over
  the accounts and models that were tried.
- **Name a `model`** when your app has its own levels of difficulty, as Crew does, and ask again with the next one after
  `used-up`. `level` follows the Agents app's own table, which no app uses.
- **Named agents** are bound by their account's limits and by its switch "Allow automatic starts", as any other. To
  start an agent whatever its limits, start it without asking.
- **Paid usage past the plan** is never counted on: a spent account is spent.
- **Privacy** — no answer holds an e-mail. `reason` names an account as the user did, else by the
  agent's id. It does not tell the time of the reset: a caller words `resetsAt` itself.

**The settings** — for the app's own frames:

```ts
type ModelSettings = {
  off: string | null;           // why they cannot be changed now
  levels: Record<Level, "haiku" | "sonnet" | "opus" | "fable">;
  automatic: Record<string, boolean>; // by account id, Claude accounts only
  now: Record<Level, ModelChoice>;    // what `models.choose({ level })` answers now
  limits: LimitsAnswer;
};
```

- **`settings.setAccount`** — `name` is one line of at most 24 characters and never an e-mail
  (`invalid-params`); `null` or empty brings the automatic name back. `automatic` for a Codex account is
  `invalid-params`; an account not in `limits.list` is `not-found`.
  A Codex account whose e-mail is not known is another account than the one with it, and keeps its own name.
- **Both changes** answer the settings after the write; `not-ready` with `off`'s words while they cannot be
  made, `io-error` when the file cannot be written.
- **Change notice — `models.changed`** `{ epoch, revision }`: the names, the switches, the map or `off` changed,
  here or by hand in the file, or a Codex account has other models ("The project roster" below). `now` also changes with the limits (`limits.changed`) and the clock.

### The project roster

What another app can start in a project: every agent, its models and their efforts, the account it uses with its
limits, and whether it may be started now. Shapes and the guard `isStartOptions` in `src/shared/start-options.ts`;
built by `src/backend/limits/options.ts`.

**The two calls.** Read `roster.options` to fill a table of what to start on, and ask `models.choose` with `project`,
`model` and perhaps `agents` right before each start. The project roster puts every agent and model to the chooser, so both
say the same of an agent at the same moment.

**`roster.options`** — for other apps:

```ts
type StartOptionsParams = {
  project?: string;             // a Pomade project id, "__workspace__" for the Workspace project;
                                // absent: every agent of the workspace
};
type StartOptions = {
  project: string | null;       // the one asked for
  reading: boolean;             // the limits are being read now
  checkedAt: string | null;     // ISO 8601: when the last round of reads ended; null before the first has
  agents: AgentOption[];        // in the roster's order
  accounts: AccountOption[];    // those the agents above are signed in to, each once
};
type AgentOption = {
  agent: string;                // roster id
  name: string;
  provider: "claude" | "codex";
  account: string | null;       // an id of `accounts`; null: signed in to none, or not known
  blocked: StartBlock | null;   // null: at least one of its models may be started now
  models: ModelOption[] | null; // null: not known; never empty
};
type ModelOption = {
  model: string;                // what the provider's `--model` takes: "opus"
  name: string;                 // for a screen: "Opus"
  efforts: string[] | null;     // what its effort option takes, lightest first; []: none; null: not known
  blocked: StartBlock | null;   // null: the agent may be started on it now
  band: "room" | "conserve" | "near-floor" | "unknown" | null; // as in `models.choose`; null while blocked
  leftPercent: number | null;   // 0 to 100, unrounded: the share left of the tightest limit;
                                // null while blocked, or when not known
};
type StartBlock = {
  code: RefusedCode;            // what `models.choose` refuses with for this agent alone
  resetsAt: string | null;      // ISO 8601, with "used-up": when a start is possible again; null: not known,
                                // and with every other code
  reason: string;               // one plain sentence
};
type AccountOption = {
  id: string;                   // opaque, the same as in `limits.list` and `models.choose`
  provider: "claude" | "codex";
  name: string | null;          // the name the user gave it; null: none
  plan: string | null;          // the provider's word: "max", "team", "go"
  automatic: boolean | null;    // "Allow automatic starts"; null: Codex, which has no such switch, or
                                // settings.yaml cannot be read
  state: "pending" | "ok" | "unreadable"; // the latest read; unreadable keeps the windows read before it
  readAt: string | null;        // ISO 8601: when `windows` were read
  known: boolean;               // `windows` still tell what is used now: read without failure in the last 30 minutes
  windows: LimitWindow[];       // as in "Limits"
};
```

- **An agent that cannot be started stays,** with why: `not-signed-in`, `none-automatic`, `used-up`, `not-read-yet`,
  `codex-unsupported` or `settings-unusable`. An agent of another project is not in the answer.
- **Which agents:** those of `roster.agentsFor` for the project; without one, those of `roster.list`. A hidden agent
  and an orphan are in neither. An agent whose `agent.yaml` cannot be used is there, under its first-sight values.
- **An unknown limit does not block:** `band: "unknown"` may be started, as `models.choose` would.
- **A limit of one model** blocks that model alone. The agent's own `blocked` is set when every model is blocked; with
  `used-up` its `resetsAt` is then the earliest of theirs.
- **Claude Code's models** are the aliases `haiku`, `sonnet`, `opus` and `fable`, each the latest of its family. The
  efforts are those `claude --effort` takes for what the alias stands for with a subscription. An older model
  named in full may take fewer; Claude Code then runs at the highest one it has below.
- **Codex's models** are those its account is offered (`model/list`), under the names `codex --model` takes, the
  hidden ones left out. They are read after the account's limits, once an hour; a failed read keeps the last list.
  They are `null` before the first read and for an agent on no ChatGPT account. Naming one to `models.choose` is `unknown-model`.
- **It never waits** for a read, only for Pomade to say which agents the project offers. "Now" is the limits at this
  moment: the app keeps no hours in which an agent may run.
- **Errors:** `not-found` for a project Pomade does not have, `invalid-params` for a malformed one.
- **When to ask again:** on `roster.changed`, `limits.changed` and `models.changed`. No event of this app tells that a
  project's agents changed, and `known` and `band` also change with the clock.
- **Privacy** — no e-mail in the answer: an account without a given name has only its `id`.

### The sessions contract (git)

`sessions.forRepo` and `sessions.liveIn` follow `pomade-kit/protocol` `agent-sessions` (ARCHITECTURE §5
"The sessions contract"): types and constants imported from the kit; every answer passes the
kit's `checkRepoSessions` / `checkLiveIn` unchanged. Pomade asks them as the caller `pomade`, with a
1.5 s limit (`src/backend/sessions/for-git.ts`).

- **Folders** — the caller's `folder` (absolute, else `invalid-params`) and every recorded folder
  are compared absolute with symlinks resolved; each folder is resolved once and kept 30 s
  (`src/backend/core/real-paths.ts`); one that does not exist stands as it is. Every read that
  matches folders compares this form: `forRepo`, `liveIn` and `find` here, and the attribution
  that gives `RepoSession.project` ("Sessions" above), so a session matches its repo and its
  project however its folder was reached. "At or below" is
  the folder itself or a path inside it — never a sibling sharing its name's start.
- **`forRepo`** — the sessions whose start folder (resolved) is `folder` or inside it, and with
  `branch` (a non-empty string) whose recorded branch is exactly that one; newest `lastActiveAt`
  first. `RepoSession` from the session: `name` and `status` from its record, `live`, `cwd`
  resolved, `branch`, `project` = the first project of its attribution (`null`: the Workspace),
  `startedAt` / `lastActiveAt` from the summary. A session without a start folder, without both
  activity times or without a usable record is left out.
- **`liveIn`** — one `LiveSession` per live entry whose folder is `folder` or inside it: an agent
  tab is `{ sessionId (null before its first prompt), agent: the tab's agentId, cwd, source: "tab",
  job: null, state }`, a tab whose folder is not known yet left out; a running Runner agent run is
  `{ sessionId (null while not known), agent: the run's agent, cwd: the run's cwd, source: "run",
  job: the job's name }` — one per run, beside a tab attached to the same session. Script, git and
  service runs are never listed. `live` is true exactly when a session with a folder is in `sessions`.
- **A session an agent provider runs itself** ("Agent providers" below, `live`) is `{ sessionId, agent:
  the provider's agent, cwd: live.cwd, source: "provider", job: null, state, pids? }`. One that a tab in the answer runs too is the
  tab's. One reported without a `cwd` changes no folder: with `pids` it is in every answer, whatever folder was
  asked, with `cwd: null`, and does not make `live` true — it tells git not to wait for its processes, which
  `pomade-git` finds by itself; without `pids` it is in no answer. From the moment `provider.reportSessions` has answered a report without `live`, the session is
  in no answer, so its provider may merge or remove the folder then.
- **An older Pomade** refuses a whole answer that holds a source it does not know, and goes by its own
  terminals. So on every connection, before it serves, the app calls `power.release`, which only a
  Pomade that knows `provider` serves (nothing is held, so it does nothing); without it the providers'
  sessions are left out and the log says so. To such a Pomade a folder in which only a provider's
  session works is free: Pomade is released before the app whose provider reports `live.cwd`.

### Reads for Runner

`sessions.get`, `sessions.lastMessage` and `sessions.find` (ARCHITECTURE §5), shapes in
`src/shared/sessions.ts`; `src/backend/sessions/for-runner.ts` answers `find`. The `Session`
`get` answers carries `tab` — the agent tab bound to it, or `null` ("Sessions" above).

```ts
type SessionsGetResult = { session: Session };          // "Sessions" above

type SessionsLastMessageResult = {
  message: { text: string; at: string | null } | null;  // the agent's last text answer; null while it has not answered
};

type SessionsFindParams = {
  cwd: string;          // absolute
  startedFrom: string;  // ISO 8601 date and time with a zone (Z or ±hh:mm)
  startedTo: string;
  agent?: string;       // roster id: matches the session's agent ("Sessions" above)
};

type FoundSession = {
  id: string;
  provider: "claude-code" | "codex";
  agent: string;        // roster id: the session's agent ("Sessions" above)
  cwd: string;          // the start folder, absolute, symlinks resolved
  startedAt: string;    // ISO 8601, as the transcript records it
  lastActiveAt: string;
};
type SessionsFindResult = { sessions: FoundSession[] };  // earliest start first
```

- **The agent** — `Session.summary.agent`, `FoundSession.agent` and `find`'s `agent` are the
  session's agent ("Sessions" above): the roster id of the agent whose profile holds the session's
  store — the id Runner launched it as, a re-linked agent's included, never the name of a folder
  its profile was re-linked to. A re-link or its Undo changes it for the agent's sessions at once,
  `sessions.changed` says so.
- `Session` carries `hidden` ("Sessions" above): a hidden session is answered like any other.
- `Session` carries `work` ("Sessions" above): `true` for a work session — one that counts. A
  reader that counts or sums sessions takes only those.
- **`get` and `lastMessage`** — an `id` (a non-empty string) no transcript of which is known is
  `not-found`. `lastMessage` is the summary's `lastAnswer`: the text as the agent wrote it
  (Markdown, line breaks kept), trimmed, capped at 4000 characters (a longer one ends in "…"), from
  the session's latest transcript; `at` is the answer's record time (`null` only when the record
  has none).
- **`find`** — the sessions whose start folder, resolved, is exactly `cwd`, resolved (a folder
  inside it does not match), whose `startedAt` lies between `startedFrom` and `startedTo` compared
  as instants, both ends included, and, with `agent`, whose agent is that one. A session without a
  start folder or both activity times is left out. Ties in `startedAt` go by id. Errors:
  `invalid-params` for a `cwd` that is not absolute, a time that is not ISO 8601 with a zone,
  `startedFrom` after `startedTo`, or an empty `agent`.

### Roster

The agents and their profiles (ARCHITECTURE §3.1, §3.2, §3.5), all shapes in `src/shared/roster.ts`;
`src/backend/roster/` keeps them.

**Agents.** The built-ins `claude` and `codex`; one folder agent per `<workspace>/Agents/<name>/`
holding a `CLAUDE.md` (not `_shared`, nothing with "template" in its name; a folder named `claude`
or `codex` is the built-in) — the same definition the session stores use (`folderAgentNames`,
`src/backend/stores/roots.ts`); and every profile in `agents/`, whose agent may be gone. A folder
whose name cannot name a file (`[A-Za-z0-9][A-Za-z0-9._-]*`, at most 128 characters) is left out
and logged. A folder that is an agent provider's own ("Agent providers" below) is no agent and gets no profile; one
first sight wrote before the claim is removed. Order: `claude`, `codex`, then by id. **Name**: `Claude`, `Codex`, a folder agent's id.

**The profile file** — `<workspace>/Apps/pomade-agents/agents/<id>/agent.yaml`:

```ts
type AgentProfile = {
  id: string;                     // the folder's name; a file whose id differs cannot be used
  provider: "claude" | "codex";   // Pomade's provider names
  kind: "builtin" | "folder";
  configDir: string;              // "~/…" under the home folder; relative: under the workspace; or absolute
  command: string;                // one line: the alias the shell runs
  role?: string;                  // one line, at most ROLE_MAX (200) characters
  tags: string[];                 // absent in the file: []; at most TAGS_MAX (20), each at most TAG_MAX (24) characters
  hidden: boolean;                // absent in the file: false
  modes: { normal?: { enabled: boolean }; "full-autonomy"?: { enabled: boolean } };
};                                // a mode absent from `modes` is not enabled; other mode keys are ignored
```

- Read and written like the session records ("Backend" below): YAML 1.2 core, only changed keys
  rewritten, comments and extra keys kept, a new file linked into place, an unusable one never
  written over.
- **First sight.** An agent with no file gets one, keys in the order above:
  - built-ins: `configDir: ~/.claude` / `~/.codex`, `kind: builtin`
  - folder agents: `configDir: Agents/<name>`, `kind: folder`, `provider: claude`, `role` = the
    first sentence (up to `.`, `!` or `?` before a space or the end) of the first paragraph under
    `## Role` in its `CLAUDE.md`, absent when there is none
  - all: `command` = `.pomade/agents.json` `commands[id]`, else the id; `hidden` = whether its
    `hidden` list names the id; `tags: []`; both modes `enabled: true`
  - A folder some profile already names as its `configDir` is that profile's agent: it gets no
    second profile.
- **An unusable file** (not YAML, not a mapping, a key missing or malformed) is left as it is;
  `roster.agents` reports it (`profile: null`, `problem`), and its agent — when the scan finds it
  — answers `roster.list`, launches and connections from its first-sight values.
- **Orphan**: a `kind: folder` profile whose `configDir` folder does not exist. Kept; left out of
  `roster.list`; `launchSpec` answers `not-found`. A built-in is never an orphan.

**`roster.list`** — Pomade's read (HOST-API §4 "Platform reads of app APIs"); every answer passes
the kit's `checkRosterList` unchanged:

```ts
interface RosterAgent {           // pomade-kit/protocol
  id: string;
  name: string;
  command: string;                // the profile's
  provider: "claude" | "codex";
  configDir?: string;             // the profile's, absolute; absent only when it cannot be resolved (no HOME)
  modes?: { id: string; name: string; args: string[] }[];
}
```

- Every agent that is neither hidden nor an orphan, in roster order.
- `modes` — the enabled ones, in the order `normal`, `full-autonomy`, each with the kit's
  `providerModes` name and arguments: Normal `[]`; Full autonomy `["--dangerously-skip-permissions"]`
  (claude) or `["--dangerously-bypass-approvals-and-sandbox"]` (codex). No mode enabled → `[]`.
- Answered from memory: Pomade's 1.5 s limit is never near. Pomade applies its own
  `.pomade/agents.json` overrides on top.

**`roster.launchSpec`** — the command line for one launch (ARCHITECTURE §3.5):

```ts
type LaunchSpecParams = {
  agent: string;                  // roster id
  mode: string;                   // "normal" | "full-autonomy"
  resume?: string;                // a session id: [A-Za-z0-9][A-Za-z0-9._:-]*, at most 128
  sessionId?: string;             // a UUID: the new session's id; not with resume
  model?: string;                 // as the CLI names it: one word, no leading "-"; trimmed
  effort?: string;                // the same form
  prompt?: string;                // not blank, at most 16384 characters, no NUL
};
type LaunchSpec = {
  command: string;                // the profile's command, as typed
  args: string[];                 // unquoted
  line: string;                   // command + args quoted, one line
  sessionId: string | null;       // the id the launched session will have
  exit: string;                   // what to type to end the agent: "/exit"
};
```

| Params | Claude Code `args` | Codex `args` | `sessionId` |
|---|---|---|---|
| — | `<mode args>` | `<mode args>` | `null` |
| `sessionId` | `<mode args> --session-id <uuid>` | `<mode args>` (Codex cannot pre-assign one) | Claude: the uuid · Codex: `null` (find it with `sessions.find`) |
| `resume` | `<mode args> --resume <id>` | `<mode args> resume <id>` | the resumed id |
| `model` | then `--model <model>` | same | as above |
| `effort` | then `--effort <effort>` | then `-c model_reasoning_effort=<effort>` | as above |
| `prompt` | then `<prompt>` as the last argument — `-- <prompt>` when it starts with `-` | same | as above |

- `<mode args>`: the mode's arguments as `roster.list` gives them. The forms are the CLIs' own
  (`claude --help`, `codex --help`, `codex resume --help`) and Pomade's (`buildAgentCommand`:
  command, mode arguments, the resume arguments, then the model and the effort).
- **`model` and `effort`** are what `agentTabs.launch` takes, checked by the same rule of the kit's and
  never against what the CLI knows. Absent, the agent runs on its own and the answer has no trace of
  them. A named model wins: a model flag in the mode's arguments (`--model`, Codex's `-m` too) is left
  out, and a Claude command's own comes first, so the later one counts. Codex refuses the flag twice:
  a Codex agent whose command names a model is `invalid-params` with a `model`.
- `line`: `command` as is (the alias, never resolved or run here), then each argument: as is when
  it is only `A-Za-z0-9_@%+=:,./-`; ANSI-C quoted `$'…'` when it holds a control character (line
  break, tab, …), with `\`, `'`, `!` and every control character escaped (`\n`, `\t`, `\r`,
  `\xHH`); else in single quotes (`'` written `'\''`). So `line` is one printable line: `/bin/sh -c`
  and `zsh -c` read it back to exactly `args`, and typed into an interactive shell it meets no line
  break, tab completion or history expansion.
- With `resume`, a session whose original is gone gets its files put back from the app's copy before the answer, as in
  `sessions.open`, so the line works; `io-error` when that fails. Pomade's own `agentTabs.resume` does not ask the app: it is
  `not-found` for such a session until one of these two put it back.
- Errors: `invalid-params` for malformed params, `resume` with `sessionId`, an unknown mode or one
  the profile does not enable, a `model` for a Codex command that names one; `not-found` for an agent the roster does not hold, or an orphan. A
  hidden agent gets its spec.

**`roster.projectsFor` · `roster.agentsFor`** — the project ↔ agent connection (pomade:E-030),
read from Pomade on every call (`project.list`, `project.getAgents`), never kept:

- A project's visible agents, as Pomade stores them: roster ids; `["*"]` every agent (also a project
  that never set a list); `[]` none. The Workspace (`"__workspace__"`) offers every agent.
- An agent is connected to a project when the project offers it and it is in `roster.list`.
- `agentsFor({ project })` → `{ agents }`: the connected agents, in roster order. An unknown project
  is `not-found` (Pomade's).
- `projectsFor({ agent })` → `{ projects }`: stable project ids in the Projects panel's order, the
  Workspace not among them. An agent the roster does not hold is `not-found`; a hidden agent or an
  orphan has `[]`.

**`roster.agents`** — every agent for the app's own frames (the Roster tab):

```ts
type RosterEntry = {
  id: string;
  name: string;
  profile: AgentProfile | null;   // null: the file cannot be used (problem), or none yet / no workspace
  problem: string | null;
  orphan: boolean;
  configDir: string | null;       // the profile's, absolute
  model: string | null;           // from the provider's config: settings.json `model` and the level it
  effort: string | null;          // sets for that model (Claude Code, "roster.modelConfig"); config.toml top-level `model`, `model_reasoning_effort` (Codex)
  provider: "claude" | "codex";   // what answers for the agent: its usable profile, else its first-sight
  kind: "builtin" | "folder";     // values — so a file that cannot be used still gives the three
  hidden: boolean;
};
type RosterAgentsAnswer = {
  epoch: string;                  // one backend run
  revision: number;
  agents: RosterEntry[];          // every agent, hidden ones and orphans included, roster order
  profilesOff: string | null;     // why no profiles are kept (no workspace open)
};
```

**`roster.connections`** — every agent's connected projects in one read, for the Roster tab's
**Connected to** (ARCHITECTURE §3.3); read from Pomade on every call like `projectsFor`, never kept:

```ts
type RosterConnectionsAnswer = { connections: { agent: string; projects: string[] }[] };
```

- One entry per agent the roster answers for, in roster order, an orphan and an agent that
  neither a profile nor the scan answers for left out; `projects` are stable project ids in the
  Projects panel's order (the Workspace not among them), the projects whose visible agents list the
  agent or are `["*"]`.
- A hidden agent is answered by the project setting all the same (`projectsFor` answers `[]` for
  it, being the "+" menu's reading); an agent no project offers has `[]`.
- No workspace open: every entry has `[]`.

**The Roster's reading** (`src/ui/roster/useRoster.ts`, shared by the list and the agent's page, which takes `patchProfile` from it): `roster.agents` and
`roster.connections` asked together, and again on `roster.changed` and on `project.created`,
`project.renamed`, `project.removed` and `project.updated`; the agents' counts are `useAgentCounts`
("Agent counts" below). Every card and row reads from these: the order and the hidden section
(`sections`), the model line, **Connected to** (`rankConnected` over the connected projects and the
agent's `ProjectCounts`, `fitCount` for how many names a field's width holds, `src/ui/roster/list/`).
The view (cards or list) is kept in the frame's `localStorage` under `pomade-agents.roster.view`.

**Change notice — `roster.changed`** `{ epoch, revision }`: published whenever `roster.agents`
would answer differently. The roster is small: a frame behind it asks `roster.agents` again, whole.
A profile changed on disk is seen at once (the data folder's watch); agent folders,
`.pomade/agents.json` and the providers' configs are read again every 2 s.

**Creating an agent** (ARCHITECTURE §3.6) — `roster.checkName`, `roster.create`, `roster.checkAlias` and
the `roster.creating` notice; the shapes in `src/shared/roster.ts`, the name rules in
`src/shared/agent-name.ts`, the work in `src/backend/roster/create-agent.ts` and
`src/backend/roster/shell.ts`. Without a workspace (no profiles kept) all three are `not-ready`.

- **The name** is checked in this order; the first problem found answers:

  | `problem` | When |
  |---|---|
  | `empty` | `""` |
  | `leading-dash` | starts with `-` |
  | `characters` | anything but `[a-z0-9-]` |
  | `too-long` | more than 64 characters (`AGENT_NAME_MAX`) |
  | `reserved` | `new` (the New agent route), or holding `template` (the agent scan skips such folders) |
  | `folder` | `<workspace>/Agents/<name>` exists (any entry), or a Create of the name is running |
  | `agent` | the roster holds the id, an agent provider's agent has it or its own folder the name, or a profile of it exists (a built-in; a profile whose folder is elsewhere) |
  | `shell` | a fresh `zsh -ilc` resolves it (`whence -v`): `detail` is zsh's line, `ls is /bin/ls` |
  | `shell-error` | zsh could not be run or gave no answer within 15 s: `detail` says which |

  The first five need only the name; the page applies them as typed and asks `roster.checkName`
  after a 300 ms pause in typing, dropping any answer whose `name` is no longer the one typed.

  ```ts
  type NameVerdict = { name: string; problem: NameProblem | null; detail: string | null };
  ```

- **`roster.create`** runs the steps `CREATE_STEP_IDS` in order and answers when all have run
  (the caller's `apps.call` waits up to 60 s). It checks the name again first: a refused name
  answers `outcome: "refused"` with `refused` set and every step `todo` — nothing is written.

  | Step | What it does |
  |---|---|
  | `folder` | copies `Agents/Claude Agent Template` (symlinks as they are) into a staging folder `Agents/.<name>.creating-from-template` (the scan skips it: "template"); the template must hold a `CLAUDE.md`. With `clone`: only the source's `CLONED_ENTRIES` (below) go into the staging folder |
  | `skills` | in the staging folder's `skills/`, a symlink `../../_shared/skills/<skill>` for every folder (or link to one) in `Agents/_shared/skills/` it lacks; dot-entries skipped |
  | `profile` | writes `agent.yaml` (`id`, `provider: claude`, `kind: folder`, `configDir: Agents/<name>`, `command: <name>`, `role`, `tags`, `hidden: false`, both modes enabled), then renames the staging folder to `Agents/<name>` and reads the roster again |
  | `projects` | per project id, in order: `project.getAgents`; a list holding `"*"` offers every agent already; else `project.setAgents` with the name appended. `skip` with no projects |
  | `alias` | appends `alias <name>='CLAUDE_CONFIG_DIR="<workspace>/Agents/<name>" claude'` to the rc file, on its own line, unless a line of the file is exactly that; creates the file when missing |
  | `verify` | a fresh `zsh -ilc` defines the alias with exactly that command |
  | `open` | `agentTabs.launch({ agentId: <name>, projectId: openIn })`, normal mode, no prompt; `openIn` is the first of `projects` that connected, else `"__workspace__"`. Runs only when `verify` is `done`; otherwise it stays `todo` (the page opens the tab after Check again). A refusal fails the step and keeps the agent |

  - **A clone** (`clone: <id>`) copies of the source's config folder exactly `CLONED_ENTRIES`:
    `CLAUDE.md` and `settings.json` (a file is copied, a link stays a link), every symlink directly in
    `skills/` (an own skill folder stays behind), and `plugins` when it is a symlink. A relative link
    is rewritten to reach the same target from the new folder. Never `projects/`, sessions, memory,
    history, caches, credentials or `.claude.json`. The profile takes the source's `modes`; role and
    tags are the params'. A source that is not a Claude Code folder agent the roster holds, or an
    orphan, fails `folder` (nothing kept).
  - **Outcomes:** `created` (every step `done` or `skip`); `failed` — `folder`, `skills` or
    `profile` failed: the staging folder and the `agent.yaml` this Create wrote are removed, so the
    roster never sees half an agent; `incomplete` — the agent exists and `projects`, `alias` or
    `verify` failed, or `open` failed or did not run (each failure marks its step; the steps after
    it still run).
  - **The rc file** is `$ZDOTDIR/.zshrc`, else `$HOME/.zshrc`, of the backend's own environment;
    every zsh runs with exactly that environment. A workspace path holding `'`, `"`, `$`, `` ` ``
    or `\` cannot go into the alias line: the `alias` step fails.
  - Params: `clone` absent, or a roster id of at most 256 characters; `name` a text of at most 256 characters; `role` one line of at most `ROLE_MAX` (200);
    `tags` at most `TAGS_MAX` (20) one-line tags of at most `TAG_MAX` (24), trimmed, each once; `projects` at most 200 project ids; `createId`
    the caller's id, at most 128 characters. Else `invalid-params`.

  ```ts
  type CreateStep = { id: CreateStepId; state: "todo" | "run" | "done" | "skip" | "fail"; detail: string | null };
  type CreateAgentResult = {
    createId: string; name: string;
    outcome: "created" | "incomplete" | "failed" | "refused";
    steps: CreateStep[];             // CREATE_STEP_IDS order
    refused: NameVerdict | null;     // set for "refused"
    folder: string;                  // <workspace>/Agents/<name>, absolute
    aliasLine: string;               // the line the rc file gets
    rcFile: string | null;           // absolute; null when neither ZDOTDIR nor HOME is set
    openIn: string;                  // the first tab's project id: first connected, else "__workspace__"
    tabId: string | null;            // the tab `open` opened; null when it did not run or failed
  };
  ```

- **`roster.creating`** `{ createId, steps }` — published, unqualified, each time a step of a
  Create starts or ends; the page shows the steps ticking from it and takes the final ones from
  `roster.create`'s answer.
- **`roster.checkAlias({ agent })`** → `AliasCheck` `{ ok, aliasLine, rcFile, detail }`: whether a
  fresh zsh defines `agent` as the alias of its config folder; never writes. `not-found` for an id
  that is not a folder agent the roster holds (or is an orphan). The page's **Check again**.

**`roster.updateProfile`** — the edit of an agent's role line, tags, modes and hidden mark in its `agent.yaml`:

```ts
type RosterUpdateProfileParams = { agent: string; role?: string | null; tags?: string[]; modes?: Partial<Record<ModeId, boolean>>; hidden?: boolean };
type RosterUpdateProfileResult = { profile: AgentProfile };   // as written
```

- Each key present is set; `role: null` removes the role line; a key absent is left alone, and so is
  every other key of the file (comments and extra keys included) — the rewrite rules of "Backend"
  below. At least one of `role`, `tags`, `modes` and `hidden` is required.
- `hidden`: `true` leaves the agent out of `roster.list` (so out of Pomade's "+" menu and launches),
  `false` offers it again; anything but a boolean is `invalid-params`.
- `modes`: one or more of `normal`, `full-autonomy` mapped to `true` / `false`; each sets
  `modes.<id>.enabled`, the other modes are left alone. Normal is always on: `normal: false` is
  `invalid-params`. A mode switched off leaves `roster.list` and `roster.launchSpec` refuses it
  (`invalid-params`, "the agent's Full autonomy mode is not enabled").
- `role`: one line, at most `ROLE_MAX` (200) characters, trimmed, not blank. `tags`: at most
  `TAGS_MAX` (20), each one line of at most `TAG_MAX` (24) characters, trimmed, none repeated.
  Anything else is `invalid-params`. The limits are `src/shared/roster.ts`'s, one set for
  `roster.create`, this call and every field that edits a role line or tags: a card, the agent's
  page and New agent stop at them.
- An agent the roster found whose first-sight file is not written yet gets it first. Errors:
  `not-ready` (no workspace is open, so no profiles are kept); `not-found` (no such agent, or an
  orphan); `io-error` (the file cannot be used — it is never written over — or cannot be written).
- The change is in the file when the call answers; `roster.changed` follows from the data folder's
  watch.

**Orphans: `roster.unclaimedFolders`, `roster.relink`, `roster.removeOrphan`** (ARCHITECTURE §3.2) —
`src/backend/roster/roster.ts`:

```ts
type UnclaimedFolder = { name: string; configDir: string };   // configDir: "Agents/<name>"
type UnclaimedFoldersAnswer = { folders: UnclaimedFolder[] };
type RosterRelinkParams = { agent: string; folder: string };  // folder: an unclaimed folder's name
type RelinkUndo = { agent: string; agentText: string; folder: string; profileText: string | null };
type RosterRelinkResult = { profile: AgentProfile; undo: RelinkUndo };
type RemoveOrphanParams = { agent: string };
type RemoveOrphanResult = { agent: string };
```

- **An unclaimed agent folder** is a folder agent (`Agents/<name>` with a `CLAUDE.md`, not a
  built-in, a name that can name a profile) that no profile has made its own: no profile but its
  own names it as `configDir`, and its own profile is absent or still exactly what first sight
  writes for it (id, provider, kind, `configDir`, command, role, tags, hidden, the modes switched
  on). A folder renamed outside the app gets that first-sight profile within a tick, so it is
  unclaimed until someone edits it. `roster.unclaimedFolders` answers them in name order, read on
  each call; none without a workspace.
- **`roster.relink`** points the orphan's profile at the folder (`configDir: Agents/<folder>`,
  every other key kept), then removes the folder's own first-sight profile, and reads the roster
  again before it answers: the agent is in `roster.list` again under its id, and the folder's
  sessions are its sessions ("A session's agent", "Sessions" above). `undo` holds the
  agent's profile and the removed one as their files held them (`profileText: null`: none). Errors: `not-ready`
  (no workspace); `not-found` (no such agent); `invalid-params` (the agent is not an orphan, or the
  folder is not unclaimed); `io-error` (a file cannot be written or removed).
- **`roster.undoRelink`** takes a re-link back from its `undo`: the agent's profile, then the
  folder's, written back byte for byte (new, or over a file of other text), the roster read again —
  both files and `roster.agents` as before the re-link, the folder's sessions its own agent's again. Errors:
  `not-ready`; `invalid-params` (the agent has no usable profile or no longer
  names the folder — taken back already, or changed since; a text over `PROFILE_TEXT_MAX` (65 536)
  or not a usable profile of its id, in which case the re-link stands); `io-error`.
- **`roster.removeOrphan`** deletes the orphan's `agents/<id>/agent.yaml` and that folder when
  nothing else is left in it — never an agent folder — and reads the roster again before it
  answers. Errors as `roster.relink`; a profile already gone is no error, an agent no longer an
  orphan is `invalid-params`.

**`roster.permissions`** — what an agent's provider config grants, for its page's Permissions tab:

```ts
type AgentPermissions = {
  provider: "claude" | "codex";
  file: string;            // absolute: Claude Code's settings.json (<configDir>/settings.json), Codex's config.toml
  exists: boolean;         // false: every list below is empty
  problem: string | null;  // why the file cannot be read
  defaultMode: string | null; // Claude Code: permissions.defaultMode · Codex: approval_policy
  sandbox: string | null;     // Codex: sandbox_mode · Claude Code: null
  allow: string[]; ask: string[]; deny: string[];   // Claude Code: permissions.allow / ask / deny · Codex: []
  mcp: { name: string; type: string | null }[];     // by name; type: stdio, http, sse…
  plugins: string[];       // Claude Code: the enabledPlugins set to true, by name · Codex: []
};
```

- Claude Code MCP servers are the top-level `mcpServers` of `.claude.json`: `<configDir>/.claude.json`
  for a folder agent, `~/.claude.json` for the built-in `claude`. Codex's are the `[mcp_servers.<name>]`
  tables of `config.toml`. A server's type is its `type`, else `stdio` when it has a `command`
  (`http` for a Codex one with a `url`).
- Read on each call, nothing cached; an unreadable `.claude.json` is no servers. `not-found` for an
  agent the roster does not hold and for an orphan.

**`roster.memory`** — the project memory a Claude Code agent keeps, for its page's Memory tab:

```ts
type AgentMemory = { folders: { folder: string; files: { name: string; path: string }[] }[] };
```

- One entry per `<configDir>/projects/<folder>/memory/` holding at least one Markdown file (a
  symlink to one counts), by `folder`; `files`: `MEMORY.md` first, then by name; `path` absolute.
  Codex has none: `{ folders: [] }`. `not-found` as `roster.permissions`.
- `folder` is the project's folder with every character but letters and digits written as `-`
  (`claudeFolderName`); the page names the folder after the workspace project whose folder (under
  the workspace as Pomade names it, or resolved) encodes to it, and shows the folder's own name for
  the rest.

**`roster.modelConfig`** / **`roster.setModel`** — an agent's default model and effort, for its
page's Model & modes tab. The provider's config is their one truth (ARCHITECTURE §3.2):

```ts
type AgentModelConfig = {
  provider: "claude" | "codex";
  file: string;            // absolute: <configDir>/settings.json (Claude Code) · <configDir>/config.toml (Codex)
  exists: boolean;
  problem: string | null;  // why the file cannot be used: unreadable, not valid JSON, not a JSON object
  model: string | null;    // settings.json model · config.toml model; null: the provider's default
  effort: string | null;   // the level settings.json sets for `model` (below) · config.toml model_reasoning_effort; null: none
  writable: boolean;       // Claude Code with a file that is absent or a JSON object
};
type RosterSetModelParams = { agent: string; model?: string | null; effort?: string | null };
```

- **Which level a Claude Code `settings.json` sets** (`claude-effort.ts`): Claude Code keeps effort per
  model, as the `effortLevel` of the model's entry in `modelSettings`.
  - An entry counts for the default model under its full name (`claude-opus-5-6`), or under the family
    alias (`opus`) when the alias stands for that model; a `[1m]` ending or a release date makes no
    difference. The full name's entry wins when it sets a level.
  - An alias stands for the version in `CLAUDE_ALIASES` (`src/shared/model-choices.ts`), or for a newer
    one of its family that the file has an entry for.
  - Without a level there, the top-level `effortLevel` applies to models older than Opus 5.5, Sonnet 5.5,
    Haiku 5.5 and Fable 5.2 (`OWN_EFFORT_SINCE`); not to newer ones, nor to a name that is no
    `claude-<family>-<version>`.
  - No default model, or a value that is not one of `EFFORT_LEVELS`: `effort` is `null`.
- `roster.setModel` writes Claude Code's `settings.json` only: `model` sets the key `model`, `null`
  removes it (the provider's default applies). `effort` is for the default model — the new one when the
  call gives both: a level is written into the full name's entry if the file has one, else the
  alias's, else a new entry under the name `model` holds, without `[1m]`; `null` removes `effortLevel` from every entry that counts, with the
  objects this empties. The top-level `effortLevel` is neither written nor removed.
- Only that text changes — every other key and entry, the key order, the indentation, the spacing and the
  trailing newline stay byte for byte (`json-keys.ts`); a new key goes after the last one, laid out like
  it. A missing file is created holding just what is set. A symlinked file is written through and stays a
  symlink.
- `model`: a model name (`[A-Za-z0-9][A-Za-z0-9._:@/[\]-]*`, at most 128); `effort`: one of
  `EFFORT_LEVELS` (`low`, `medium`, `high`, `xhigh`); at least one is required. The page offers
  `CLAUDE_MODEL_CHOICES` (`fable`, `opus`, `sonnet`, `haiku`) and the file's own model when it names another
  (`src/shared/model-choices.ts`).
- Writes to one file run one at a time, each from the file as it is on disk then. The roster is read
  again before the call answers, so `roster.changed` carries the new `model` / `effort` of
  `roster.agents`.
- Errors: `not-ready` (no workspace is open — the built-ins are read-only then); `not-found` as
  `roster.permissions`; `invalid-params` (a Codex agent: read-only here; an `effort` level with no default model);
  `io-error` (a file that cannot be used, or an `effort` where `modelSettings` or an entry that counts is not
  an object — never written over —, or a file that cannot be written). `roster.modelConfig` reads on each
  call, nothing cached; `not-found` as `roster.permissions`.

Adding a method: its name in the manifest's `api` and in `API_METHODS`, its shapes in
`src/shared/`, its handler in `src/backend/interfaces/api.ts`.

### Session of a tab

`sessions.ofTab` — the session bound to an agent tab, by the tab's lasting id (`POMADE_TAB_ID` in
its terminal); what the `pomade-agents` command asks for its default target. Answered from the
agent tabs Pomade lists ("Bound tabs" above).

```ts
type SessionsOfTabParams = { tabId: string };
type SessionsOfTabResult = {
  agentTab: boolean;        // Pomade lists an agent tab with this id; false: a plain terminal's tab, or one that is gone
  session: Session | null;  // the session the tab names; null: no agent tab, the agent not prompted yet,
                            // or its transcript not read yet
};
```

An empty or non-string `tabId` is `invalid-params`.

### Agent providers

An **agent provider** is an app that runs agents, as Crew does. It tells this app who its agent is and
which sessions are its own. The two calls, their shapes, limits and checks are `pomade-kit/protocol`'s
(`ProviderAgent`, `ProviderSession`; the kit's README "Agent providers"); what the app says of them is in
`src/shared/providers.ts`; `src/backend/sessions/reports.ts` keeps them.

```ts
type SessionReport = {                // Session.reported
  app: string;                        // the provider's app id
  agent: string | null;               // its agent's id; null while it has reported none
  member: string;                     // who is at work: the same over that one's sessions
  role: { id; label; labelMany };     // the provider's own: "Crewmate", "Crewmates"
  task: { id; label; title?; closed } | null;
  group: string | null;               // the Pomade group it was reported for; null: a project (attribution)
  startedBy: string | null;           // the session that started it; null: unknown, or the user
  page: AppPage | null;               // the kit's: { tab } or { screen } of the provider's app
};

type ReportedAgent = {                // provider.agents, by app id
  app: string;
  agent: ProviderAgent;               // { id, name, role, icon, settings?, folder? }, the kit's
  present: boolean;                   // reported in this launch of Pomade: the provider's app is there
  idTaken: boolean;                   // the roster has an agent of the same id since
};
```

**When to report.** A provider reports its agent and its sessions when it starts, **and again at every
`pomade-agents:provider.ready`**. The backend publishes that event (payload `{}`) each time it has begun
to serve its API: at its start, a restart within one launch of Pomade included, and on every new
connection. A provider that starts first gets `app-absent` until then, and an event is not replayed, so
neither alone is enough. Afterwards it reports a session whenever its facts change. A repeated report
costs next to nothing: no file is written, no revision moves, no event goes out.

- **Whose report it is** is the broker's caller. A session belongs to the provider that reported it
  first; another provider's report of it is refused. In `refused` with the kit's own refusals: a
  session id that cannot name a file (`[A-Za-z0-9][A-Za-z0-9._-]*`), and one whose file cannot be used
  or written. The other sessions of the call are kept. A whole call is refused with `invalid-params`
  when it is malformed, `not-ready` when no workspace is open.
- **A report is the whole of a session's facts** and replaces the one before; `own.usage` alone is
  merged by quarter of an hour. Unknown projects, groups, accounts and agents are kept as told.
- **`live`** — the provider runs the session now, in a process of its own: a third source of live state
  beside tabs and Runner's runs (`src/backend/sessions/provider-live.ts`). A tab bound to the same
  session wins over it, and it wins over a run.
  - **In effect by the answer**, both ways: it is taken before anything of the call is written, in the
    order the calls came, however slow a file is. A session this app cannot write (`refused` with the
    file's problem) is live all the same, and ends the same way. A refused session of another provider never is.
  - **In memory only.** The report file does not say that the session runs. After a restart of this app,
    and after any break in its connection to Pomade, no provider's session is live until its provider
    reports again, at `provider.ready`.
  - **A provider that is gone runs nothing.** `app.backend { app, state: "stopped" }` ends its sessions at
    once. A Pomade that knows the source `provider` ("The sessions contract (git)" above) also sends it, and nobody listening
    ends nothing there. For a Pomade that does not send it: while nobody listens to `provider.ready` (Pomade tells that of an
    app's own events), the sessions of a provider that has not reported for 60 s end. Silence alone ends
    nothing, so **a provider stays subscribed to `provider.ready` for as long as it runs**. With two
    providers on such a Pomade, the sessions of one that is gone stay live while the other listens.
- **The agent's id** may not be one the roster has (hidden agents and orphans included) or another
  provider's: `invalid-params`. The New agent page refuses a reported id as it does a roster agent's
  (`roster.checkName`: `agent`). An agent folder made by hand under a reported id is an agent of the
  roster all the same: `idTaken` is then `true`, the log says so, and the provider's next report of
  that id is refused. A reported agent is in no other read: not in `roster.list`, `roster.agents` or
  any "+" menu.
- **The agent's `folder`** — a folder under `Agents/`, by name, that is the provider's own
  (`src/backend/roster/claims.ts`). By the answer it is no agent of the roster: not in `roster.list`,
  `roster.agents` or `roster.unclaimedFolders`, and no new agent can have its name. It needs no `CLAUDE.md`
  and need not exist yet. Transcripts in it are read like a folder agent's; their `summary.agent` is the
  provider's agent's id and their `startedByApp` its app, reported or not. The claim is kept with the agent, so
  it holds while the provider is not there, until it reports its agent without the folder. The report is
  refused whole, `invalid-params` with `"folder" cannot be taken: …`, for
  - an agent the user set up: its `agent.yaml` is not the one first sight wrote or cannot be used, another
    agent's names the folder, or the user's shell knows its command (asked once, when the folder is first claimed; a
    shell that does not answer is `not-ready`);
  - a folder another provider has, the built-ins' names, `_shared`, templates, and a name that differs from
    the folder's only in upper and lower case.

  A profile that names the folder later, written by hand, takes it back: the agent is in the roster, the log says so.
- **`present`** — the app cannot ask Pomade which apps there are, so a report of the agent in this
  launch (`host.info`'s `startId`) is the sign. It holds over a restart of the backend, and is
  `false` after a new launch until the provider reports. What is known of the agent and its sessions stays.
- **`provider.changed`** — published with `{ epoch, revision }` whenever `provider.agents` answers otherwise,
  `present` included.
- **A session with a transcript** joins its report: `Session.reported`. `summary.agent` stays the
  agent that ran it — the provider's own for a transcript in its `folder` — so it counts once, for that agent. A report that comes before the transcript is
  kept and joins when the transcript appears.
- **A session with `own`** (no transcript) is accepted and kept with its usage, and **appears nowhere yet**:
  no read lists it or counts what it spent. Should a transcript of it appear, or be there already, the session
  is the transcript's, once: `own` is not read, its usage neither.
- **Place** — "Attribution" above, `reported`.
- **The task** — when it is first reported closed, its session becomes Done if it is Active, On
  hold or Finished and the user did not set its kind to Yours. When it is reported open again, the session becomes Active if that closing made it Done and
  its status has not changed since. The same report again moves nothing. The record's `closedTask`
  holds which closing was followed, so this holds over a restart, and for a session whose record
  comes later than the report. Event C goes out as for any status change, with one exception: a task
  that was closed already in the first report that named it, for whichever session (the report file's
  `closedBefore`). That is old work a provider tells of late, and no app should act on it. So a provider reports a session
  while its task is open.
- **The chain** — `startedBy` may name a session no provider reported or one the app does not know.
  `startedByChain(session, get)` walks it up; a loop ends it. A session's id changes after `/clear` or a
  resume while its `member` stays, so `startedBy` may name an earlier session of the same member. The
  detail panel links to the session named, and lists under a session what every session of its member
  started (`src/ui/sessions/reported-model.ts`). A session with no `page` is a normal one.
- **The page** — a session whose report names one opens there, in place of Open tab / Resume: the Sessions tab
  calls `host.apps.open(reported.app, reported.page)`, which Pomade serves only to a visible frame. The
  action is named after the role ("Open first mate"; `roleInText` in `src/ui/core/role-text.ts` keeps a first word like
  "QA"). When Pomade refuses, the toast says so in plain words — `app-absent`, `not-found`, `unknown-method`
  (a Pomade without the call) — with Pomade's own on hover. `sessions.open` does not resume such a session.
- **A session for a group** (a `group` and no `task`) is offered no Move to project, in the panel or the row
  menu; `sessions.moveToProject` itself refuses nothing. Its panel shows **Days active**: the days of the user's
  calendar on which it spent anything, from `sessions.usageByDay` (`daysSpent`).
- **The link to another session** in the detail panel selects it when the list holds it, else opens it in the
  second tab ("A link to a session" above).
- **Reported texts are another app's data.** Show them as text, the icon only as an image (`<img>` with a
  data URL): `ProviderIcon` (`src/ui/core/`), which writes the icon's `currentColor` as the colour of the
  text it stands in, since an image takes none from the page.
- **On the Roster** the agent of every present provider has a card and a row (ARCHITECTURE §3.3). Its numbers
  are "Agent counts" `providers`; the card says that small background calls aren't counted, and nothing of the
  rest being complete. With `settings` it has a Settings button: `apps.open(app, settings)`.

### Agent counts

`sessions.agentCounts` — each agent's counts over work sessions ("Sessions" above), for the
Roster's frames (ARCHITECTURE §3.3, §3.4); shapes and the counting (`agentCounts`) in
`src/shared/work-sessions.ts`. The windows are the caller's: the rule knows none.

```ts
type AgentCountsParams = {
  weekFrom: string;      // ISO 8601 with a zone: `week` counts the work sessions active, and the ~$ spent, from then on
  projectsFrom: string;  // ISO 8601 with a zone: `ProjectCounts.sessions` counts those active from then on
  timeZone?: string;     // IANA name, the user's: whose days `ProviderCounts.week.days` counts; without it `providers` is []
};

type AgentCountsAnswer = {
  epoch: string;         // the sessions' epoch and revision the counts are of ("Change notice" above)
  revision: number;
  indexing: boolean;     // the first walk of the stores is still running: the counts are partial
  agents: AgentCounts[]; // every agent with a work session, a provider's own among them; one missing has none
  providers: ProviderCounts[]; // every provider with a session the app lists, by app id, present or not
  withSessions: string[]; // every agent with a session of any status, Skip/Failed included, by id
};

type AgentCounts = {
  agent: string;                                      // roster id: the sessions' agent ("Sessions" above)
  lastActiveAt: string | null;                        // its latest work session's last activity
  week: { sessions: number; costUsd: number | null }; // work sessions active in the week; the ~$ of its work
                                                      // sessions' and their sub-agents' turns in the week,
                                                      // null when none has a price
  projects: ProjectCounts[];                          // every project it has a work session in, ever
};

type ProjectCounts = {
  project: string;       // stable project id; "__workspace__" for the Workspace bucket
  sessions: number;      // its work sessions in the project active in the window
  lastAt: string | null; // the last activity of its latest work session in the project, ever
};

type ProviderCounts = {  // the part of those same sessions that is one agent provider's (Session.startedByApp)
  app: string;           // the provider's app id
  lastActiveAt: string | null;
  agents: string[];      // the agents that ran its work sessions, ever: most sessions first, then by id
  week: { sessions: number; costUsd: number | null; days: number };
  roles: RoleCounts[];   // every role of a session of any status, ever, by the role's first session
};

type RoleCounts = {
  id: string; label: string; labelMany: string;       // the provider's own, as in its latest session
  group: boolean;        // its first session was reported for a group, not for a task or a project
  week: { sessions: number; costUsd: number | null };
};
```

- **Active in a window:** a session's last activity — its `lastActiveAt`, else its `startedAt` —
  at or after the window's start. A session with neither is in no window, and leaves times `null`.
- **The week's ~$** is of the turns that ran from `weekFrom` on, whatever else their sessions spent
  before, sub-agents' turns included, and of the money Claude Code's own total has beyond turns ("Usage by day" below). A session idle since before the week whose sub-agents spent in it adds to
  the ~$ and not to `sessions`, so `{ sessions: 0, costUsd: 3 }` is possible; the quarter of an hour `weekFrom` falls in counts whole. Turns on a model the price table
  lacks are left out of the sum, as are turns the transcript gives no time for ("Usage by day" below).
- **Projects** are the session's `attribution.projects` (`[]`: the Workspace bucket), so a
  session follows Move to project; a shared-folder session counts in each of its projects, and
  once in `week`. `projects` is ordered by `sessions`, most first, then by `lastAt`, latest first.
- **A provider's sessions are in both lists:** in `agents` under the agent that ran them, and in
  `providers`. A sum over everything is over `agents` alone.
- **A provider's week** is counted as an agent's; the roles' weeks add up to it, but for sessions
  of its own folder it has not reported, which have no role. `days` are the distinct
  days of `timeZone` from `weekFrom` on when its work sessions or their sub-agents spent anything, a
  model without a price and money beyond turns included; a day with a prompt alone is none.
- **Roles keep their order** whatever the week holds, so a colour given by place stays. A role with nothing in the
  week is there with `{ sessions: 0, costUsd: null }`.
- **Kept current:** the answer names the sessions' `{ epoch, revision }`; a frame asks again when
  `sessions.changed` is past them, and when its windows change. `useAgentCounts`
  (`src/ui/roster/useAgentCounts.ts`) does both; `rosterWindows` (`agent-counts-model.ts`) gives
  the Roster's windows — the local calendar week from Monday 00:00, and the last 90 days from 00:00
  local — the same all day, and the user's time zone.
- Errors: `invalid-params` when either time is missing or not ISO 8601 with a zone, or `timeZone` names no time zone.

### Usage by day

`sessions.usageByDay` — what named sessions spent on each calendar day, and the days they were
active; shapes in `src/shared/usage-by-day.ts`, the reckoning in `src/backend/stores/timeline.ts`.

```ts
type UsageByDayParams = {
  ids: string[];         // session ids, at least one
  timeZone: string;      // IANA name: whose calendar the days are of — the user's,
                         // `Intl.DateTimeFormat().resolvedOptions().timeZone`
};

type UsageByDayAnswer = { sessions: SessionUsage[] };  // in the order asked, each id once

type SessionUsage = {
  id: string;
  total: Spent;          // the summary's `tokens` and `costUsd`
  days: (Spent & { date: string /* YYYY-MM-DD */ })[]; // every day it was active or its sub-agents spent, earliest first
  undated: Spent | null; // what the transcript gives no time for; null: nothing
};

type Spent = {
  tokens: { input; output; cacheRead; cacheWrite };    // as in SessionSummary
  costUsd: number | null;                              // null when any of these ran on a model without a price
};
```

- **The days and `undated` sum to `total`,** tokens and ~$. A day with a turn on a model without a
  price has `costUsd: null`, and so has `total`; the other days keep theirs.
- **Sub-agents** are in every sum, on the day each turn ran; the answer does not tell them apart.
- **Active** on a day: the session's own transcript has a record of that day. A day with no turn has zero tokens, and `costUsd: 0` unless money beyond turns falls on it.
- **Money beyond turns:** what Claude Code's own total has above the turns ("Sessions" above) is in `costUsd` of the day of the
  latest time before its record, with no tokens; in `undated` when no time comes before it.
- **When a turn was spent:** Claude Code — the time of the first record of its API message; Codex —
  the time of the `token_count` record whose totals grew. A record without a usable time counts at the
  latest time before it in the transcript; with none before it, it is `undated`.
- An id no transcript is known of is left out of the answer. Ask again when `sessions.changed` says
  sessions changed; `sessions.list` carries no days.
- Errors: `invalid-params` when `ids` is empty or holds no session ids, or `timeZone` names no time zone.

### Numbers

`sessions.numbers` — what the sessions cost and took in a period, beside the period before; shapes in `src/shared/numbers.ts`, how it comes about in
[analysis "Numbers"](modules/analysis/numbers.md).

```ts
type NumbersParams = {
  period: "this-week" | "last-week" | "30-days" | "all"; // weeks from Monday; 30 days: today and the 29 before
  timeZone: string;                    // IANA name: the user's
  project?: string;                    // a project's id, or "__workspace__" for the sessions of none; absent: every session
};
type Cost = {
  tokens: TokenTotals;
  costUsd: number | null;              // of the tokens that have a price; null: none of them has
  unpricedTokens: TokenTotals;         // those that have none: with any, the true cost is above costUsd
};
type Numbers = Cost & {
  workMs: number;                      // the time agents worked: in each session, its own or any of its sub-agents
  subAgentsMs: number;                 // the part of it in which only sub-agents did
  messages: number; words: number;     // what the user wrote
  sessions: number;                    // those in which any of this happened
  uncounted: number;                   // those of them with their cost only
};
type NumbersAnswer = {
  epoch: string; revision: number; indexing: boolean;           // as in SessionsAnswer
  period: { from: string | null; to: string };                  // ISO 8601, `to` not included; from null: all
  total: Numbers;
  before: { from: string; to: string; total: Numbers } | null;  // null for `all`
  undated: Numbers | null;                                      // no time is known for it: in `total` of `all` only
  split: "project" | "kind";                                    // "kind" when `project` was asked for
  weeks: { monday: string; inPeriod: "whole" | "part" | "none"; parts: (Numbers & { key: string })[] }[]; // key: a project's id or a SessionKind
  projects: (Numbers & { project: string })[];                  // [] when `project` was asked for
  expensive: (Numbers & { id: string; whole: Spent; standsOut: StandsOut[] })[]; // at most ten
  leftOut: { sessions: number; costUsd: number | null };        // of `total`, in Done–skip/Failed sessions
  models: (Cost & { model: string | null; sessions: number })[]; // null: money beyond turns
  agents: (Numbers & { agent: string })[];
  tools: { name: string; calls: number; failed: number; ms: number }[]; // the sub-agents' too
  uncounted: { waiting: number; failed: number; withoutCopy: number; behind: number };
};
type StandsOut =
  | { what: "sub-agents"; share: number; costUsd: number; count: number | null }
  | { what: "model"; model: string; share: number; costUsd: number }
  | { what: "tests" | "tools"; ms: number; workMs: number }
  | { what: "compactions"; count: number }
  | { what: "messages"; count: number; usual: number };         // the user's; usual: in the middle one of their sessions lately
```

- **Every session counts,** of any kind and status, so the sums are above those of the Sessions table, which leaves Done-skip/Failed out: `leftOut` is that part. Sessions that are not
  watched are left out, as everywhere.
- **Each part falls on its day:** cost and tokens as in "Usage by day", work time as it went, a message when it was written. So a session has a part in each
  period in which something happened in it.
- **`before`** has the same length: this week so far beside last week up to the same day and time, 30 days up to now beside the 30 days before
  up to the same time. Between the two lies the rest of that last day or week.
- **They add up:** `projects` and `agents` sum to `total` in all but `undated`. A session in a folder several projects share is in the first project's
  row only; asked for by `project`, each of these projects has it.
- **New and cached:** the UI shows tokens as `1.2M (884M)`: `input + output + cacheWrite`, and in brackets `cacheRead`. No answer sums the four.
- **Lists** begin with the most expensive; `models` without a price with the most new tokens; `tools` with the longest. A session counts in each of the `models` it ran on.
- **`weeks`** are the last twelve calendar weeks, this one included; for `all` every week since the first in which something happened. Empty ones are there too. Each has all of its
  week, whatever the period, and `inPeriod` says how much of it the period takes; this week is `whole` when all of it so far is in. So they add up to `total` only for `all`.
- **`standsOut`** is of the whole session (`whole`), the most telling first. The rules are in [analysis "Numbers"](modules/analysis/numbers.md#what-stands-out).
- **`uncounted`:** work, words and tools come from the facts ("Analysis" below), which are counted in the background from the copies. `waiting` — not counted yet:
  `analysis.changed` is published as they are counted; `failed` — the copy cannot be read; `withoutCopy` — of the kind Test, or no copies are kept; `behind` — counted, but the session went on since its copy, which is made hourly.
- **Errors:** `invalid-params` — an unknown `period`, no such `timeZone`, an empty `project`. A project without sessions, or that does not exist, has zeros.

### Skills

The skill folders and the skills catalog (ARCHITECTURE §3.4, §3.8), all shapes in
`src/shared/skills.ts`; `src/backend/settings/` keeps the folder list, `src/backend/roster/skills-catalog.ts`
reads the catalog, `src/backend/roster/skill-links.ts` makes and takes away links. The agent
page's Skills tab and **Add skill** read `skills.catalog` and switch links with `skills.link` /
`skills.unlink`; the Settings page (`src/ui/settings/`) reads it and changes the list.

**The folder list** — `settings.yaml`'s `skillFolders` ("Backend" below): workspace-relative POSIX
folders, each read with its subfolders. No key (or no file): `Agents/_shared/skills`,
`Knowledge/_skills` (`DEFAULT_SKILL_FOLDERS`); `[]` is no folders.

```ts
type SkillFolder = {
  path: string;                   // as listed
  state: "ok" | "missing";        // missing: no folder at the path
  skills: number;                 // the skills it holds, at any depth
  nested: boolean;                // some sit in a subfolder ("and its subfolders")
  links: number;                  // agents' skills/ links whose target lies in it
  agents: string[];               // whose links those are, roster order
};
type CatalogSkill = {
  name: string;                   // SKILL.md frontmatter `name`, else the folder's name
  folder: string;                 // the listed folder holding it
  path: string;                   // the skill's folder, workspace-relative
  description: string | null;     // SKILL.md frontmatter `description`
  agents: string[];               // agents whose skills/ links point at it, roster order
};
type AgentSkillEntry = {
  name: string;                   // the entry's name in skills/
  kind: "link" | "own";           // a symlink (on/off) or a real folder (the agent's own)
  target: string | null;          // a link's target, absolute, as the link names it; null: own
  targetPath: string | null;      // the target, symlinks resolved: workspace-relative inside it, else absolute; null: own, broken
  broken: boolean;                // nothing at the target
  folder: string | null;          // the listed folder the target lies in; null: own, or not listed
  listed: boolean;                // folder !== null
  targetFolder: string | null;    // the target's parent, as targetPath is written: where a link into a folder no longer listed groups
  description: string | null;     // SKILL.md frontmatter `description` of the own skill or the link's target; null: none, broken
};
type AgentSkills = { agent: string; dir: string; entries: AgentSkillEntry[] };   // dir: <config folder>/skills, absolute; entries by name
type SkillsCatalog = {
  epoch: string;                  // one backend run
  revision: number;               // counts changes of the folder list and the links made or taken away here
  folders: SkillFolder[];         // the list's order
  skills: CatalogSkill[];         // by folder, then path
  agents: AgentSkills[];          // every Claude Code agent that is not an orphan, roster order (built-in claude: ~/.claude/skills)
  foldersOff: string | null;      // why the list cannot be changed now; null while it can
};
type SetSkillFoldersResult = { ok: true; catalog: SkillsCatalog } | { ok: false; folder: string; reason: string };
type SkillLinkParams = { agent: string; name: string; target: string };   // target: workspace-relative or absolute
type SkillUnlinkParams = { agent: string; name: string };
type SkillLinkResult = { ok: true; target: string; catalog: SkillsCatalog } | { ok: false; reason: string };
                                  // target: absolute — the link made, or the one taken away (what Undo links again)
```

- **A skill** is a folder holding `SKILL.md`, at any depth of a listed folder (at most 8 deep);
  its own subfolders are not searched. Folders starting with `.` and `node_modules` are skipped;
  a symlinked folder is followed once (by real path). A skill reached through two listed
  folders belongs to the first.
- **Links** are matched by real path: a link points at a skill when both resolve to the same
  folder, and into a listed folder when its target resolves inside it — a broken one when the
  path it names lies inside it. Only folders and symlinks in `skills/` are entries; names
  starting with `.` are skipped. Codex has no `skills/`.
- **Read on request.** Every `skills.catalog` walks the listed folders and the agents' `skills/`
  folders anew: a skill or a link added or removed on disk shows on the next read. The frames
  read again on `skills.changed` and when the tab comes back into view.
- **`settings.setSkillFolders({ folders })`** replaces the whole list (Add, Remove and their Undo
  are each one call) and answers the catalog it makes. A folder is refused — nothing written,
  `{ ok: false, folder, reason }` — when it is the workspace itself, outside it (`..`, an
  absolute path elsewhere), `.pomade`, listed twice, inside a listed folder or around one; a
  folder new to the list also when it is not a folder now, or leads outside the workspace by
  its real path. An absolute path inside the workspace is taken workspace-relative. A folder
  already listed may be missing. `not-ready` with `foldersOff`'s words while the list cannot be
  changed; `io-error` when the file cannot be written. Removing a folder never touches a link.
- **`foldersOff`**: no workspace open, the app data folder unreadable, or `settings.yaml`
  unusable (not YAML, not a mapping, a malformed `adoptedAt` or `skillFolders`) — then the
  catalog reads the default folders and the file is never written over.

- **`skills.link({ agent, name, target })`** makes `<agent's skills/>/<name>` a symlink to
  `target`; **`skills.unlink({ agent, name })`** takes that symlink away. Both answer the catalog
  after the write. The rules (`skill-links.ts`): the write is only ever a direct child of the
  agent's own `skills/` — `name` is one path segment, not starting with `.`, at most 255
  characters; a `skills/` that is a symlink or not a folder is refused; a missing `skills/` is
  made by `link` (its parent must exist). Only symlinks: `unlink` refuses a real folder (an own
  skill) or a file, and never follows a link, so its target is untouched; `link` never replaces
  an entry. **The link's form:** relative to `skills/` when both it and the target lie in the
  workspace as Pomade names it (`../../_shared/skills/grill-me`, as the template's), else
  absolute (`~/.claude/skills/grill-me` → `<workspace>/Agents/_shared/skills/grill-me`). A
  refusal is `{ ok: false, reason }` with nothing written; `not-found` for an agent that is not
  a Claude Code agent of the roster (Codex, an orphan); `not-ready` without a workspace;
  `io-error` when the disk refuses.

**Change notice — `skills.changed`** `{ epoch, revision }`: published whenever the folder list
(or `foldersOff`) changes — through the app or by hand in `settings.yaml` — and after every link
`skills.link` / `skills.unlink` makes or takes away, so every open frame reads again. A link made
or removed by hand on disk is not announced: it shows on the next read.

### Session settings

The settings behind the sessions (`src/shared/session-settings.ts`), for the Settings page.

```ts
type SessionSettings = {
  off: string | null;                 // why none of it can be changed now; the archive is off then
  indexing: boolean;                  // the first walk of the transcripts still runs: every number may grow
  watch: "all" | "workspace";
  sessions: { all: number; workspace: number };   // how many sessions each choice lists, those hidden as empty left out
  folders: TranscriptFolder[];        // Claude Code's own, the folder agents' as one row, Codex's own, then the added ones as added
  archive: ArchiveState;
};
type TranscriptFolder = {
  path: string;                       // absolute; the folder agents' row: <workspace>/Agents/*/projects
  shown: string;                      // workspace-relative, from ~, or absolute: "~/.claude/projects"
  provider: "claude-code" | "codex";
  source: "agent" | "added";          // agent: always read; added: can be taken off
  agents: number;                     // how many agents' folders the row stands for; 0 for an added one
  found: boolean;                     // it is there now
  sessions: number;                   // the listed sessions read from it: those that leave the list with it
};
type ArchiveState = {
  on: boolean;
  afterDays: number;                  // 3
  oldEnough: number;                  // sessions old enough now, their originals still there; on or off
  archived: number;                   // sessions whose originals the app removed on this Mac and that are still away
  freedBytes: number;                 // what those took
  left: { id: string; reason: LeftReason; detail: string }[];   // those of oldEnough the last round left, with one plain sentence
  waiting: string | null;             // why nothing is archived now although it is on
};
type LeftReason = "in-use" | "recent" | "two-places" | "not-copied" | "copy-unreadable" | "not-in-copy" | "differs" | "unfamiliar" | "changed" | "not-removed";
type AddTranscriptFolderResult = { ok: true; path: string; settings: SessionSettings } | { ok: false; reason: string };
```

- **`settings.setWatch`** — "workspace" lists the sessions whose start folder, symlinks resolved, is the workspace or below it, and any
  that an agent tab holds, that runs now or that has a `crashedAt`. The others leave `sessions.list` (as removed) and every other read; a session with no start folder recorded is one of them.
- **`settings.addTranscriptFolder`** — `folder` is absolute, from `~`, or workspace-relative. A refusal writes nothing: "It is not the path of a
  folder.", "There is no such folder.", "It is not a folder.", "The app may not read it.", "There are no transcripts of Claude Code or
  Codex in it.", "Its transcripts are in its folder projects: add that one." (or `sessions`), "It holds transcripts of both Claude Code and Codex: add the
  folder of each.", "It is read already, as <folder>.", "It is inside <folder>, which is read already.", "It holds <folder>, which is
  read already.", "It is where the app keeps its own copies.", "It holds the app’s own copies of transcripts.". Its sessions join the list as they are read.
- **`settings.removeTranscriptFolder`** — `path` as `TranscriptFolder.path` has it; `not-found` when it is no added folder. Nothing on
  disk changes; its sessions leave the list.
- **`settings.setArchive`** — the first round starts at once when nothing is in the way (`waiting`), then every hour. The numbers follow with the event.
- All of them: `invalid-params` for a malformed call, `not-ready` with `off`'s words, `io-error` when the file cannot be written.
- **Change notice — `sessionSettings.changed`** `{ epoch, revision }`: a setting changed, through the app or by hand in the file, or a round
  of the archive did something. The counts move with the sessions: ask again on `sessions.changed` too.

### The knowledge graph's folder

Where the knowledge graph is (`src/shared/graph-settings.ts`). The graph's files and what is written into them: [the knowledge graph](KNOWLEDGE-GRAPH.md).

```ts
type GraphSettings = {
  off: string | null;                          // why the folder cannot be changed now
  folder: { path: string; shown: string } | null;   // absolute; workspace-relative, from ~, or absolute. null: settings.yaml names none that can be used
  usual: boolean;                              // none is named: Knowledge/02-Graphs/Test
  state: "ready" | "new" | "refused";          // new: no graph yet, the first thing written starts it
  problem: string | null;                      // why it is refused
  signals: number; entities: number; links: number;  // 0 when refused; entities: sessions included
};
type SetGraphFolderResult = { ok: true; settings: GraphSettings } | { ok: false; reason: string };
```

- **`settings.graph`** — reads the graph's files again when they changed. Nothing in the folder is changed, unless a write of the app's own was cut short there: that one is finished.
- **`settings.setGraphFolder`** — `folder` is absolute, from `~`, or workspace-relative; `null` takes the key out of the file. The folder is checked first ("Which folder is a graph"
  there); a refusal writes nothing. No graph is moved or copied, and no folder is made.
- `invalid-params` for a malformed call, `not-ready` with `off`'s words, `io-error` when the file cannot be written.
- **Change notice:** `graph.changed` ("Looking through the knowledge graph" below), also when the settings name another folder.

### Looking through the knowledge graph

What was added lately, what is known of something, and one node with its neighbours (`src/shared/graph-page.ts`, which has every shape). Nothing in the folder is
changed by it, but for a write of the app's own that was cut short there.

```ts
type GraphSeen = {                             // in every answer: the graph it is about
  folder: { path: string; shown: string } | null; state: "ready" | "new" | "refused"; problem: string | null;
  signals: number; entities: number; links: number;
};
type SignalRow = {
  id: string; type: string; text: string; status: string;   // active, superseded (replaced), disputed (marked as wrong)
  quote: string | null;
  why: string | null; refused: string[]; once: boolean;     // the reason; what was turned down; said for one occasion only
  date: string | null; dateFrom: "said" | "session" | null; // its own, else the day its session began
  projects: { id: string; name: string; inGraph: boolean }[] | null;  // []: everywhere; null: not known; not in the graph: the name Pomade shows, else the id
  projectsFrom: "signal" | "session" | "about" | null;      // about: a project or an app it is about
  session: { id: string; name: string; date: string | null; agent: string | null; inApp: boolean } | null;  // the first; inApp: it can be opened
  sessionCount: number;
  topics: { id: string; name: string; type: string }[];     // what it is about, then what else takes part
  contradicts: boolean;                                     // a contradiction with another signal is open
};
```

| Method | Params → answer, beside `GraphSeen` |
|---|---|
| `graph.lately` | `{ by?, group?, orphans?, after?, limit? }` → `{ by, total, topics, topicsTotal, next, startedOver, databaseProblem }` and, as `by` says, one of the three below |
| … without `by` | `by: null, pieces`: one list of the signals added or changed last. `limit` 50, at most 200. `group`: only those of one group of `by: "project"`. Each is a `SignalRow` with `outcome` and `change` |
| … `by: "project"` | `projects`: of each `project` (`{ id, name }`, `"everywhere"`, or `null`: not known), `group` (what the parameter `group` takes), its newest 20 `pieces`, as above, and `more`. `limit` 10 groups, at most 50 |
| … `by: "session"` | `sessions`: of each `session`, `addedAt`, at most 100 `signals` in the order they came in, each a `SignalRow` with `outcome`, and `more`. `limit` 10, at most 50 |
| `graph.search` | `{ text?, topic?, session?, sessionName?, outcome?, project?, types?, from?, to?, undated?, replaced?, disputed?, orphans?, order?, by?, after?, limit? }` → `{ topic, topics, topicsTotal, sessions, sessionsTotal, items, total, groups, leftOut, choices, databaseProblem, next, startedOver }`. `limit` 50, at most 200. An item is a `SignalRow` with `outcome`, `change`, `matches` (ranges in `text` and `quote`) and `group` |
| `graph.node` | `{ id, limit? }` → `{ node, neighbours, databaseProblem }`. `limit` 12 of each group, at most 50 |

- **Missing is `null`:** a quote, a reason, a date, a project; a node that is gone; the signal a link names (`evidence: { id, there: false }`). A graph that is new or refused gives empty lists.
- **A session's day** is its node's `date`, else when the app knows it began, else the day at the end of its name, `(quizlab, 2026-12-20)`.
- **`outcome`:** what became of the find: `{ verdict: "new" \| "repeat" \| "replaces" \| "contradicts", target }`, `null` when the app's database does not know it.
- **`change`:** the last thing known to have happened to a signal, `{ what, at, atFrom, session, by }`. `what`: `added`; `repeated`, another find added its proof; `replaced`, `by` another signal; `marked` as wrong by
  the user. `session`: whose find did it, `null` for a mark; it need not be the row's `session`, the first one. `outcome` is that of the same find.
- **When it was:** `atFrom: "app"`: `at` is the time the app wrote it. A graph holds no times, so of what the app did not write itself only the session's day is known: `atFrom: "session"`, a day, and the change was made
  then or later. Neither: both `null`. Not told as a change, for nobody knows when it was: the settling of a contradiction, and that both sides hold. A mark that was taken back leaves no trace.
- **Lately:** newest first by these times, a day before its hours; what has none comes last. Of the same time, what stands later in the file comes first. By project, a signal is in the group of each project it holds for, and
  the groups go by their newest one. By session, a session goes by when the app added its finds, else by its day.
- **`text`:** every word must match, in the text, the reason, what was refused, the quote or the names of the topics, by its stem; the last one also as the beginning of a word. No sign has a meaning. The id of a signal gives that signal,
  whatever its status and the filters below. The id, name or other name of a topic gives all its signals first and is told in `topic`; `topics` are up to 8 that may be meant, a person as any other, each with how many `signals` it has beside the disputed ones.
- **`topic`:** only what is linked to that entity; a session's id: what comes from it.
- **`session`, `sessionName`:** only what comes from the session of that id; from any session with that text in its name, the one rows show, case ignored. That is also what a session only repeated, added proof to, and what
  was put together of signals from it. With both, both hold. `sessions` names those meant: `{ id, name, date, agent, inApp, signals }`, the newest first, at most 20, `sessionsTotal` in all; `signals`: how many come from it,
  replaced ones too and disputed ones not, whatever else is asked for. None meant: an empty answer. A session is found when the graph has it, also when the app does not know it.
- **`outcome`** (`new`, `repeat`, `replaces`, `contradicts`): only signals of which a find had that verdict: with `session` or `sessionName` a find of those sessions, else of any. It need not be the row's `outcome`, which is
  that of the last change. These are the numbers of the Merge step of a session: finds, so several that repeat one signal are one row, and a signal replaced or disputed since is in `leftOut` until it is asked for. Without the app's database nothing is found.
- **A session read once more** gives what its last reading found, the one `analysis.results` tells as `shown`; what only an earlier one found is left out by `session`, `sessionName` and `outcome`, and still found by `topic`.
  A reading that wrote into another graph does not take the place of the one before it here.
- **All of them together:** each param narrows what the others leave, `text` too. The id of a signal in `text` finds it only within the sessions and the outcome asked for.
- **Filters:** `project` an id as rows and `choices` have it, `types`, `from` and `to` (days, both included), `undated`: only those without a date. Replaced and disputed signals only with `replaced` and `disputed`, and with `disputed: "only"` no others. One that was replaced and then marked as wrong counts as disputed here; `leftOut` counts those left out, and
  with a period those without a date.
- **`orphans`:** only what is linked to nothing: signals with no link but to sessions they come from (every signal of a graph is `about` something, so such a one is about its own session), and
  entities with no link at all, sessions left out. The entities are the `topics` of the answer, `topicsTotal` of them; they come first, over as many pages as it takes. A `text` is looked for in their names. An entity has no
  project, type or date, so with `project`, `types`, `from`, `to`, `undated`, `disputed: "only"`, `topic`, `session`, `sessionName`, `outcome` or `group` only signals are found.
- **Order of a search:** the topic the text names, then the best match, then the newest: by `date`, or with `order: "changed"` by `change`, as lately.
- **A search in groups:** with `by` (`project`, `session`) the items of a group stand together and the group with the first result comes first; the pages go through the items. `groups` tells those of this page:
  `{ group, session, project, items }`, `items` on all pages. By session, that is the row's `session`, the first one, which with `session` may be another than the one asked for. A signal that holds for several projects is in each; `total` counts it once.
- **Pages:** `next` is passed as `after`. When the list is another one by then, its first page comes again with `startedOver`.
- **A signal's neighbours:** `linked` (signals: `replaces`, `contradicts`, `replaced`, `supports`, `supported`; `bothHold`), `topics` (`rels`), and `alike`: signals that hold and share a topic, the most alike
  first, with `likeness` (0 to 1) and the topics `shared`. **An entity's:** `topics` and `latest`, its newest signals that hold; how many it has is `node.signals`, and `node.types` by type without the disputed ones. Each group says in `more` how many there was
  no room for. `links`: every link among them all, once.
- **The app's database** gives outcomes, `addedAt` and `mark` (the user's note). While it cannot be used they are `null`, and `databaseProblem` says why.
- **Change notice — `graph.changed`** `{ epoch, revision }`: the graph's files changed, by the app or any other program, or the settings name another folder. What the database gives changes with `analysis.changed`.
- **Errors:** `invalid-params`, also for an `after` that is no `next`.

### The map of the graph

The whole graph as areas, dots and links (`src/shared/graph-map.ts`, which has every shape, the columns of the rows and the guards; how places are found and
kept: [the map](modules/analysis/map.md)). The backend holds the map, a page asks for what comes into view.

| Method | Params → answer |
|---|---|
| `graph.map` | → `GraphSeen` and `{ map, numbers, kinds, rels, areas, bounds, ties, user, orphans, tooLarge, hidden, hiddenKinds, pieces, settings }`. `map`: the mark; `null` when the graph has no pieces or is refused |
| `graph.mapTiles` | `{ map, level, tiles }`: `level` 0 to 6, at most 64 `[x, y]` → `{ tiles }`: the dots of each as rows, each with the dot of the level above it goes into |
| `graph.mapTopics` | `{ map, areas }`: at most 128 → `{ topics }`: of each area the things that stand in it, the most linked first |
| `graph.mapLinks` | `{ map, x0, y0, x1, y1 }` → `{ links, more, sessions }`: the links of the pieces near by, at most 5,000, and the sessions there |
| `graph.mapAround` | `{ map, id }` or `{ map, node }` → `{ around }`: what is linked to a node, and what is linked to that. A thing with 50 pieces or more is not gone through |
| `graph.mapNames` · `mapPlaces` | `{ map, nodes }`: at most 500 · 20,000 numbers → `{ names }` · `{ places }` |
| `graph.mapSpots` | `{ map, ids }`: at most 200, such as what `graph.search` found → `{ spots }`: the number, place and area of each, whether it is an orphan, and what hides it |
| `graph.mapCard` | `{ map, id }`, `{ map, node }` or `{ map, area }` → `{ card }`: of a thing, a piece or *General* |
| `graph.mapLink` | `{ map, link }` → `{ link }`: its two ends, the session and day it is from, which piece told it, why |
| `graph.mapTie` | `{ map, a, b }`: two areas, or `a: "user"` → `{ tie }`: how many pieces they share, and the newest |
| `settings.graphMap` | → `{ off, problem, look, hidden, hiddenKinds, user, orphans }` |
| `settings.setGraphMap` | `{ look?, hide?, show?, hideKinds?, showKinds?, user?, orphans? }` → the settings after |

- **The mark** stands for the graph, what is hidden and the day. Everything asked with another mark than that of the map held is answered `{ stale: true }`; then `graph.map` is asked again. The same mark is the same map to the last digit,
  also after a restart. An older map answers until a newer one was asked for.
- **Numbers:** rows name nodes by number. While `numbers` stays the same, so does the number of every node.
- **Rows** are one text: Float32, little-endian, base64 (`rowsIn`, `rowsText`).
- **Areas** are things with 30 pieces or more (0.2% of all if that is more), fewer when much is hidden, 8 at the least; never sessions or people. `linked` counts the pieces that belong to one, `standing` those that stand in it. What belongs to no
  area is in *General*, the last one, whose `node`, `id` and `kind` are `null`.
- **Hidden** are single nodes, by id, and whole kinds, for later things too. A node hidden by its kind is shown by showing the kind. The user's own node has a switch of its own (`user`); naming it in `hide` or `show` sets that.
- **`tooLarge`:** the largest thing that is linked to a third of the pieces or more, from 100 pieces on. The page may offer to hide it.
- **Change notice — `graphMap.changed`** `{ epoch, revision }`: these settings changed, through the app or by hand in the file. The map changes with `graph.changed` too.
- **Errors:** `invalid-params`; `not-ready` — the settings cannot be written now; `io-error`.

### Analysis

`analysis.facts` and `analysis.text` — a session's numbers and its conversation prepared for reading, made by rules from the app's copy of it
(`src/shared/analysis.ts`; how: [analysis](modules/analysis/index.md)).

```ts
type PreparedTextParams = {
  id: string;
  stream?: "knowledge" | "language" | "work"; // which entries, and how detailed the times; absent: knowledge
  from?: number;                              // the last line read before: `through` of that answer
};
type PreparedText = {
  id: string; provider: SessionProvider; stream: Stream;
  rules: number;                              // which rules made it: another number may give another text
  through: number;                            // the transcript's whole lines
  copiedAt: string;
  pieces: Piece[];
};
type Piece = {
  number: number;                             // from 1
  read: boolean;                              // all of it comes up to `from`, or is a fork's copy of its parent
  from: number; through: number;              // lines of the transcript
  tokens: number;                             // estimated; under 100,000 in truth
  cut: "end" | "context" | "turn" | "entry" | "text"; // what ends it
  text: string;
};
```

- **The text:** `== YYYY-MM-DD (UTC) ==` where a day begins, then an entry per line: `L<line> HH:MM WHO: text` (`work`: `HH:MM:SS`, and `[after 5 min]`,
  `[took 12 s]`). `L` is the entry's line in the transcript. Further lines of an entry begin with a space, so no text can pass for an entry. WHO:

| Begins | Entry |
|---|---|
| `USER`, `USER (…)` | the user's message; in brackets how it came: `while the agent worked`, `answers the dialog`, `comments on an artifact`, `runs a command`, `runs in the shell`, `takes a suggested message` |
| `USER refused:`, `USER stopped the agent` | a refusal, with `and said:` and their words; an interruption |
| `APP <name>` | a text an app or a script wrote in the user's place |
| `AGENT`, `AGENT (asks in a dialog)`, `AGENT (its plan)`, `AGENT (while working)` | replies; a remark between tools |
| `AGENT did:` | tools |
| `SUB-AGENT "<name>" reports:`, `SUB-AGENT "<name>":`, `SESSION "<name>":` | a report; a message |
| `FAILED <what>:`, `SYSTEM:` | a failure; Claude Code's or Codex's own words |
| `CONTEXT COMPACTED`, `CONTEXT CLEARED by the user`, `CONTEXT of an earlier conversation` | a compaction with its errors and fixes; `/clear`; the summary of a conversation that is not here |

- **Parts of a message:** typed words have no label; `[pasted]`, `[chosen]` (from what was offered), `[as said at L12]` and `[like L12, changed]` (an agent said it at
  that line) stand before the others. `(not certain: …)` after WHO: the author is a guess, with the reason. `<hidden: kind>` stands for a secret.
- **The same transcript gives the same text.** One that grew gives, with `from`, the pieces up to there as they were, and new ones; only a secret recognised later
  may be hidden in the old ones too.
- **`SessionFacts`**: `rules`, `transcript` (`sha256`, `lines`, `copiedAt`), `startedAt`, `endedAt`, `time` (`spanMs`, `workedMs`, `waitedForUserMs`, `waitedForEventsMs`,
  `dialogMs`, `subAgentsMs`, `testsMs`, `toolsMs`), `tokens`, `costUsd`, `models`, `turns` (each with its line, who set it off, times, tools, tokens and ~$),
  `activity` (by the quarter of an hour: work time, the user's messages and words, the tools, the sub-agents' too), `tools`, `testRuns`, `subAgents`, `compactions`,
  `clears`, `refusals`, `interruptions`, `failures`, `loaded` (what was put into the context, in estimated tokens), `user` (messages, words typed, words
  pasted, answers, comments). Tokens, ~$ and times are the summary's when the copy is as new as the transcript.
  A sub-agent: `{ id, name, task, models, startedAt, endedAt, workedMs, tools, toolsFailed, tests: { runs, failed, ms }, failed, tokens, costUsd }`; `task`: the first 600 characters of what it was told, secrets hidden, `null` when not known; `failed`: it ended in an error.
- **Errors:** `not-found` — no such session; `not-ready` — it has no copy, or a damaged one, or no workspace is open; `invalid-params` — also a `from` past the last line.

**Analysis database** — `<workspace>/Apps/pomade-agents/analysis.sqlite`, SQLite, 0600, kept out of git by a line in the folder's `.gitignore`. `application_id` `0x506f6d41`,
`user_version` the version of its tables (`src/backend/analysis/schema.ts`), 3; a file of version 1 or 2 is brought to it when it is opened: `session_facts` (a row per session: columns for sums, `details` the `SessionFacts`),
`language_finds`, `language_words` (the user's own words that were read, per piece, day and script), `documents` (each version of a document with its text), `suggestions` (`project` NULL: everywhere; `state` as its steps leave it), `suggestion_steps` (what the user did with each, with its time, and when it was taken back), `notes` (weak signs for the next runs; `about`: the suggestion that was not followed, `suggestion`: what was made of it), `sightings` (each time a note was seen, and proof added to a suggestion), `looked_sessions` (which sessions of a project the stream `work` covers, one a line), `meta` (`since`), `progress` (per source and stream: the last line read, state, attempts, the last failure),
`pieces`, `runs` (`agents` and `models` as it was started with, NULL: the settings'), `run_sources`, `work` (a step given to an agent; `batch`: the first work of those given together, `tokens`: its size, `model`: what its agent was), `finds` (every find of the knowledge stream with what became of it), `marks` (what the user found wrong). Only the backend writes it. A file that is
damaged, another program's or of a newer version is never written.

### Analysis runs

How agents get the work of the analysis and hand in what they found, and what there is to see of it (`src/shared/analysis-runs.ts`, which has every shape; how it works, and the
JSON of each step: [runs](modules/analysis/runs.md)).

| Method | Params → answer |
|---|---|
| `analysis.start` | `{ limit?, sources?, streams?, options?, models?, agents?, session?, tabId? }` → `{ run, streams, limit, waiting, left, options, skillNotes }`. `options`: what the steps are told, with what the settings added. `left` (`{ stream, why }[]`): the streams that cannot run now, as when the graph is refused; the others run. It is an error only when a stream was named, or none can. `limit`: absent, the setting `sessionsPerRun`, or as many as are named when those are more, and for `work` 100. It is 1–100, or `"all"`: all that wait when the run begins. The stream `work` without `optimiseFor` in `options` gets the setting `aim`. `sources` (`{ kind: "session" \| "document" \| "project", id }`): only these, due or not. `models` (by step) and `agents`, for this run: absent, those of the settings |
| `analysis.next` | `{ run, waitMs? }` → `{ assignments, out, then }`: all that can be given now. An assignment is for one sub-agent: `{ works, stream, step, skill, skillPath, model, task }`; `works`: `{ work, stream, step, source, piece }[]`, in the order to do them; `skillPath`: the `SKILL.md` to follow, absolute; `model`: `sonnet`, `opus`, `haiku` or `null`; `task`: all that the sub-agent is told. `out`: what agents have now, `{ works, step, since }[]`. `then`: `do`, `wait` (until a work comes to its end), `again` (at once), `end`. `waitMs`, 20,000 at most: wait so long for a change when there is nothing to give; the answer to a change is `again` |
| `analysis.work` | `{ work }` → `{ assignment, options, material, files }`; `assignment`: the work, as in `works` above. `not-ready` for a merge while an earlier one of its batch is not handed in |
| `analysis.handIn` | `{ work, result, skill? }` → `{ ok: true, told, already? }`, `{ ok: false, problems }` (nothing kept, the work is still the agent's) or `{ ok: false, gone }` (it is not) |
| `analysis.fail` · `analysis.end` | `{ works, reason }` → `{ works: { work, gaveUp, final }[] }`; `gaveUp`: false when it was handed in or stopped before, and stays so; `final`: not tried again by itself · `{ run }` → what came of the run (`RunEnded`), for one who tells the user; of `work`: the titles of `suggestions`, how many new `notes`, and `added`, `{ suggestions, notes }`: how many of before got more proof |
| `analysis.ask` · `analysis.retry` | `{ sources, streams? }` → `{ sources: { source, asked, why, left? }[] }`; `why`: nothing is to be done for it; `left`: the streams that were not asked while others were, each with its `why` |
| `analysis.list` | `{ states?, kinds?, limit? }` → `{ totals, lastRun, running, next, items, since, skillNotes }`. `kinds`: only sources of these kinds (`session`, `document`, `project`), in the totals too, and only runs that read them. `next`: `{ sessions, work }`, when Runner starts each, ISO 8601, `null` when it is off. An item: a source with its `state` (`running`, `failed`, `waiting`, `analysed`, `skipped`), `title`, `project`, `spent`, `goesOn` (a run has done some of it and gives out its next step, so it is `waiting` for a moment only) and per stream the state, step, piece, reason, attempts and counts. A run: also `failedSources`, in how many of its sources a step failed, and of a run of `work` `gave`, `{ suggestions, notes, added }`. `notes` of an item: how many notes have a proof from the session; absent: none. 200 items, at most 5000; `totals` count all |
| `analysis.results` | a source → `{ item, facts, readings, shown, knowledge, language, suggestions, steps }`: all that came of it, and each go at a step with its times, skill, tokens and `model` (`null`: not known); the time (`ms`) and tokens of works that one agent did together are shared by their sizes. `readings`: `{ stream, number, askedAt, pieces, begunAt, endedAt, skills, models, graphs }[]`, one for each time it was read from its beginning; a find of `knowledge` or `language` names its `reading`. `shown`: by stream, the reading whose finds hold now: the last one of which a piece is done. A find of `knowledge` has `why` (or `null`), `refused` (a list) and `once`, as the review left them, and `graph`, what the graph has of it now, `{ recurrence, status, other, open }` or `null`; `other`: `{ id, text }` of the signal it replaced or contradicts; `open`: the user has not said yet which of the two holds |
| `analysis.glance` | a source → `{ item, gave, failedAt, left, since, next }`, for one line about it, without its finds. `item`: as in `analysis.list`, `null` when it was not read and does not wait. `gave`: `{ pieces, language, suggestions, notes }`, of the readings `shown`. `failedAt`: when a step of it failed last. `left`: the streams that cannot run now, as in `analysis.start`. `next`: when Runner starts the next run over sessions |
| `analysis.mark` | `{ kind: "knowledge" \| "language" \| "signal", id, wrong, note? }` → `{ mark, signal, status }`; `status`: the signal's in the graph now |
| `analysis.contradictions` · `analysis.settle` | → `{ pairs }`, both sides still active and not said both to hold · `{ holds, gives }`: the second is replaced; or `{ both: [id, id], undo? }`: both hold and stay as they are → `{ wrote }` |
| `analysis.job` | `{ write? }` → `{ text, path, state }`; `state`: `shown`, `written`, `there` (a file of that name stays as it is), `no-runner` |

- **The skills in the workspace** — `Knowledge/_skills/apps/pomade-agents/<name>/`, a copy of each `skills/analysis-*` of the build, made at the backend's start (`src/backend/skills/placed-skills.ts`).
  `.placed.json` in it: `{ version, files: { <path>: <sha256> } }`, as it was put there. Only a copy that still matches it is replaced, and not by an older version; anything else stays.
  `skillNotes`: sentences for the user on what stayed or could not be placed. Without `Knowledge` nothing is made and `skillPath` is in the installed app ([skills](modules/analysis/skills.md)).
- **Change notice — `analysis.changed`** `{ epoch, revision }`: `list`, `results`, `glance`, `schedule` or `suggestions` answers differently.
- **Errors:** `not-found` — no such run, work, find or signal; `not-ready` — not now: a run that is over, a graph another tool is writing, no workspace; `invalid-params`; `io-error` — the
  database or the graph cannot be used.
- **`spent`** (`{ tokens, costUsd }`, tokens by kind as in `SessionSummary`) is `null` when it is not known: of a step while its run goes on, or when its agent did several works; of a run when its leader is not known.

### Starting an analysis

A run now, by Runner's schedule, and once more over what was read (`src/shared/analysis-starting.ts`; how: [runs](modules/analysis/runs.md#starting-a-run)). Errors as above.

| Method | Params → answer |
|---|---|
| `analysis.run` | `{ what?, sources?, limit?, again?, aim?, agent? }` → `{ lead, launch, sources, left }`. Starts an agent that leads a run, with no tab ([leads](modules/analysis/leads.md)). `lead`: its session in the app's keeper. `what`: `sessions` (absent) or `work`. `limit`: as in `analysis.start`, for this run only. At most 100 `sources`. `again`: the `sources` from their beginning. `launch`: what was started, `{ agentId, mode, model?, prompt }`; `model`: the leader's, for a Claude agent. `sources`: what became of each, as in `analysis.ask`. `left`: the streams that cannot run now, as in `analysis.start`. `not-ready` with the reason: a run is on, an agent is about to begin one, nothing waits, or Pomade is older than 0.6.0 |
| `analysis.leads` | → `{ leads: LeadTold[] }`: the agents that lead a run now, and of each `what` the app's last one that ended |
| `analysis.stop` | `{ lead }` → as `analysis.leads`. Ends one of the app's own; what it handed in stays, and the next run takes the rest. `not-found`: it has ended, or is Runner's |
| `analysis.again` | `{ sources, streams? }` → as `analysis.ask`: read from the beginning in the next run; a document whole, as it is now; a project, in the stream `work`, with all its sessions |
| `analysis.schedule` | → `{ noRunner, sessions, sessionsPerRun, work, aim, models, agents, off }`. `noRunner`: why there is no schedule, or `null`. `sessions`, `work`: `{ path, exists, problem, on, schedule, words, next, agent, mode }` as the job's file says. `sessionsPerRun`: how many sources a run takes, sessions and documents alike, 1–100 or `"all"`. `models`: `{ lead, extract, review, merge, language, suggest }`, each `sonnet`, `opus` or `haiku`. `agents`: how many sub-agents a run has at a time, 1–10. `off`: why these settings cannot be changed or are not taken, or `null` |
| `analysis.setSchedule` | `{ what, on?, schedule?, sessionsPerRun?, aim?, models?, agents? }` → as `analysis.schedule`. `sessionsPerRun` (1–100 or `"all"`) with `sessions`, `aim` (`speed`, `effort`, `tokens`) with `work`. `models` (those that change) and `agents` with either. `not-ready`: no Runner, or a file that cannot be used |

- **`LeadTold`** (`src/shared/analysis-leads.ts`), told anew with `analysis.changed`:

  ```ts
  type LeadTold = {
    lead: string;               // its session in the keeper of `app`: what tabs.openAttached opens while it goes on
    app: string;                // "pomade-agents", or "pomade-runner" for one that a schedule started
    what: "sessions" | "work";
    run: number | null;         // the run it leads; null: it has begun none
    session: string | null;     // the agent's own session; null while not known
    sources: SourceRef[];       // what its run took; before there is one, what it was started for by name
    startedAt: string;
    waitsSince: string | null;  // since when it waits for the user; null: it does not
    ended: { at: string; state: "done" | "failed" | "stopped-by-you"; reason: string | null } | null;  // reason: why it failed
  };
  ```
- **`schedule`:** the `schedule:` of a Runner job as JSON, in the format of `pomade-kit/schedule`, for both kinds. It is `null` when the job has a schedule that cannot be set here, or another trigger; `words` tells it.

  | Shape | Example |
  |---|---|
  | `every` | `{ "every": { "minutes": 30 } }` · `{ "every": { "hours": 2, "from": "9:00", "to": "19:00" }, "only": "weekdays" }` |
  | `daily` | `{ "daily": { "at": "3:00" } }` · `{ "daily": { "at": ["9:00", "13:00"] }, "only": "weekends" }` |
  | `weekly` | `{ "weekly": { "days": ["mon", "thu"], "at": "9:00" } }` |
  | `monthly` | `{ "monthly": { "days": [1, 15, "last", "first mon", "last fri"], "at": "9:00" } }` |

  Refused with `invalid-params`, each problem with its field: `once`, `always`, `after-completion`, every n-th day or week, some months only, a fifth weekday, `start` and `end`.
- **A schedule that is not saved yet** needs no call: `readRepeating(fields)` (`src/shared/analysis-starting.ts`) gives the schedule or the errors by field, and `describeSchedule` and `nextOccurrence` of `pomade-kit/schedule`
  its words and next runs. The backend uses the same three. A key without a value is left out; `null` is an error.
- **The job files:** `Apps/pomade-runner/jobs/session-analysis.md` and `how-we-work.md`, in Runner's format. The app writes `enabled` and the trigger (`schedule`, taking away `hook` and `after`), and keeps every other byte.
- **The first message** of an agent the app or its job starts begins with `[pomade-agents] context (not the user): an analysis of sessions`, as it is or, in a tab, as one paste. A session that begins so is of kind `job` and is never analysed.

### Language

What the language stream found in how the user writes, the documents it reads, and its switch per project (`src/shared/language.ts`, which has every shape; how it works:
[runs](modules/analysis/runs.md#the-language-step)).

| Method | Params → answer |
|---|---|
| `analysis.language` | `{ types?, language?, habit?, situation?, kind?, source?, reading?, project?, from?, to?, wrong?, limit? }` → `{ finds, total, byType, habits, words, readings? }`. `reading`: of this reading of each source, by its number. `readings`, with `source` or `reading`: every reading of the sources that fit, with its times, skills and models |
| `analysis.documents` | → `{ folder, shown, documents }`. A document: `{ name, state, reason, for, situation, aboutProblem, words, writtenAt }`; `state`: `waiting`, `analysed`, `not-read` (`reason` says why) |
| `analysis.addDocument` | `{ name?, text \| base64 \| path, for?, situation?, writtenAt? }` → `{ ok: true, document, already? }` or `{ ok: false, reason }`. `name` with its extension; it may be left out with `path`, which is absolute |
| `analysis.setDocument` | `{ name, for?, situation? }` → the document; `null` takes an answer away, an absent one stays |
| `settings.language` · `settings.setLanguage` | → `{ off, switchedOff }` · `{ project, on }` → the same; `project`: one id or a list, of which all are changed or none. `switchedOff`: the project ids it is off for, `__workspace__` for sessions without a project; `off`: why it cannot be changed now |

- **Of a source read more than once** ([once more](modules/analysis/runs.md#once-more)) `analysis.language` has the finds and words of the last reading, unless `reading` names another.
- **A find:** `{ id, reading, type, language, quote, context, line, saidAt, finding, situation, habit, times, draft, mark, source, title, project }`. `type`: `mistake`, `not-natural`, `not-accurate`, `could-be-richer`,
  `structure`, `style`. `finding`: the better wording, or the pattern for a style. `times`: how often it was there. `draft`: `{ text, change }`, the agent's words that stood there, and whether the user made them
  `better`, `worse` or `neither`. `analysis.results` has the same of one source.
- **Which finds:** newest first, 200 or `limit` (at most 5000); `total`, `byType` and `habits` count all that fit, as `{ finds, times }`. `from` and `to` are days in UTC, both counted in, of what was said, not of the
  analysis. `situation`: each of its words stands in the find's situation or in what is said beside the document. A project is the session's now; a document belongs to none, so to `__workspace__`.
  A find marked as wrong comes only with `wrong: true`.
- **A rate:** `words` (`{ all, latin, cyrillic, other }`, by script) counts the user's own words that were read in the same sources and days. It is not narrowed by `types`, `language`, `habit` or `situation`: `times` per 1000 words of
  `latin` is the rate of an English habit.
- **`already`:** the folder has the same words under that name; its answers were written, and no file was added.
- **Errors:** those of the runs; `not-found` for a document that is not there. A `settings` call answers `not-ready` with `off`'s words.
- `analysis.changed` also says that a document was added, its answers changed, or a project was switched. A file put into the folder by hand is seen at the next read.

### Suggestions

What the stream `work` suggests for how the user and the agents work, and what the user makes of it (`src/shared/suggestions.ts`; when it runs, what is checked, the names of the numbers:
[how we work](modules/analysis/how-we-work.md)). A run of it is `analysis.start` `{ streams: ["work"], options: { optimiseFor: "speed" | "effort" | "tokens" }, sources? }`, `sources` being projects. Without
`optimiseFor` the one of `analysis.schedule` is taken; with another word, or another stream beside it: `invalid-params`. None of these methods puts a suggestion into effect.

| Method | Params → answer |
|---|---|
| `analysis.suggestions` | `{ states?, project?, session?, limit? }` → `{ suggestions, totals, waiting, unread, lastRun, running }`, the newest first. `project: null`: those for everywhere. `session`: those with a proof from it. `limit` 200, at most 5000. `totals`: per state, of that project and session. `waiting`: `{ project, sessions, failed? }[]`, what the next run would cover. `unread`: `{ sessions, failed, why }`, Done sessions the stream `knowledge` has to read before; `failed`: how many of them it gave up; `why`: it cannot run now, or `null`. `lastRun`, `running`: runs of this stream |
| `analysis.suggestion` | `{ id }` → `Suggestion`: `why`, `proof`, `unlike`, `steps`, `run` and `skill` beside what the list has |
| `analysis.accept` | `{ id, text? }` → `Suggestion`. `text`: the user's own wording, kept as `ownText` beside `text` |
| `analysis.refuse` | `{ id, reason?, inDocs? }` → `Suggestion`; with neither, the user gave no reason. The command asks for one |
| `analysis.apply` · `analysis.takeBack` | `{ id }` → `Suggestion`: it is in effect now, in whatever form · the last step undone |
| `analysis.forAgent` | `{ project }`, `null` for everywhere → `{ project, ids, text }`: the accepted ones not applied yet, as Markdown for an agent that helps to put them into effect, each with the projects it was found in; none: `text` is empty |
| `analysis.notes` | `{ states?, project?, limit? }` → `{ notes }`, those seen in the most sessions first; `project` and `limit` as in `analysis.suggestions` |

- **A suggestion in a list:** `{ id, title, text, ownText, project, strength, optimisedFor, state, madeAt, since, refused, sessions }`. `strength`: `strong`, `fair` or `weak`. `state`: `new` → `accepted` → `applied`,
  or `new` → `refused`; `since`: when it came into it. `refused`: `{ reason, inDocs }` or `null`. `analysis.results` of a session has those with a proof from it under `suggestions`.
- **`proof`:** `{ kind: "quote", session, quote, line, saidAt, by }` or `{ kind: "number", session, number, value, line, subAgent? }`, each checked when it was handed in; `line`, `subAgent`: of what in the session the number is. What later runs added comes last.
- **A note:** `{ id, text, project, state, about, suggestion, madeAt, seenAt, times, sessions, proof }`, a weak sign that was not worth a suggestion. `state`: `open` (the next runs get it), `stale` (not seen for 90 days) or `suggested` (`suggestion` was made of it).
  `about`: a suggestion that should hold already, applied or refused as `inDocs`, and was not followed.
- **Errors:** `not-found`: no such suggestion; `not-ready`: not from this state, and the message says from which. The same step once more changes nothing.

## Command

`pomade-agents` (manifest `commands`; ARCHITECTURE §7), source `src/command/` — `main.ts` (the entry:
the kit's `connectSocket` as role `command`, `resolveWorkspace`), `cli.ts` (arguments, sub-commands,
failures), `session-text.ts` (the text form); built by `vite.command.config.ts` into
`dist/cli/pomade-agents.mjs`, one self-contained module. Pomade's shim runs it (HOST-API §2
"Commands"). It reads no file of the app's: every answer is the backend's, through the broker (`apps.call` to
the app itself).

```
pomade-agents show [--session <id>] [--json]
pomade-agents analysis facts --session <id> [--json]
pomade-agents analysis text --session <id> [--stream <stream>] [--from <line>] [--piece <n>] [--lines <a>-<b>] [--json]
pomade-agents analysis start [--limit <n>|all] [--stream <s>]… [--session <id>]… [--document <name>]… [--project <id>]… [--set <k>=<v>]… [--model <model>|<step>=<model>]… [--agents <n>]
pomade-agents analysis next --run <n> [--wait <seconds>] · end --run <n>
pomade-agents analysis work --id <n> [--out <folder>]                                   folder and path: inside /tmp/pomade-analysis/ only
pomade-agents analysis hand-in --work <n> [--file <path>] [--skill <version>] · fail --work <n>… --reason <text>
pomade-agents analysis list [--state <state>]… [--limit <n>] · results --session|--document|--project <id>
pomade-agents analysis run [--for sessions|work] [--session <id>]… [--limit <n>|all] [--again] [--aim <aim>] [--agent <id>] · leads · stop --lead <id>
pomade-agents analysis schedule [--for sessions|work] [--on|--off] [--limit <n>|all] [--aim <aim>] [--model <model>|<step>=<model>]… [--agents <n>]
    [--every <n>m|<n>h[@<from>-<to>] | --daily <times> | --weekly <days>@<times> | --monthly <days>@<times>] [--only weekdays|weekends]
pomade-agents analysis ask|again|retry --session <id>… [--stream <s>]…
pomade-agents analysis mark --find <n>|--language-find <n>|--signal <id> [--note <text>] [--undo]
pomade-agents analysis language [--type <type>]… [--from <day>] [--to <day>] [--project <id>] [--situation <words>] [--habit <h>] [--language <l>] [--kind <k>] [--session <id>|--document <name>] [--reading <n>] [--wrong] [--limit <n>]
pomade-agents analysis documents · add-document --file <path> · about-document --document <name>  (both: [--for <text>] [--situation <text>])
pomade-agents analysis contradictions · settle --holds <signal> --gives <signal> · settle --both <signal> --both <signal> [--undo] · job [--write]
pomade-agents analysis suggestions [--state <state>]… [--project <id> | --everywhere] [--session <id>] [--limit <n>] · suggestion --id <n>
pomade-agents analysis notes [--state <state>]… [--project <id> | --everywhere] [--limit <n>]
pomade-agents analysis accept --id <n> [--text <text>] · refuse --id <n> [--reason <text>] [--in-docs] · apply --id <n> · take-back --id <n>
pomade-agents analysis to-apply --project <id> | --everywhere
pomade-agents graph lately [--by session|project | --group <group>] [--orphans] [--limit <n>] [--after <mark>] · show <id> [--limit <n>]
pomade-agents graph search [<words>] [--topic <id>] [--session <id>] [--session-name <part>] [--outcome new|repeat|replaces|contradicts] [--project <id>] [--type <type>]… [--from <day>] [--to <day>] [--replaced] [--disputed] [--orphans] [--limit <n>] [--after <mark>]
pomade-agents --help · pomade-agents <command> --help
```

- **Target:** `--session <id>` (or `--session=<id>`) → `sessions.get`; otherwise the tab in
  `POMADE_TAB_ID` → `sessions.ofTab`. Without either, it fails before connecting.
- **`--json`:** the `Session` ("Sessions" above) — exactly what `sessions.get` answers in
  `session` — as one JSON document (2-space indent, a trailing newline) on stdout.
- **Text:** the name (`Unnamed session` when none), then `label  value` lines — status and note,
  whether it is a work session, live state and since when, agent · provider · model effort, project(s) by name and id (from
  `project.list`; the Workspace when none), start folder, branch, start and last activity, first and
  last message and last answer (one line, at most 100 characters), tokens, ~$ cost, context, Runner
  job, transcript (and that it is gone, when only the app's copy is left), id. Times in UTC; no colour or escape sequence. A line whose value is unknown is
  left out. For people: its layout is not a contract.
- **`analysis`:** `--json` prints the answer of `analysis.facts` or `analysis.text` ("Analysis" above), with only the piece `--piece` names and only the entries that begin on the transcript's lines `--lines` names. Without it, the facts as
  `label  value` lines (not a contract), or the text: `# session …`, then per piece `### piece <n> of <m> · lines <a>–<b> · about <t> tokens[ · read before]`
  and its text. The backend has 60 s.
- **`graph`:** each prints the method's answer ("Looking through the knowledge graph" above) as one JSON document.
- **`analysis`, the runs:** each prints the method's answer ("Analysis runs" to "Suggestions" above) as one JSON document; only `job` prints the job, or where it was written, and `to-apply` the text of `analysis.forAgent`. `work --out` writes `work.json`
  and the texts into the folder and prints their names. `hand-in` reads the result from the file or standard input. `start` names the agent's session (`CLAUDE_CODE_SESSION_ID`,
  `CODEX_THREAD_ID`), else its tab. `schedule` without a change prints `analysis.schedule`, else it sets, `sessions` unless `--for` says otherwise. `next` prints what a leader needs, on one line: `{ then, assignments?: { works: <number>[], step, model, task }[], out?: { works, step, minutes }[] }`. It asks again by itself on `again`, and on `wait` until `--wait` seconds are over (100 unless given, 570 at most). `add-document` that is refused exits 1 with the reason.
- **Failures:** one line on stderr, `pomade-agents: <what happened> — <what to do>`, nothing on
  stdout, and an exit status per case (`EXIT` in `cli.ts`):

| Exit | Case |
|---|---|
| 0 | printed (also `--help`) |
| 1 | Pomade refused the hello (`unauthorized`, a version); no app identity in the environment (not started by the shim); any other refusal of the call; an answer that fails its guard |
| 2 | usage: no command, an unknown command (`set-status` among them) or option, `--session` twice or without an id, an argument `show` does not take |
| 3 | Pomade not running (`connectSocket` → `not-running`); the line names `<workspace>/Apps/pomade-agents/sessions/` (the workspace from `resolveWorkspace`) and the skill |
| 4 | the backend not answering: the broker's `app-absent` or `app-not-responding` (5 s) |
| 5 | no `--session`, and no `POMADE_TAB_ID` |
| 6 | the tab has no session: `agentTab: false`, or an agent tab with `session: null` |
| 7 | `--session` names no session `sessions.get` knows (`not-found`) |
| 8 | `analysis hand-in`: the result is not right; every problem on a line of its own, and nothing was kept |
| 9 | `analysis hand-in`: the work is not this agent's any more; nothing was kept |

- **Sub-commands** are a table in `cli.ts` (`SUB_COMMANDS`); each parses its own options and
  resolves its target with `targetOf` / `sessionOf`.
- **The format skill** — `public/skills/pomade-agents-sessions/SKILL.md`, shipped at
  `skills/pomade-agents-sessions/` in the build (manifest `skills`): the record files (ARCHITECTURE §4,
  every key of `SESSION_RECORD_KEYS`), status semantics, work sessions and their rule, this command
  and its exit statuses, and a worked example (Done sessions with their names, from the files alone).
  `src/command/skill.test.ts` fails when its key, status or exit-status tables, or the work-session
  rule it states, drift from the code.
  Pomade links the skill nowhere; `host.info`'s `skills` gives its installed folder.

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
  agent: string;                                // roster id: the session's agent ("Sessions" above)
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

Pomade's own `app.backend` ends the sessions of an agent provider whose backend stopped ("Agent
providers" above). A Pomade that does not know the event accepts the subscription and never sends it.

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
- **Run started** — a live entry for the run ("Live state" above) and a Live now row, and the session's record gets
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

## Backend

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
  agent profiles, reports of sessions and providers' agents ("Agent providers") are sets of files kept by one machinery (`FileSet`), with one set of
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
  - `agents/<id>/agent.yaml` — one profile per agent ("Roster" above), written at first sight and on
    every change, under the same rules as a record: keys changed one by one, linked into place, never
    over an unusable file. A profile deleted by hand is written again with its first-sight values
    while its agent exists. A profile is removed (`FileSet.remove`, which answers the text it held)
    only by `roster.relink` (the folder's first-sight one) and `roster.removeOrphan`: the file, then
    its `agents/<id>/` folder when nothing else is in it. `FileSet.restore` puts a removed text back
    (`roster.undoRelink`), never one that is not a usable file of the id.
  - `reports/<session-id>.yaml` — what an agent provider reported of one session: `app`, `closedBefore` ("The
    task" above) and the kit's `ProviderSession`; `providers/<app-id>.yaml` — `id` (the app's) and `agent`, the kit's `ProviderAgent`
    ("Agent providers" above). Under the same rules as a record, and held to the kit's checks when read, so a
    hand edit is taken when it is a valid report; the next report of the session replaces it. They are
    beside the records, not in them: a report may come before its session has a record.
  - `settings.yaml` — `levels`: the model of each level, an absent one its starting model, and `accounts`: by
    account id, `name` and `automatic` ("Model choice" above), an entry kept when the account signs out.
    An account's first `automatic` is written when the round of reads that found it ends: `true` when no account
    has one yet and it is the first in the roster's order, else `false`. A `name` that is an e-mail
    or too long reads as none; a model or a switch that is neither makes both keys unusable.
    `skillFolders`: the skill folders ("Skills" above). `watch` (`all`, `workspace`; absent: `all`), `transcriptFolders` (`[{ path, provider }]`, the
    path as `shown`) and `archive` (`true` alone turns it on): "Session settings" above; a value none of them
    takes makes the three unusable, and then the archive is off and the other two stay as last read. `graphFolder` (a path as `shown`; absent:
    `Knowledge/02-Graphs/Test`): "The knowledge graph's folder" above; while it names no folder, or the file cannot be read, there is no graph. `analysisSessions` (how many sources a run takes, 1–100 or `all`; absent: 10), `workAim` (`speed`, `effort`, `tokens`; absent:
    `speed`), `analysisAgents` (how many sub-agents a run has at a time, 1–10; absent: 4) and `analysisModels` (a map from `lead`, `extract`, `review`, `merge`, `language`, `suggest` to `sonnet`, `opus` or `haiku`; an absent one: `sonnet` for the first two, `opus` for the others): "Starting an analysis" above; a value that cannot be used counts as absent. `mapLook` (`night`, `ink`; absent: `night`), `mapHidden` (ids), `mapHiddenKinds`, `mapUser` and `mapOrphans` (`true`; absent: not shown): "The map of the graph" above; a value that cannot be used counts as absent and is told. All are written through the same document model,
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
  bound in is its `launchedFrom`; every tab's binding feeds `Session.tab` ("Bound tabs" above), its state and folder the live state; its session and
  title feed the tab titles ("Tab titles" above), retitled through `agentTabs.setTitle`. Every
  `agentTab.exited` feeds the crashes ("Crashes" above) and event B. Runner's `run.started` / `run.waiting` / `run.finished` come in on the same
  connection ("Subscribed events" above). A rename refreshes `projectRoot` in the records of that project.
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
  not end too (`GraphBusyError`). Its index is `<stateDir>/graph-index.sqlite`. `createGraphMaps` (`map/map.ts`) lays it out as a map, whose places are kept in `<stateDir>/graph-map.sqlite`. [The knowledge graph](KNOWLEDGE-GRAPH.md).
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
  added ("Session settings" above), each laid out as its provider's; beside a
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

## Test harness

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
