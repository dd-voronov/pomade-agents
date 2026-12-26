---
doc: docs/contracts/manifest-and-surfaces.md
audience: engineers
holds: every key of `public/manifest.json` with what each capability is for, the build check, and the app's surfaces — the panel, the wide tab, its pages, routes, links and filters
kind: reference
---

# Manifest, surfaces and routes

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
| `capabilities` | `project.read` (projects, their stable ids, names and folders, their visible agents) · `agentTabs.read` (each agent tab's session, folder, title and live state) · `agentTabs.write` (an agent tab's title, the unnamed mark) — the backend's project attribution, live state, tab titles and the project ↔ agent connection; the Sessions tab's and Live now's project names · `tabs.open` — Live now focuses agent tabs (`agentTabs.focus`) and opens a Runner run's attached terminal (`tabs.openAttached`), and opens the page an agent provider reported for a session that works for a group (`apps.open`, ["Live now"](session-reads.md#live-now)); the backend's `sessions.open` does the same and resumes sessions (`agentTabs.resume`); the Sessions tab opens the page of a session an agent provider reported, and the Roster the provider's settings page (`apps.open`, ["Agent providers"](agent-providers.md#agent-providers)) · `files.read` — the Settings page's **Add folder…** asks Pomade's folder picker (`files.pickFolder`) · `project.write` — a new agent is connected to the projects chosen for it (`project.setAgents`, `roster.create`), and the agent page's Projects tab connects and disconnects an agent (`project.setAgents`, from the frame) |
| `strip` | one icon, `agents` — action `panel` |
| `tabViews` | the pages Pomade can open the wide tab at, in the order of the bar: Sessions (route `""`), Numbers, Roster, Suggestions, Graph, Runs; none has a tab of its own |
| `events` | publishes `sessions.changed`, `roster.changed`, `liveNow.changed` and `roster.creating` (for its own UI frames) and `session.turnFinished` (declared, never published), `session.closed`, `session.statusChanged` (["Published events"](events.md#published-events)); subscribes to `pomade-agents:sessions.changed`, `pomade-agents:roster.changed`, `pomade-agents:liveNow.changed` and `pomade-agents:roster.creating` (its own, for its UI frames), `project.created`, `project.renamed` and `project.removed` (the backend, and the UI frames for project names), `project.updated` (every UI frame's project list, and the Roster's and the agent page's frames for the agents each project offers and its group) and, for the backend, `pomade.ready`, `agentTab.changed`, `agentTab.exited` and Runner's `pomade-runner:run.started`, `pomade-runner:run.waiting`, `pomade-runner:run.finished` (["Subscribed events"](events.md#subscribed-events)); publishes `skills.changed` and subscribes to `pomade-agents:skills.changed` (its own, for the Settings page and the Skills tab; ["Skills"](skills-and-settings.md#skills)); publishes `limits.changed` and subscribes to `pomade-agents:limits.changed` (its own, for the Roster's and Live now's frames; ["Limits"](models-and-limits.md#limits)); publishes `models.changed` and subscribes to `pomade-agents:models.changed` (its own, for the Settings page; ["Model choice"](models-and-limits.md#model-choice)); publishes `sessionSettings.changed` and subscribes to `pomade-agents:sessionSettings.changed` (its own, for the Settings page; ["Session settings"](skills-and-settings.md#session-settings)); publishes `provider.changed` and subscribes to `pomade-agents:provider.changed` (its own, for its UI frames), and publishes `provider.ready` for agent providers (["Agent providers"](agent-providers.md#agent-providers)); publishes `analysis.changed` and subscribes to `pomade-agents:analysis.changed` (its own, for its UI frames; ["Analysis runs"](analysis.md#analysis-runs)), and `graph.changed`, subscribed to as `pomade-agents:graph.changed` (the same; ["Looking through the knowledge graph"](knowledge-graph.md#looking-through-the-knowledge-graph)), and `graphMap.changed`, subscribed to as `pomade-agents:graphMap.changed` (the same; ["The map of the graph"](knowledge-graph.md#the-map-of-the-graph)) |
| `backend` | `backend/main.mjs`, mode `with-pomade`, `stopGraceMs` 10000: on a quit it ends the agents it runs itself |
| `api` | the methods of ["Published API"](published-api.md#published-api) — `sessions.forRepo`, `sessions.liveIn` and `roster.list` among them, which Pomade reads (HOST-API §4, "Platform reads of app APIs") |
| `commands` | one, `pomade-agents` — entry `cli/pomade-agents.mjs` (["Command"](command.md#command)) |
| `skills` | one, `skills/pomade-agents-sessions` — the session-data format skill (["Command"](command.md#command)). The `skills/analysis-*` of the build are not declared: the backend places them (["Analysis runs"](analysis.md#analysis-runs)) |
| `outsideWorkspace` | `~/.claude/`, `~/.codex/`, `~/.zshrc` — the paths outside the workspace the backend uses (`~/.zshrc`: a new agent's alias is appended there, ["Creating an agent"](roster.md#roster)); Pomade shows them at install (HOST-API §1). A folder of transcripts the user adds in Settings may be anywhere and is only read (["Session settings"](skills-and-settings.md#session-settings)) |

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
| tab | `settings` | the app's Settings — the sessions to watch, the transcript folders and the archive (["Session settings"](skills-and-settings.md#session-settings)), the accounts and the models by difficulty (["Model choice"](models-and-limits.md#model-choice)), the skill folders (["Skills"](skills-and-settings.md#skills)) |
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
  `sessions.agentCounts` (["Agent counts"](session-reads.md#agent-counts)): **Sessions (90 d)** is `sessions`, **Last session**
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
- **Status and note** are set through `sessions.setStatus` (["Sessions"](sessions.md#sessions)) — a status from the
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
  (["Published events"](events.md#published-events), C) can close, so an Undo lands inside it and `session.statusChanged` is
  never published for the change taken back.
- **Name and project** are set through `sessions.rename` and `sessions.moveToProject` (["Sessions"](sessions.md#sessions)), one session at a time, from the detail panel (Rename, a click on the name, F2; Move to
  project) or the row menu (`src/ui/sessions/useSessionEdits.ts`). The frame takes the session from
  the answer; a toast says what was done, or what was not and why (`failureText`). A move's toast
  has Undo, which moves the session back where the record had it: the project or Workspace the user
  had chosen (`projectOverride`), else `null` — its automatic project.
- **Open / Resume** — the detail panel's primary button ("Open tab", "Open run terminal" or
  "Resume"; for a session with a page of its provider's, "Open first mate" after the role), a table row's hover button before ⋯, the row menu's first entry (the menu on one
  session), Enter on the selected row (the marked one in the table), and a double-click — which
  opens the row its first click was on, since that click turns the table into the list. A session
  whose report names a `page` opens it in the provider's app with `host.apps.open` (["Agent providers"](agent-providers.md#agent-providers)). For any other, each is one `sessions.open` (["Sessions"](sessions.md#sessions); `src/ui/sessions/useOpenSession.ts`): the label follows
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
  `liveNow.list` (["Live now"](session-reads.md#live-now)).
- **`roster/new` wins over `roster/<agent>`**: no agent is ever named `new` (the name rules refuse
  it, ["Creating an agent"](roster.md#roster)). The page's Roster crumb, Cancel and Back to Roster go to `roster`;
  Open its page goes to `roster/<agent>/overview` (`agentRoute`). All are the tab navigating
  by itself. **Clone…** — in the agent page's ⋯ menu and the Roster card's, for a Claude Code folder
  agent only — navigates the tab to `roster/new?clone=<id>` (`newAgentRoute(id)`, the id
  URL-encoded); a route naming no cloneable agent opens the clone form with no source picked.
- **The new agent's tab** — `roster.create`'s `open` step launches it from the backend
  (`agentTabs.launch`, ["Creating an agent"](roster.md#roster)). When the alias needed fixing, the page launches
  it itself once Check again passes (`agentTabs.launch({ agentId, projectId: openIn })`). **Go to its
  tab** is `agentTabs.focus` of that tab; a `not-found` (it was closed) launches another the same way.
  The setup prompt is never passed as `prompt`: the agent starts logged out.
- **Needs login** — the agent page's header, the Roster's card and its list row show the chip, and the
  page and the card a notice with **Copy setup prompt** (the row has it on its second line; the chip
  stays at every width) for a Claude Code folder agent, not an orphan, that is missing from
  `sessions.agentCounts`' `withSessions` (`needsLogin`, `src/ui/roster/needs-login.ts`); nothing
  while the answer says `indexing`. The counts are asked again on `sessions.changed`, so the agent's
  first session clears it without a reload. An agent known to have no login (`isSignedOut`, ["Limits"](models-and-limits.md#limits))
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
