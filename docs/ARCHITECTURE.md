---
doc: docs/ARCHITECTURE.md
audience: engineers, product
holds: the map of the Agents app — what it is, its parts and stack, where things live in code, the docs map, sessions, the roster, the data model and files, the published API, events, the command, what it uses of the platform and the kit, what lives where, what is not in the app
kind: reference
---

# pomade-agents — Architecture

`pomade-agents` ("Agents" in the UI) is the Pomade app for the user's agents. It owns two kinds of
data, for the whole Pomade family:

- **The roster.** It shows which agents exist and what each one is for, holds their modes and
  launch specs, manages their skills and model, and creates new agents.
- **Session data.** It tracks every agent session per project: its name (which is also its tab's
  name), the status the user sets, its live state, where it started, which agent and model ran it,
  its context fill and estimated cost, the first and last messages, and one-click resume.

Other pieces read both only through this app's API (PLATFORM rule 4). The platform frame is in
`../Pomade/docs/PLATFORM.md`.

This page is the map. Interfaces are in [CONTRACTS](CONTRACTS.md); how each module behaves and is
built is in `docs/modules/`; how to use the app is in `docs/user-guide/` (§1.6).

## 1. Shape

### 1.1 Parts

| Part | What |
|---|---|
| **UI** | one web app (iframe on `pomade-app://pomade-agents/`) rendering three surfaces, chosen by route: the **Live now** panel, the **Sessions** tab, the **Roster** tab (cards, agent detail page, create agent) |
| **Backend** | **with-Pomade** (starts and stops with Pomade). It reads and watches the agents' session stores, keeps the parse cache and its own copies of the transcripts, writes the session and roster files, edits agent folders and `settings.json`, writes and removes its agents' shell aliases in `~/.zshrc`, and reads the accounts' limits through the user's own `claude` and `codex` (§3.9) |
| **Keeper** | a process that holds the terminals of the agents the app runs itself, those that lead [the analysis](modules/analysis/leads.md). Started when one is needed; it lives through a restart of the backend, and ends with Pomade |
| **Commands** | `pomade-agents` (§7) |

### 1.2 Stack

| Layer | Choice |
|---|---|
| UI | TypeScript + React + Vite |
| Backend | a TypeScript Node process, built by Vite |
| Command | a TypeScript Node program, built by Vite |
| SDK | `pomade-kit`'s SDK (`github:dd-voronov/pomade-kit`, the tag pinned in `package.json`), under the UI, the backend, the keeper and the command. The app is built for Pomade 0.6.0 or later (`engines.pomade` in `package.json`): `npm run install-app` refuses while an older one runs |
| Unit tests | vitest, for pure logic (transcript parsing, attribution, cost math) |
| Behavior tests | Playwright against the SDK's fake host, plus a dev-linked Pomade smoke spec |

How the app is tested: [testing](modules/core/testing.md). The scripts and the gate: `README.md`.

### 1.3 Manifest

`public/manifest.json`:
- id `pomade-agents`, backend `with-pomade`
- one strip icon: Agents → fills the panel with Live now
- tab views, the pages Pomade can open the wide tab at: Sessions, Numbers, Roster, Suggestions, Graph, Runs; none has a tab of its own
- command `pomade-agents`
- published events (§6)
- paths outside the workspace: `~/.claude/` (built-in Claude Code store, skills, settings),
  `~/.codex/` (sessions, config), `~/.zshrc` (aliases)

Every key: [CONTRACTS](contracts/manifest-and-surfaces.md#manifest) "Manifest".

### 1.4 Surfaces

- The **Agents icon** in Pomade's left strip opens the **Live now** panel (§2.8).
- The panel's three buttons, **Sessions**, **Roster** and **Analysis**, open or focus the wide tab there.
- The tab's bar has three areas: Sessions (Table, Numbers), Roster, and Analysis (Suggestions, Graph, Runs).
- With the app installed, Pomade's clock icon opens the Sessions tab, and the "+" menu takes its
  agents from the roster (§3.7).

### 1.5 Repo layout

A module is a real area of the app with a home in the code; the module map is
[modules](modules/index.md).

| Folder | Holds | Module |
|---|---|---|
| `public/` | `manifest.json` — the single source of the app's id, version and API list —, the strip icon, the format skill (`skills/pomade-agents-sessions/`), the skills of the analysis (`skills/analysis-*/`) | `core`, `interfaces`, `analysis` |
| `src/shared/` | what the UI and the backend share: the API's method names and shapes | `interfaces` |
| `src/ui/core/` | the app shell: handshake, routes and surfaces, the tab's areas and pages, empty and unavailable states, shared UI pieces | `core` |
| `src/ui/sessions/` | the Live now panel and the Sessions view | `sessions` |
| `src/ui/roster/` | the Roster view, the agent's page, the New agent page | `roster` |
| `src/ui/limits/` | the accounts' limits: the Roster header's blocks and popover, Live now's section | `core` |
| `src/ui/settings/` | the app's Settings page | `core` |
| `src/ui/analysis/` | the pages of the analysis, their shared parts and hooks | `analysis` |
| `src/backend/core/` | the backend process: locations, run record, connection to Pomade | `core` |
| `src/backend/stores/` | the agents' session stores: transcript parsers, the price table, the parse index, watching | `stores` |
| `src/backend/records/` | the app's data files: session records, agent profiles, agent providers' reports and `settings.yaml` — read, written, watched | `sessions` |
| `src/backend/sessions/` | sessions joined: summaries + records + projects; first-run adoption, record rules, project attribution | `sessions` |
| `src/backend/roster/` | `agent.yaml`, roster import, modes and launch specs, creating agents and their aliases | `roster` |
| `src/backend/limits/` | the accounts' limits: the calls to `claude` and `codex`, their answers, the rounds of reads; the choice of a model (§3.10) | `core` |
| `src/backend/copies/` | the app's own copies of the transcripts: made, put back, taken in from a Harvester store (§4) | `stores` |
| `src/backend/archive/` | removing the originals of old sessions: which, when, how, and what it keeps of it (§4) | `stores` |
| `src/backend/analysis/` | the prepared text and the facts of a session, the numbers over many, and the analysis database (§4) | `analysis` |
| `src/backend/analysis/runs/` | the work of the analysis: given to agents, checked, kept; what is due; the reads for the UI ([runs](modules/analysis/runs.md)) | `analysis` |
| `src/backend/analysis/leads/`, `src/keeper/` | the agents the app runs itself to lead the runs, and the keeper that holds them ([leads](modules/analysis/leads.md)) | `analysis` |
| `src/backend/settings/` | the app's settings: the skill folders, the accounts' names and switches, the models by difficulty, which sessions are watched, the added transcript folders, the archive's switch | `core` |
| `src/backend/analysis/documents/` | the folder of the user's own texts, how each kind is read, and the source they are for the runs ([documents](modules/analysis/runs.md#documents)) | `analysis` |
| `src/backend/analysis/work/` | the stream that looks at how the work goes: the numbers of a project's sessions, the suggestions and what the user made of them ([how we work](modules/analysis/how-we-work.md)) | `analysis` |
| `src/backend/analysis/graph/` | the knowledge graph: its shape, its folder, its one writer, the search for similar signals, looking through it ([the knowledge graph](KNOWLEDGE-GRAPH.md)), and its map ([the map](modules/analysis/map.md)) | `analysis` |
| `src/backend/interfaces/` | the API the backend serves through Pomade's broker, and what it follows of Pomade (projects, agent tabs) | `interfaces` |
| `src/command/` | the `pomade-agents` command | `interfaces` |
| `harness/` | development and test tooling: the sandbox, the fake Pomade (pomade-kit's fake host, its socket side and its frame relay), fixtures (synthetic transcripts in `fixtures/transcripts/`) | `core` |
| `e2e/` | Playwright specs against the fake Pomade; `e2e/pomade/` — the smoke spec in a real Pomade | `core` |
| `scripts/` | `dev`, `dev:fake`, the `pomade` command runner, `take-in-harvester.ts`, and `measure-map.ts` | `core` |

`npm run build` builds the app folder `dist/`: the UI (`index.html`, `assets/`), `manifest.json`,
the strip icon, and the backend bundled into one file, `backend/main.mjs`.

### 1.6 Docs

| Doc | Holds |
|---|---|
| [CONTRACTS](CONTRACTS.md) | the index of the interfaces this app offers and the ones its parts share; each is a doc in `docs/contracts/` |
| [the knowledge graph](KNOWLEDGE-GRAPH.md) | the shape of a graph's files, which folder is taken, what is handed in to be written |
| [modules](modules/index.md) | the module map, and under it each module's pages (below) |
| [user guide](user-guide/index.md) | how to use the app, task by task (below) |
| `../Pomade/docs/PLATFORM.md` · `../Pomade/docs/HOST-API.md` | the platform and its rules · the protocol under the app's interfaces |

**Modules:**

| Module | Covers | Pages |
|---|---|---|
| [core](modules/core/index.md) | app shell: manifest, install, backend process, surfaces and routing, settings and app state, usage limits and model choice, test harness | [app-shell](modules/core/app-shell.md) · [session-settings](modules/core/session-settings.md) · [limits](modules/core/limits.md) · [testing](modules/core/testing.md) |
| [stores](modules/stores/index.md) | reading the agents' session stores — Claude Code (built-in + folder agents) and Codex transcripts: parsing, watching, parse index, messages, tokens, context %, cost, price table; the app's copies of the transcripts; the archive | [copies](modules/stores/copies.md) · [archive](modules/stores/archive.md) |
| [sessions](modules/sessions/index.md) | session records (names, statuses, notes, attribution, overrides), the Sessions tab, the Live now panel, names = tab names, live state, the moves of a status, kinds, crashes | [sessions-tab](modules/sessions/sessions-tab.md) · [session-data](modules/sessions/session-data.md) · [status](modules/sessions/status.md) · [live-now](modules/sessions/live-now.md) |
| [roster](modules/roster/index.md) | `agent.yaml`, roster import, the Roster tab and cards, the agent detail page, modes and launch specs, creating agents and their aliases | [roster-data](modules/roster/roster-data.md) · [roster-tab](modules/roster/roster-tab.md) · [agent-page](modules/roster/agent-page.md) · [agent-config](modules/roster/agent-config.md) · [creating-agents](modules/roster/creating-agents.md) |
| [interfaces](modules/interfaces/index.md) | the published API through Pomade's broker, events A/B/C, the `pomade-agents` command, the session-data format skill | [api](modules/interfaces/api.md) · [events](modules/interfaces/events.md) · [command](modules/interfaces/command.md) |

**User guide:**

| Page | What it covers |
|---|---|
| [sessions](user-guide/sessions.md) | the Sessions tab |
| [live-now](user-guide/live-now.md) | the Live now panel behind the Agents icon |
| [roster](user-guide/roster.md) | the Roster tab |
| [agent-page](user-guide/agent-page.md) | an agent's page, tab by tab |
| [new-agent](user-guide/new-agent.md) | creating an agent from the template or as a clone |
| [settings](user-guide/settings.md) | the app's Settings page |
| [agents-and-scripts](user-guide/agents-and-scripts.md) | the `pomade-agents show` command for an agent or a script, the record files, the `pomade-agents-sessions` skill |
| [keyboard-shortcuts](user-guide/keyboard-shortcuts.md) | every key and pointer shortcut of the app |

## 2. Sessions

### 2.1 Identity

- **One provider session id = one session.**
  - `/compact` and resume (`claude --resume`, `codex resume`, Pomade's Resume) keep the id, so
    they keep the session.
  - `/clear` creates a new id, so it's a new session: unnamed and Active. The one before is over (§2.4).
  - A fork (Claude's `/branch`, Codex's `/fork`) creates a new session named "<name> (fork)", with
    `forkedFrom` recorded; a fork of an unnamed session is unnamed. Claude's `/fork` copies in the
    background and leaves the tab on its session, so its copy is a session like any other.
- **A tab's session changes over time.**
  - In-session `/resume` switches the tab to an existing session. `/clear` and a fork move the
    tab to a new one.
  - The platform reports every binding change and its cause (`pomade:E-033`). The app records which project's
    tab first ran each session (`launchedFrom`).
- **Open / Resume:**
  - If the session is bound to an open tab, that tab is focused.
  - A session an agent provider shows on a page of its own (§2.10) opens that page, before any of these, and
    is never resumed in an agent tab: the provider's app is where one works with it. One its provider runs
    itself now, without a page, is not resumed either until it is over, and one that ran in its provider's own folder never; the panel
    says so under Resume.
  - Otherwise the session is resumed in a new agent tab in its project (`pomade:E-033`). When its original is gone, its
    files are first put back from the app's copy (§4); when that fails, nothing opens and the user is told why.
  - Resuming changes no status; the agent's next turn does (§2.4).

### 2.2 Sources

| Provider | Store | Session file |
|---|---|---|
| Claude Code, built-in `claude` | `~/.claude/projects/<encoded-cwd>/` | `<sessionId>.jsonl` (the basename is the id) |
| Claude Code, folder agents and agent providers' own folders (§2.10) | `<workspace>/Agents/<name>/projects/<encoded-cwd>/` | same |
| Codex, built-in `codex` | `~/.codex/sessions/<YYYY>/<MM>/<DD>/` | `rollout-<launch time>-<sessionId>.jsonl`; line 0 `session_meta` carries id + cwd |
| a folder the user added (§3.8) | anywhere: an old Mac's folder, a backup | as its provider's |

- Only regular `.jsonl` files count. `memory/` is not read, nor a session's directory but for its
  sub-agents' transcripts.
- **Sub-agents are no sessions of their own;** what they spend is their session's (§2.3). Claude Code
  writes their transcripts in the session's folder, `<encoded-cwd>/<sessionId>/subagents/**/agent-*.jsonl`. A
  Codex sub-agent's rollout lies among the others; its `session_meta.source` names the thread that started it,
  which may be a sub-agent too, and the session is at the top of that chain. One that names no parent,
  or whose session has neither a transcript nor a copy, counts nowhere.
- Sub-agents' transcripts are many times the sessions' size, so on a cold start the sessions are parsed
  and listed first, and their sub-agents' spending joins them as it is read.
- A session's **start folder** is its first recorded `cwd`.
- Store semantics (when a file appears, what `/clear` and resume do to it) are in Pomade's
  `docs/modules/agents/session-stores.md`.
- **A transcript that is gone is read from the app's copy** (§4), so its session stays, with its name, cost and messages. The
  original wins while it is there. A session with neither leaves the list.
- **A folder the user added** is told to be Claude Code's or Codex's by the transcripts in it. Its sessions are the built-in
  agent's of that provider, with records and copies as any. They cannot be resumed, because no agent looks there, and are never
  archived (§4). While the folder is gone, as with an unplugged disk, they are read from their copies; taken off the list, the
  folder takes them along, and its files, their records and copies stay. A session that is, or was, in its agent's own folder
  too is that one.
- **Which sessions are watched** (§3.8): all that are found, or only those whose start folder, symlinks resolved, is the workspace
  or below it. One that is not watched is in no list or number. It is copied (§4) like any other and its record stays, so it is back
  as it was when it is watched again, its original gone or not. A session an agent tab holds, that runs now, or whose crash waits for the user (§2.8) is listed wherever it started, for as long as that lasts; its end is followed and told to other apps like any other.
- The backend watches each store. A file that appears or grows is re-parsed incrementally from
  its last offset.
- The parse index lives in `<userData>/app-state/pomade-agents/` (machine-local, rebuildable).

### 2.3 What a session shows

| Field | Source |
|---|---|
| agent | the store it lives in: the agent whose profile names the store's folder as its `configDir` (§3.2) — a re-linked agent keeps its sessions; while no profile names it, built-in store → `claude` / `codex`, `Agents/<name>/` → that folder agent |
| provider | Claude Code or Codex |
| model + effort | the latest turn. Claude: `message.model` + `effort`. Codex: `turn_context.model` + `effort`. A mid-session `/model` switch shows |
| context % | the last turn's input-side tokens ÷ the model's context window. Claude: `input + cache_read + cache_creation` of the last assistant usage, window from the price table. Codex: `last_token_usage` ÷ the rollout's `model_context_window` (shown even for a model missing from the price table) |
| ~$ est. | Σ tokens per turn × the price table (input, output, cache read, cache write split into 5-minute and 1-hour), always labeled "~$ est.". Claude: usage counted once per `message.id` (one API message spans several records), the largest any of them holds, at the first one's time; `<synthetic>` records aren't turns. Codex: per-turn tokens are differences of the cumulative `total_token_usage` (identical `token_count` events repeat). Each turn also keeps its time, so a day or a week holds what was spent in it (§2.9). The turns of the sub-agents the session started are in it, each counted once: what a sub-agent's transcript repeats from its session or another sub-agent is known by the `message.id` (Claude) or by the cumulative totals of a thread above it (Codex). A closed Claude Code session costs what Claude Code itself recorded ("Claude Code's own total" below). Every other field is the session's own |
| started · last active | first and last `timestamp` |
| folder · branch | `cwd`, the first non-empty `gitBranch` (Claude). Codex: `session_meta.cwd`, `session_meta.git.branch` when recorded |
| first / last message from the user | the first and last real user text, skipping injected content (system reminders, skill bodies, tool results, command caveats, built-in slash commands, Pomade's file-context lines). A skill or custom command shows as typed. Codex Desktop's wrapped prompts keep only the request |
| last agent answer | the last assistant text block |

**Claude Code's own total** (`src/backend/stores/recorded.ts`). As it exits, Claude Code writes into the
transcript what the session cost in all (`cost-state` records), sub-agents and calls that no transcript holds
included, and goes on from it on a resume.
- What a total has above the turns up to its record, the session's and its sub-agents', is money without
  tokens. It is added to the cost at the latest time before the record, which has none itself, so the days
  still sum to the cost. A running session shows its last total and the turns since.
- The parse index keeps each total with what the session's own turns came to there. What the sub-agents had
  spent by then is reckoned from their transcripts each time the session's sums are made, so the cost holds
  while they are still being read and after Claude Code deletes them. A sub-agent's turn is after the record when it
  ran after the session's next record, or, while there is none, after the transcript was last written.
- A total changes nothing when it is below the turns up to it, cannot be read, was reckoned with an unknown price
  (`hasUnknownModelCost`), is not above the one before it, or follows a turn on a model the price table lacks.
- **A fork** shows its own turns. Those copied from its parent, marked `forkedFrom`, count with the parent only, and
  its totals are not used, since they start with the parent's. Of two sessions of a store that start with the same message
  and carry no such mark, one is a copy of the other: neither one's totals are used.

**Price table:** a hand-maintained table in the app source. Per model id it holds dollar rates
per million tokens and the context window. A model missing from the table shows "—" for cost and
context; it never shows a guess.

### 2.4 Status and live state

Two separate columns:

| | Values | Set by |
|---|---|---|
| **Status** | Active · On hold · Finished · Done · Done–skip/Failed | the user, in the Agents UI (row, detail panel, bulk); the app, in the moves below |
| **Live state** | Working · Needs you · Idle · Closed | detected: the platform's live state per agent tab (`pomade:E-033`); Runner agent runs from its events — Needs you while Runner says the run waits, else Working while it runs, unless a tab attached to the session says otherwise; the sessions an agent provider runs itself, as it reports them (§2.10), a tab first here too; anything not running is Closed |

- **New sessions start Active.**
- **Finished** says a session is over and nobody judged it: Done is the user's word, or a job's own result.
- **On the app's first run, every session that already exists becomes Finished**, silently; one in an
  open tab is Active.
- **An optional one-line note** attaches to any status.

**The moves the app makes.** Each leaves in the record why and when it was made; a status the user sets clears that.

| What happened | From | To |
|---|---|---|
| its tab was closed, its agent quit (`/exit`), `/clear` started another session in its tab | Active | Finished |
| it runs outside Pomade, and was quiet for 3 days | Active | Finished |
| a script ran it (`claude -p`), and it was silent for 15 minutes | Active | Finished |
| its Runner run ended, a Job | Active, or Finished by the app | Done; failed or stopped: Done–skip/Failed |
| its Runner run ended, any other kind | Active | Finished |
| its agent started a new turn | Finished, On hold, Done (not by its task's closing) | Active |
| its provider's task closed (§2.10) | Active, On hold, Finished | Done; one the user made Yours stays |
| that task opened again, the status not changed since | Done | Active |

- **What moves nothing:** a crash of the agent, Pomade quitting, a resume, an in-session `/resume` or a fork that
  leaves the session, a turn only found again after a restart, and any end the app cannot tell apart from these.
  A session another tab, a run or its provider still holds is not over.
- **No session of kind Yours is ever moved to Done or Done–skip/Failed** by the app.
- **A turn** starts with a message of the user's, or when the agent goes on from something else that asked it to (a
  finished background task).
- **Once per data folder**, when the status Finished is new to it and every open tab is known, an Active session
  in no open tab becomes Finished; one that a tab with no session known may hold stays.

**Kinds.** The app finds what sort of session each is, by the first of these that holds; the user can set another by
hand, which moves no status: the new kind's rules hold from the next event on.

| Kind | The session |
|---|---|
| **Test** | started in a temporary folder or a test workspace (a folder named `pomade-test…`), the open workspace aside; its transcript is not copied |
| **Crew** | is an agent provider's (§2.10) |
| **Job** | begins with the app's own message that starts an analysis of sessions, whoever writes in it later; or was started by a Runner job's run, whose prompt is the only message in it; with one of the user's own that one is Yours |
| **Background** | was run only by a script (`claude -p`), with nobody watching |
| **Yours** | is any other |

- **Done–skip/Failed** is excluded from cost roll-ups (a toggle includes it), and readers like
  the Session Analyzer treat it separately.

### 2.5 Names

- **A session's name is its tab's name, in both directions.**
  - Renaming in the app changes the tab title.
  - Double-click-renaming an agent tab renames the session.
  - A title another app gives an agent tab names its session when the session has no name; it never
    replaces a name.
  - Restored tabs show their session's name.
- **There are no automatic names.** Claude's `aiTitle` is ignored.
- **An unnamed session:**
  - its row shows the first message in grey
  - its tab shows the default title in italics with an "unnamed" dot (e.g. after `/clear`)

### 2.6 Project attribution

In order:
1. **Move to project** override, if set.
2. **The place its agent provider reported** (§2.10): a project that exists; for a group, the
   **Workspace**, whatever the folder, and never split over projects.
3. **The project of the Pomade tab that first ran it** (`launchedFrom`), when known. A tab in the
   Workspace scope means the session belongs to the **Workspace**, in no project: ad-hoc
   questions, work on the workspace itself.
4. **The deepest project whose root contains the start folder.**
   - If several projects share that root, the session shows in each, with a "shared folder"
     marker.
5. **The record's last project**, if it still exists (a project folder moved, so no root holds
   the start folder any more).
6. **None of the above** → the **Workspace** bucket.

Also:
- The detail panel shows the start folder relative to the project root ("started in `docs/`").
- Every agent counts, whether or not it's connected to the project.
- A session created after the first run, never bound to a Pomade tab and no agent provider's (§2.10)
  is marked **"outside Pomade"**: in the lists only when its kind is Yours, in the detail panel for every kind but Job. Its live state is always Closed.

### 2.7 Sessions tab

The tab has two layouts and moves between them by selection: the **table** while no session is
selected, the **list with the detail panel** once one is.

**Both layouts**

- **Scope** is chosen beside the title, from a menu: **All projects**, any project, or "Workspace (no
  project)", the Workspace bucket. It starts on the tab's project, and on all projects in the Workspace
  project's tab; the list of all projects names the project on each row. Choosing never changes the
  project in front.
- **Links** to a session, or to a list of them, open in this tab when its list shows them, else in the app's
  second tab of the same project, **Agents · All projects**. A link to another page of the same tab leaves a
  way back, **Back to <page>**, to the page as it was left. Only opening or resuming an agent session may
  change the project.
- **Header:** "Sessions", the scope's name, the session count and the sum of ~$ est.
  (Done–skip/Failed left out).
- **Statuses**, in order: Active · On hold · Finished · Done · Done–skip/Failed. Rows are sorted by last
  activity, newest first. Finished, Done and Done–skip/Failed show their latest 10 with "Show all N" when
  they hold more than 12.
- **Marks:** status is a small colored square with a sign of its own — Active full, On hold two bars, Finished
  hollow, Done a tick, Done–skip/Failed a dash; live state is a round mark — a spinner for Working, a red disc
  with "!" for Needs you (a crashed session too), an amber dot for Waiting, a grey ring for Idle, nothing for Closed.
- **Name:** the kind's grey icon (none for Yours; no column of its own); the session's name, or when it is unnamed, in grey, the first message — for one that leads an analysis what it does, "Session analysis" or "How we work" (`titleFrom`); a fork mark;
  chips for an unattended run (its job's name), "shared folder" and, on Yours only, "outside Pomade". A chip that does not fit is left out.
- **The mark** of a session an agent provider runs (§2.10): a chip after the agent's name with
  the task's label ("claude [QUIZ-3]"), or the role's for a session on no task
  ("claude [First mate]") — purple when it was reported for a group, the accent otherwise. The tooltip
  says it in full: "Crewmate · QUIZ-3, started by Crew", "First mate · <group>, …". A long label is cut.
- **Context %** is a bar with the number: amber from 75 %, red from 90 %. A model missing from
  the price table shows "—" for context and cost.
- **The note** sits under its row.
- **Search** covers names, the first and last message, the last agent answer, notes, and of a
  provider's report the task's label and title and the role's label; a match
  outside what the row shows adds a snippet line under it ("Last message: …"), and matches are
  highlighted. **Filters:** agent, kind, who started the session, folder (relative to the project in a
  project's list, to the workspace in any other). **Started by** offers Anyone, Me and each
  provider with a session of the tab, by its agent's name; an unattended run is neither the
  user's nor a provider's. Like Agent and Folder it always shows, with Me alone while there is no
  provider. In a narrow tab the search takes a line of its own, the Folder button is its icon and the match count leaves.
  While a search or filter is on, the toolbar shows the match
  count and "Clear".
- **Selecting several:** the row's checkbox, Cmd+click, Shift+click or Shift+arrows for a range,
  Space, Cmd+A. While rows are checked a bar replaces the toolbar: "N selected", **Set status**
  with the five statuses, **Kind**, Clear; as tall as the toolbar at every width. Bulk sets no note.
- **Changing a status:** the detail panel, the bulk bar, the row menu (right-click, or ⋯ on
  hover), or dragging rows onto a status (a group header, a status tab). Every change shows a
  toast with **Undo**.
- **Changing a kind:** the detail panel, the bulk bar or the row menu, with "Let the app decide" once the user set
  one; a toast with **Undo**. No status moves.
- **Keys:** ↑ ↓ move, Space checks, 1 to 5 set the status of the checked rows, else of the marked one, Enter opens the page or tab, or resumes, F2 renames, `/` focuses search, Esc
  clears the checks, then closes the detail panel.
- **Empty states:** no sessions in this scope; nothing matches (with "Clear search and
  filters"); a line in each empty status.
- **Sessions hidden from the tab** — those that hold only a `/clear` — are left out of the
  rows, counts, sums, search and filters; the header says "N hidden", and clicking it shows them
  in their groups, dimmed, with a "hidden — no messages" chip, until clicked again. The header's
  count and sum never take them. Live now lists their agent tabs all the same.
- The colors are Pomade's theme's, changed live; there is no theme setting here. In a Pomade that says only light or dark, the kit's own light or dark. The panel leaves its page unpainted, so that Pomade's background shows behind it. One density.
- Deep reading = Resume. There is no transcript viewer.

**Table — nothing selected.** One scrolling table over the full width:

- A column header, then five collapsible groups with sticky headers; each header carries the
  status mark, the count and the group's ~$ sum (Done–skip/Failed: "not in totals"). No group is
  ever hidden.
- One 28 px line per session: checkbox · live mark · name · project (all projects) · agent ·
  model · effort · context % · ~$ est. · last active · Open/Resume and ⋯ on hover.
- As the tab narrows, columns go in this order: effort → model → ~$ est. → context % → agent.
  The name and last active always stay. Once the agent has left, the mark follows the name, before
  the other chips.

**List with the detail panel — a session selected.** Clicking a row selects it and the tab
becomes two panes:

- **Left, the list:** status tabs with counts on top (the selected session's status is the open
  tab); below, that status's sessions as two-line rows — name, agent and last active; then
  project (all projects) · agent and its mark · model · effort, context % and ~$ est. While a search or
  filter is on, the list shows the matches of every status, grouped, instead of one tab.
- **Right, the detail panel**, over the rest of the width:
  - the name (click or F2 to rename in place) and close, both in sight while the rest scrolls
  - live state and since when, or last active; for a crashed session when it crashed, and **Dismiss**
  - **Open tab / Resume · Rename · Move to project**; for a session with a page in its provider's app the
    first is that page, named after the role ("Open first mate"), here, in the row and its menu, on Enter and on a double-click. A
    session for a group has no Move to project: it belongs to no one project
  - for a session a provider runs, its mark in full and a link to the session that started it: "Crewmate ·
    QUIZ-3. Started by First mate · Learning."; "Run by Crew." when none is named; no link to one that is
    not listed
  - notes for a Runner-started session, a fork (with a link to its parent), a shared folder,
    outside Pomade
  - **Status** as five buttons, under them why the app moved it, when it did, and the one-line note field
  - facts: kind, project, started in (folder relative to the project, "Project root" at the root itself;
    branch), started, last active,
    days active (a group's session only: the days it spent anything on, over its whole life), agent and provider, model and effort, context %, ~$ est. and how much of it is the sub-agents'
    ("~$42.00 · sub-agents ~$31.00"; nothing added when there are none), session ID with a copy button
  - **Sessions it started,** when there are any, with their number and ~$: each with its live mark, name,
    mark in full, ~$ and last active, those it started in turn indented under it; at work first, then the
    latest; more than six show as the first 5 until "Show all N". What an earlier session of the same member started, before a
    `/clear`, is among them. A click shows the session, in **Agents · All projects** when this list does not hold it
  - first message, last message, last agent answer — long texts are clamped, "Show more"
    expands in place
- Closing the panel (its ×, or Esc) returns to the table.

### 2.8 Live now panel

- **Header:** "Live now" with "2 need you · 1 waiting", or "N running" when neither is; under it the **Sessions** and
  **Roster** buttons.
- **On top, the sessions that work for a group,** as an agent provider reported them (§2.10), in an agent
  tab or run by the provider itself: a section
  per provider and role, titled with the role's own label for several ("First mates"). No role is known by name.
  - Row, two lines: the provider's icon, the group's name and since when; then the live state and how many
    of the sessions it started, at any depth, are Working: "3 crewmates working", "4 sessions working"
    over several roles. A session's id changes after `/clear`: what any session of the same member
    started counts.
  - Needs you → Waiting → Working → Idle, then the most recent.
- **A session a provider reported on a task or in a project has no row** and is not in the counts or the
  badge, whatever it needs: the provider tells the user of it. A report that comes after the tab is live
  takes the row away at once.
- **Every other running session, and each whose agent crashed**, grouped by project, the active project first with a "current"
  tag; clicking a group header switches to that project.
  - Within a project: Needs you → Waiting → Working → Idle, then the most recent.
  - **Waiting** (amber): the agent ended its turn and the user has not looked at its tab since. Once seen it
    is Idle (grey).
  - **A session whose agent crashed** stays, in Needs you, until the user opens it (it resumes in a new tab), sets another status on it, dismisses it with
    the row's × or closes the dead tab it left; a restart keeps it. Neither the crash nor the × changes its status. A quit agent, a closed tab and Pomade's own quit leave no row.
  - Row, two lines: the name (or the first message in grey) and since when; then the live state
    in words and the agent.
  - Unattended runs show ⏱ and the job name.
- **Click a row:**
  - an agent tab → Pomade switches to its project and focuses the tab
  - a Runner run → its attached terminal tab opens
  - a crashed session → it resumes in a new tab
  - a session that works for a group → the page its provider reported opens. Without a page, its tab is
    focused; a group's own session and one its provider runs are in no tab strip, so the session opens in the
    Sessions tab instead. A
    line above the limits says when nothing opened, with the reason on hover.
- **The Agents icon's badge** counts the rows in **Needs you**, in red; only when there are none, those in
  **Waiting**, in amber. The backend keeps it, so it is
  right from Pomade's start, before the panel was ever opened.
- **Nothing running:** "No agents running".
- **Limits,** under the list and above the Background line: each account's limits (§3.9). The section
  folds, remembered on this Mac; each account in it folds on its own and starts folded.
- The red unread dots on tabs and the per-project counters are the platform's and stay as they
  are.

### 2.9 Work sessions

A **work session** is a session that counts. Every count and sum the app shows — the week
roll-ups, an agent's sessions per project — is over work sessions, and one rule in one place in
the code decides it: every session is a work session unless its status is Done–skip/Failed.
The window a view counts over ("this week", "the last 90 days") is that view's own.

**Tokens and ~$ count when they were spent.** A session belongs to a window when it was active in
it, and gives the window only the turns that ran inside it: one taken up again after two weeks adds
this week's turns to this week, not its whole cost. A sub-agent's turns count when they ran, but do not make its
session active: one whose sub-agents worked on into the week adds to the week's ~$, not to its sessions. A day is the user's local calendar day. The
parse index keeps usage per quarter of an hour in UTC, the finest step any time zone's midnight
falls on; the zone comes with the question, so a daylight-saving change or a Mac that moved needs
nothing parsed again. A model without a price leaves the days it ran on without a cost, not the others. Money no turn
accounts for (§2.3 "Claude Code's own total") counts on its day and in its week like a turn, without tokens.

### 2.10 Agent providers

An app that runs agents (Crew first) reports its one agent and its sessions; this app calls no
provider. A session then has two facts: the agent that ran it (`summary.agent`, unchanged: it counts
once) and what the provider said of it (`Session.reported`): the role, a provider's own id with its
labels, never one of a fixed list; who is at work; the task; the group; the session that started it, so a chain has any
length; the page that shows it.

- What is told is kept in the app's data folder and stays when the provider is closed or removed.
- Whether the provider's app is there is known by its report in this launch of Pomade.
- **A session the provider runs itself**, in no terminal, is live from the report that says so to the one that
  doesn't, a third source of live state (§2.4). It is never kept in a file: when the provider stops, or this
  app starts again, nothing is live that nobody reports.
- A session without a transcript is kept with its usage and shown nowhere yet. One with a transcript is the
  transcript's: what its provider says it spent is not read.
- **A folder of its own.** A provider may keep its sessions' sign-in, instructions and transcripts in one folder
  under `Agents/`, which it names with its agent. That folder is no agent: not in the Roster, in no "+" menu,
  and no folder to re-link an orphan to. The agent that ran its sessions is the provider's own, so they count on
  the provider's card and under no agent of the roster; the ones the provider has not reported count there too,
  in no role. **An agent the user set up is never taken**: one whose `agent.yaml` was edited or cannot be used,
  one another agent's profile points at, one whose command the user's shell knows.
- The Roster shows the agent while the provider is there (§3.3), with the numbers of its sessions.
  They are the same work sessions the agents that ran them count (§2.9): a view of a part, never added to a
  total.

The calls, the read and the rules: [CONTRACTS](contracts/agent-providers.md#agent-providers) "Agent providers".

## 3. Roster

### 3.1 Agents

- **Built-ins:**
  - `claude`: Claude Code, config `~/.claude`
  - `codex`: Codex, config `~/.codex`
- **Folder agents:** one per `<workspace>/Agents/<name>/` that holds a `CLAUDE.md`. Folders named
  `_shared` or containing `template` are skipped. All folder agents are Claude Code instances run
  with `CLAUDE_CONFIG_DIR=<folder>`. A folder that is an agent provider's own (§2.10) is none.
- **Names:** the built-ins show as Claude and Codex, a folder agent as its id — its folder's name, until a re-link
  points it at another folder.
- **Each agent's launch command is its shell alias**, e.g. `claude-libra`. Pomade types it into
  an interactive shell.

### 3.2 `agent.yaml`

One file per agent: `<workspace>/Apps/pomade-agents/agents/<id>/agent.yaml`. The folder leaves
room for future per-agent files (custom modes, own harness).

```yaml
id: claude-libra
provider: claude               # claude | codex — Pomade's roster names
kind: folder                   # builtin | folder
configDir: Agents/claude-libra # workspace-relative; builtins: ~/.claude, ~/.codex
command: claude-libra          # what Pomade types to launch it
role: A meticulous librarian for the Knowledge vault.
tags: [knowledge, vault]
hidden: false
modes:
  normal: { enabled: true }
  full-autonomy: { enabled: true }
```

- **Model and effort aren't stored here.** The provider's own config is their single truth:
  `settings.json` for Claude Code — `model`, and the effort kept for that model in
  `modelSettings` —, `config.toml` for Codex.
- **Absent keys:** no `tags` is none, no `hidden` is `false`; a mode absent from `modes` is not
  enabled.
- **First sight** of an agent with no file — on the first run, and for every agent folder added
  later — creates its file:
  - from Pomade's folder scan
  - plus `.pomade/agents.json` (command overrides, hidden agents)
  - plus a role line pre-filled from the first sentence under `## Role` in the agent's
    `CLAUDE.md`
  - A folder another profile names as its `configDir` belongs to that profile: no second file.
- **A file is never written over** when the app cannot use it (broken YAML, a malformed key): the
  Roster reports it, and the agent answers from its first-sight values until it is fixed.
- **Orphans:** a folder agent's `agent.yaml` whose `configDir` no longer exists (the folder was
  renamed outside the app). It stays out of the "+" menu and launches, and is shown on a card, with
  **Re-link** to an unclaimed agent folder or **Remove**. A built-in is never an orphan.
  - **An unclaimed agent folder** is one no profile has made its own: none names it but the
    first-sight profile written when it appeared, still as written — the case of a folder renamed
    outside the app. Re-link points the orphan's `configDir` at it and drops that first-sight
    profile; the agent keeps its id. Its toast offers Undo, which puts both profiles back as they
    were.
  - **Remove** deletes the orphan's profile (its `agents/<id>/` folder), the alias line the app wrote
    for it in `~/.zshrc` and its project connections, never an agent folder, after asking in place.
- **Deleting an agent** (a folder agent, from its page's ⋯ menu, after a popup asks): its sessions are copied first, then
  its folder goes to the Trash, then what Remove deletes. Refused while anything runs with it. Its sessions stay in
  Sessions; Resume is off, since no agent is left to resume them.
- **Known limit:** command edits made in the app don't reach Pomade's `.pomade/agents.json`. The
  platform's fallback (§3.7) uses the last commands it knew itself.

### 3.3 Roster tab

One entry per agent, in two views the user switches between with two icon buttons left of
**New agent** — **cards** and a **list** — the choice remembered on this Mac. The agent of each agent provider
that is there (§2.10) has an entry too.

- **Header:** the agent count, providers' agents included; this week's work sessions (§2.9) and ~$ across agents,
  each session once: a provider's are in the numbers of the agents that ran them; the accounts'
  limits (§3.9); the view switch; **New agent**; the gear of the app's Settings (§3.8) sits at the
  right of the tab's bar. In a narrow tab This week goes first, then the count, then
  accounts from the end ("+2" says how many), then New agent's label.
- **Order:** the built-ins first, then the providers' agents, then by id. Hidden agents are in their own collapsible section
  at the end. An orphan and an agent with an unusable `agent.yaml` stay in place, marked.
- **A card shows:**
  - name (a link to the agent's page), provider, default model + effort
  - role line and tags, both edited in place → `agent.yaml`. Hovering or editing them never moves
    the rest of the card.
  - **Connected to** (below)
  - last active
  - this week: work sessions and ~$
  - with two or more Claude accounts, the agent's **Account** and what is left of it (§3.9)
  - **Start session ▾** · **Sessions** · **Open ›** (the agent's page); a ⋯ menu with Open agent
    page and Sessions (the list row's way to them), then Clone…, Hide / Show in the "+" menu, Open
    CLAUDE.md, Open agent.yaml. The buttons stay inside the card at every width.
- **A list row shows** the same without tags: name and role line, provider and model, Connected
  to, last active, this week, **Start session ▾** and the ⋯ menu.
- **Connected to** — one field, the projects whose "+" menu offers the agent (the project
  setting: Pomade stores it, the app reads and writes it through `pomade:E-030`):
  - the total first, then the top projects in brackets: `8 (■ pomade-agents, ■ Pomade, …)`
  - ordered by the agent's work sessions in the project over the last 90 days, most first;
    connected projects without one follow in sidebar order
  - a card shows as many names as fit, up to three; a list row one, two when the row is wide.
    A long name is cut with "…"; the total and the brackets are never clipped; `…` before the
    closing bracket says more are connected than shown; the tooltip lists them all
  - a project that offers every agent (`["*"]`) counts
  - connected to every project: `All 12 (…)`; to none, and with no workspace open: "No projects"
  - the field is a button: it opens the agent's page on its Projects tab
- **Start session ▾:** the mode (Normal / Full autonomy — only the enabled ones; no choice when
  only Normal is), then the project: connected ones first, then the others, then the Workspace.
  Off for a hidden agent (Pomade launches only what its "+" menu offers) and an orphan.
- **Sessions:** the Sessions of all projects with the Agent filter set.
- **Orphan:** **Re-link** to an unclaimed agent folder, or **Remove**.
- **A provider's agent** shows what its provider reported — icon, name, role line — and:
  - the agents that ran its sessions, by name, each a link to its page, and that its sessions also
    count under them. "Pomade app" while it has none, or when all of them ran in its own folder. It runs with their settings, and says so, until it names a
    settings page of its own
  - that small background calls aren't counted. It claims nothing of the rest being complete
  - last active; the days active this week; this week's work sessions and ~$
  - this week's ~$ split by role: a bar, each part as wide as its share, and a legend. A role without a known ~$ has no
    part in the bar, and its sessions in the legend. A list row has the split as text in place of the role line.
  - **a role's colour** goes by its place among all the provider's roles, in the order of their first
    sessions: a role that began with a session for a group is purple, like the marks of such sessions; the others take
    accent, teal, amber, green, red, blue, then the same darker. No role is known by name.
  - **Settings**, beside Sessions, when it named a settings page: opens that page of the provider's app. In a list
    row it is the gear alone.
  - a click anywhere else opens the Sessions of all projects filtered to what it started. It has no Start session, no page and no ⋯ menu,
    and is in no "+" menu: the provider starts its sessions itself.
- **No workspace open:** the two built-ins, read-only.

### 3.4 Agent detail page

Route `roster/<agent>/<tab>`. A header — name, state chips, provider, model, the launch command,
**Start session ▾**, a ⋯ menu (Clone…, Hide, Open CLAUDE.md, Open agent.yaml, Delete agent…) — over tabs:

| Tab | Content |
|---|---|
| Overview | role and tags (edited in place), provider, launch command, config folder, `CLAUDE.md` (opens in Pomade's editor), the profile file, last active, this week |
| Skills | the agent's `skills/` entries grouped by skill folder (§3.8), then its own. On/off = create / remove the symlink; an own skill (a real folder) has no switch. **Add skill** from the catalog of the skill folders; "also in" other agents. A link into a folder no longer listed shows under that path, marked |
| Projects | where the agent is offered and where it worked (below) |
| Model & modes | default model + effort, edited in the provider config (only those keys change; `codex` read-only); §3.5's modes with a switch for Full autonomy (Normal is always on) and each mode's launch line, read-only, with Copy |
| Permissions | permissions, MCP servers and plugins, read-only; **Open `settings.json`** |
| Memory | the projects the agent has `memory/` for; open a memory file |
| Sessions | this agent's sessions across all projects, a Project filter, **Open in Sessions** |

**Projects tab.** One table: **Project · Sessions (90 d) · Last session** — the count is of work
sessions (§2.9) in the last 90 days. Connecting is edited here; it is the same data as the
project's own settings.

- **Connected:** every project that offers the agent, under the sidebar's groups, ordered inside
  a group by the count. **Disconnect** on a row; a project that offers every agent (`["*"]`) is
  connected and locked.
- **Not connected:** the other projects, each with **Connect** — first those the agent has
  sessions in (Start session launches anywhere, and a disconnect keeps the history), by count;
  the never-used ones behind **Show all projects** when there are more than five.
- Connect and Disconnect offer Undo. A click on a row opens the Sessions tab with that project
  as its filter.

### 3.5 Modes and launch specs

| Mode | Claude Code | Codex |
|---|---|---|
| Normal | the agent's own settings, no flags | default approvals |
| Full autonomy | `--dangerously-skip-permissions` | `--dangerously-bypass-approvals-and-sandbox` |

- **The modes come from the provider and are listed in `agent.yaml`**, each with its own
  arguments — the shape Pomade's "+" menu reads from `roster.list`, with no translation.
- A disabled mode is offered nowhere: not in the "+" menu, not by Runner.
- **A launch spec** = the command line for an (agent, mode, resume id or new session id?, model?, effort?, prompt?)
  combination, with the id the session will have and what to type to end the agent. Pomade's "+"
  menu and Runner both build their launches from it. Claude Code takes a new session's id
  (`--session-id`); Codex cannot, so a caller finds that session with `sessions.find`.
- **A named model and effort** go in as each CLI takes them — `--model`, with `--effort` for Claude
  Code and `-c model_reasoning_effort=` for Codex — the forms Pomade gives an `agentTabs.launch` that
  names them. The named model wins over one in the mode's arguments. Without them the agent runs on
  its own settings.
- Custom modes are not in the app (§10).

### 3.6 Creating an agent

**Claude Code agents only.** A page of its own, route `roster/new`.

1. **Form,** in this order:
   - **start from**: the blank template `Agents/Claude Agent Template`, or **clone** a folder
     agent (a built-in is never cloned: its config folder holds history and credentials). A clone
     pre-fills the role line, tags and projects; the name starts empty.
   - **name**: `[a-z0-9-]`, starting with a letter or digit, checked while typed. Refused if the
     folder exists, or if `zsh -ilc 'type <name>'` resolves (an existing alias or command) — but for the alias
     the app itself writes for that name, which without its folder is a leftover.
   - **provider**
   - **role line** (required)
   - **tags**
   - **connect to projects**
   - beside the form, "Create will": the exact steps for the current choices.
2. **Create,** in place, as a list of steps that tick:
   - Copy the template, or the source agent's identity and config: `CLAUDE.md`,
     `settings.json`, `skills/` links, `plugins` link. A clone never copies `projects/`,
     sessions, memory, history, caches or `.claude.json`.
   - Link every `Agents/_shared/skills/*` that's missing.
   - Write `agent.yaml`.
   - Connect the projects.
   - Append `alias <name>='CLAUDE_CONFIG_DIR="<abs folder>" claude'` to `~/.zshrc` (always, once),
     then verify it resolves. When it does not, that step is marked, everything else stays
     created, and the page shows the line to add with **Check again**.
3. **Done:** the page stays, with
   - an agent tab opened by Pomade with the new agent in the first connected project — in the
     Workspace when none is connected
   - a copyable prompt for after `/login`: *"Use the creating-claude-agent skill to set up
     <name>: role …, tags …"*
   - **Go to its tab**, Open its page, Back to Roster
   - The card and the page show **Needs login**, with the prompt to copy, until the agent's first
     session exists.

### 3.7 The "+" menu and the clock icon

- **With the app installed,** Pomade reads the roster from it through the broker
  (`pomade:E-033`): the agent list, commands, enabled modes, hidden agents.
- **When the app is absent or not responding,** Pomade uses its own folder scan +
  `.pomade/agents.json` (PLATFORM rule 7). A broken app never empties the "+" menu.
- **With the app installed,** the clock icon opens the Sessions tab. Otherwise it opens Pomade's
  built-in history dialog.

### 3.8 Settings and skill folders

The app's own settings: a page at route `settings`, opened by the gear at the right of the
tab's bar, kept in `settings.yaml` (§4).

- **Accounts** and **Models by difficulty:** what the choice of a model follows (§3.10).
- **Skill folders:** the workspace folders the skills catalog reads, subfolders included —
  `Agents/_shared/skills` and `Knowledge/_skills` from the start. Each shows how many skills it
  holds and how many links from how many agents point into it; **Add folder…** picks another;
  **Remove** warns when links depend on it and keeps them.
- An agent's own `skills/` folder is always read.
- **Sessions to watch:** every session found, from the start, or only the workspace's (§2.2).
- **Transcript folders:** the agents' own, always read, and those the user adds by a path, inside the workspace or not. One is refused with
  the reason: no folder, not readable, no transcripts in it, read already (or inside or around one that is), or the app's own copies.
- **Archive old sessions:** off from the start (§4). It is on only while `settings.yaml` can be read and says so.
- **Knowledge graph:** the folder it is in, `Knowledge/02-Graphs/Test` from the start, so that no run writes into a graph beside it before the user names that one. Another is taken when it holds a graph that matches
  [its shape](KNOWLEDGE-GRAPH.md) or is empty; else it is refused with the reason and left as it is. It is typed on the page, or named in `settings.yaml`.
- **Analysis:** whether and when Done sessions are analyzed by themselves, which is written to Runner's job file; how many sessions and documents a run takes; the projects whose sessions are read for the user's language.
- **Map of the graph:** its look, night sky, ink on paper, or by Pomade's theme (night sky in a dark one, ink on paper in a light one), which it is from the start; the nodes and whole kinds that are hidden; whether the user's own node and what is linked to nothing are shown, both not from the start.

### 3.9 Limits

What each account has used of its subscription's limits, for Claude and Codex accounts. A limit belongs to an
account, not to an agent: agents signed in to one account share one entry and one read.

- **Source.** The user's own Claude Code: `claude auth status` says who an agent is signed in as, and
  `claude -p "/usage"` what its account has used. The latter takes no model turn, spends no tokens
  and keeps no session. For Codex, the user's own `codex app-server`: `account/read` and
  `account/rateLimits/read`, one short run each, no model turn and no session. The app reads no login itself.
- **Apart.** Claude's and Codex's agents are read side by side; one that fails or hangs neither delays
  nor blanks the other. On a Mac without the `codex` command nothing is said of Codex.
- **When.** At start, every 5 minutes and on **Refresh**; one round at a time, one read per account.
  Nothing waits for a read: every answer is what was read last.
- **A window is named by its length:** 5 hours, a week, 30 days — a plan has the ones it has. An unused
  Codex window whose reset only moves with each read is **not started** and has no reset time.
- **A read that fails** keeps the account's last numbers with their time. Numbers older than 30 minutes
  are unknown, never zero. Codex also records its limits in its sessions' transcripts: when it cannot
  be read, the last record stands in if it is newer, and is as old as the record is. A record of
  another plan, or of a sub-agent, is not used.
- **An account's name** is the one the user gave it in Settings (§3.10), else its provider's while it is
  the provider's only account, else its e-mail. Claude's accounts come first, then Codex's.
  An e-mail goes to the app's screens and `limits.list` only: no file, no log, no event.
- **On no account:** an agent is **not signed in**, has **no subscription** (an API key, a cloud
  provider, or a login Claude reports no limits for), or **could not be asked**. These are told apart.
  A known missing login shows as the chip **Not signed in** in place of Needs login, on the card, the
  list row and the agent's page.
- **In short** — the Roster's header, a card, a folded account in Live now: `23% left · 3 d`, the share
  left of the account's longest limit and the time to its reset. A shorter limit that is at least 75 %
  used, and more used than the longest, stands in its place. A limit of one model never does while the
  account has one of its own.
- **In full** — the popover of the Roster's header, an unfolded account in Live now: every limit with
  the share **used**, a bar and its reset. Amber from 75 % used, red from 90 %.
- **Runs out.** A limit whose pace so far uses it up before its reset says "runs out Thu 26 Nov"
  instead of the reset; not before a tenth of its span has passed.

The calls run in an empty folder under the app's state folder, with an environment made from a short
list, so no project's settings and none of the backend's own `CLAUDE*` and `CODEX*` variables take part. `claude`
and `codex` are the ones the user's shell finds.

### 3.10 Choosing a model

Any app asks for an agent and a model by how difficult the work is, and gets one that has room, with
the reason (`models.choose`, §5). The bands and the fallback order are Infinitary's.

- **Four levels,** each standing for one model, which Settings › **Models by difficulty** changes:

  | Level | Called | From the start | Falls back to |
  |---|---|---|---|
  | `low` | Simple | Haiku | Normal, Hard |
  | `medium` | Normal, also when no level is given | Sonnet | Hard, Simple |
  | `high` | Hard | Opus | Normal |
  | `premium` | On demand | Fable | Hard, Normal, Simple |

  No level falls back to On demand: only a request that names it reaches it. A level falls back only
  when no account has anything left for its model.
- **No app asks by level:** the map is kept for one that will, and Settings marks it **Not connected yet**. Crew
  has its own levels and its own map, and asks for a model by name.
- **A model named by the caller** is honoured or refused, never swapped for another.
- **Accounts rank by band,** then by the share left, then by the roster's order. The bands: lasts through
  its resets; would run out first at the pace so far; a tenth or less left; not known. A limit that
  bounds one model counts for that model only.
- **Not known** is a reading older than 30 minutes, one that failed or is still to come, and one whose
  reset has passed since. It is neither zero nor full: such an account comes last, and the reason says so.
- **A spent account serves nothing,** also when it has paid usage past its plan: money is spent only by the user's own hand.
- **The agent** is one signed in to the chosen account: the built-in one, else the first in the roster's
  order. A hidden agent is chosen only when the caller names it. Codex agents are not chosen.
- **In a project,** when the request names one, only agents its "+" menu offers are chosen.
- **The project roster** (`roster.options`) shows another app every agent of a project with its models, their efforts and its account,
  and why one cannot be started now. The chooser decides that for each agent and model, so the project roster and the choice
  never disagree. The Agents app offers, the other app decides, Pomade starts.
- **Models and efforts:** Claude Code's are one list in the app. Codex's are what `model/list` of `codex app-server`
  answers for the account, read after its limits and once an hour; unknown until read, never an empty list.
- **Settings › Accounts** names an account, and has its switch **Allow automatic starts**. The first Claude
  account ever seen starts on, every later one off. The switch binds every choice, also one among agents the
  caller names; it does not touch an agent the user starts. A Codex account has a name only.
- **A start right now,** beside each level, is the chooser's own answer.
- **When nothing can be chosen** the answer is a refusal with its reason and, for used-up limits, the time of
  the first reset that would allow a start.

Names, switches and the map are in `settings.yaml` (§4), an account under its opaque id. No e-mail is
written there, and none is in an answer of `models.choose` or `roster.options`: a reason names the account by its given name,
else by the agent's id.

## 4. Data model and files

What the app keeps — agent profiles, session names, statuses and notes, its settings — is in the
workspace, under `<workspace>/Apps/pomade-agents/`. Its caches are machine-local, in Pomade's user
data (`app-state/pomade-agents/`).

| What | Where | Synced |
|---|---|---|
| agent profiles | `<workspace>/Apps/pomade-agents/agents/<id>/agent.yaml` | yes |
| session records | `<workspace>/Apps/pomade-agents/sessions/<session-id>.yaml` | yes |
| app settings | `<workspace>/Apps/pomade-agents/settings.yaml` (`adoptedAt`: the first run; `finishedSince`: the once-only move into Finished, §2.4; the skill folders, which sessions are watched, the added transcript folders and the archive's switch, §3.8; the accounts and the models by difficulty, §3.10; how many sessions and documents a run of the analysis takes, and what "how we work" optimises for; `languageOff`: the projects whose sessions the language stream leaves out) | yes |
| what agent providers reported (§2.10) | `<workspace>/Apps/pomade-agents/reports/<session-id>.yaml`, `providers/<app-id>.yaml` | yes |
| copies of the transcripts: every session's but a Test one's (§2.4), hourly and at once when it becomes Done, with its sub-agents', compressed; never in git | `<workspace>/Apps/pomade-agents/sessions/<agent>/<session-id>.tar.gz`, `.json`; `<agent>`: the roster id, `_other` when it is unknown or cannot name a folder | yes |
| the analysis database: the facts of sessions, how far each stream has read, the runs and their works, every find, the user's marks, the texts of the documents, the suggestions with each step the user took, the notes ([analysis](modules/analysis/index.md)); never in git | `<workspace>/Apps/pomade-agents/analysis.sqlite` | yes |
| the user's own texts for the language stream, each with an optional `<file>.about.yaml`; never in git | `<workspace>/Apps/pomade-agents/documents/` | yes |
| which providers reported in this launch of Pomade | `<userData>/app-state/pomade-agents/providers.json` | no |
| what the archive removed on this Mac, and since when it has seen the done sessions whose records name no date | `<userData>/app-state/pomade-agents/archive.json` | no |
| the knowledge graph (`graphFolder` in the settings) | `<workspace>/Knowledge/02-Graphs/Test/`, or the folder named | yes |
| the index for its search, made from it | `<userData>/app-state/pomade-agents/graph-index.sqlite` | no |
| where everything stands on its map, for the last 40 choices of what is hidden; made again when it is gone, but what came later may then stand elsewhere | `<userData>/app-state/pomade-agents/graph-map.sqlite` | no |
| the agents that lead runs of the analysis, in the app's keeper ([leads](modules/analysis/leads.md#the-record)) | `<userData>/app-state/pomade-agents/leads.json` | no |
| the crashes neither resumed nor dismissed (§2.8) | `<userData>/app-state/pomade-agents/crashes.json` | no |
| parse index, stats cache | `<userData>/app-state/pomade-agents/` | no |

**The agents' own folders.** Transcripts are read there and never changed or renamed. The app writes a session's files into
an agent's folder in one case: before a resume it puts back, from its copy, those that are gone (`CopyStore.putBack`),
never over a file that is there. It deletes them in one case: the archive.

**The archive** (`src/backend/archive/`), while the user has it on, removes the originals of sessions that are over; their copies stay, and so
do their rows. Every doubt leaves a session whole.

- **Which** (`rules.ts`): Done or Done–skip/Failed for 3 days, by the record's `moved.at` or the last activity, whichever is later. A record
  without that date counts from when the app first saw it done. The kind it has and the kind the app finds must both
  be Job or Background: never Yours, never Crew; a Test one has no copy. Never one without a usable record, an agent provider's, or one in a
  folder the user added.
- **When** (`archive.ts`): Pomade has been connected for a minute and every tab is known; no tab in any state, Runner run or
  provider has the session, nor one with no session known in its folder; it has no crash the user has not seen to (§2.8); none of its files was written in the last day; and it was not
  just resumed. Each is asked again up to the last file.
- **How** (`removal.ts`): the copy is brought up to date and read from the disk to its end; what is on disk must be plain files with one
  name, at their very places, each in the copy and equal to its hash there; the same files must still be there, untouched, right
  before they go. Then those files are removed, and the session's own folders that are empty.
- **Cut short:** the copy is whole before the first file goes, and the transcript goes first. So from then on the session is read from
  its copy, a resume puts back all that is missing, and the next round finishes the rest by the same rules. When something changes in
  the middle, what was removed is put back.

**Session record.** One per session, written the first time the app sees the session and on
every change:

```yaml
id: 7b5c3451-0370-4bf9-b6fd-617d56545a78
provider: claude-code            # claude-code | codex
agent: claude                    # roster id
name: G4 agents grill            # absent = unnamed
status: active                   # active | on-hold | finished | done | done-skip
moved: { to: active, why: new-turn, at: 2026-11-09T14:31:58Z }  # the last change of status; no why: the user made it
note: waiting for the v0.2.6 test round   # optional
kind: yours                      # set by the user; absent = the app finds it (§2.4)
project: <stable project id>     # effective project (§2.6), the first in sidebar order on a shared root; absent = Workspace
projectRoot: Projects/Pomade     # workspace-relative, refreshed on project rename
projectOverride: true            # set when the user used Move to project
launchedFrom: <project id>       # project of the Pomade tab that first ran it
forkedFrom: <session id>
startedByRunner: { job: Morning summary }   # absent = started by the user
closedTask: { id: quiz-3, madeDone: true }  # its provider's task is closed (§2.10); madeDone: that made it Done
outsidePomade: true              # never bound to a Pomade tab and no agent provider's (created after adoptedAt)
transcript: /Users/…/7b5c3451-….jsonl
cwd: /Users/…/Projects/Pomade
updated: 2026-11-09T14:32:00Z
```

- **Anyone may read these files.** The format skill (§7) describes them.
- **Only the app writes them**, through its UI, its API or its command. That way the tab title
  follows a rename, and event C fires on a status change.
- Derived numbers (tokens, cost, context, messages) aren't stored here. They come from the
  transcript, through the API.

## 5. Published API

Registered with Pomade's broker (`pomade:E-028`). Callers reach it through the Host API. Every
method is in the manifest's `api`; only the two report calls tell callers apart (a report is its caller's), so "Callers" names who
reads a method, not who may. Params, answers and errors: [CONTRACTS](contracts/published-api.md#published-api) "Published API".

| Call | Returns | Callers |
|---|---|---|
| `app.info()` | the app's version, start time, workspace (as Pomade names it and resolved), data folder and state folder | the app's frames |
| `sessions.list({ since? })` | every session, or the changes since `{ epoch, revision }`; `sessions.changed` says when | the Sessions tab |
| `sessions.setStatus({ ids, status, note? })` | sets one status (and the note) on every id; the changed sessions | the Sessions tab, other apps |
| `sessions.setKind({ ids, kind })` | sets the kind of every id by hand, or lets the app decide again with `null`; moves no status; the changed sessions | the Sessions tab |
| `sessions.rename({ id, name })` | names or unnames a session and retitles its agent tabs; the changed session | the Sessions tab, other apps |
| `sessions.moveToProject({ id, project })` | sets the project override, or clears it with `null`; the changed session | the Sessions tab, other apps |
| `sessions.open({ id })` | focuses the session's agent tab, opens its Runner run's terminal, or resumes it in a new tab — not one its provider shows on a page of its own: `{ opened, tabId, session }`; a crashed session is resumed | the Sessions tab, the Live now panel |
| `sessions.dismissCrash({ id })` | takes a crashed session out of Live now (§2.8) and answers the session | the app's own frames |
| `sessions.get({ id })` | `{ session }`: record fields + §2.3 fields + live state + `work` (§2.9) | the command, Runner, git |
| `sessions.lastMessage({ id })` | `{ message: { text, at } \| null }`: the last agent answer as the agent wrote it (Markdown), capped at 4000 characters; `null` while it has not answered | Runner (result cards) |
| `sessions.find({ cwd, startedFrom, startedTo, agent? })` | `{ sessions: { id, provider, agent, cwd, startedAt, lastActiveAt }[] }`: sessions started exactly in that folder (symlinks resolved) within that time window, both ends included; earliest start first | Runner (runs without a pre-set id, e.g. Codex) |
| `sessions.forRepo({ folder, branch? })` | `{ sessions: RepoSession[] }`: sessions whose start folder is `folder` or inside it (a repo or worktree) and, with `branch`, whose recorded branch is that one; newest activity first | git (branch ↔ session link) |
| `sessions.liveIn({ folder })` | `{ live, sessions: LiveSession[] }`: agent tabs, Runner agent runs (`kind: agent`; never script, git or service runs) and the sessions agent providers run themselves (§2.10), running at or below `folder` now, including an agent tab not yet prompted, and, wherever they run, the providers' sessions that change no folder (`cwd: null`); `live` is true exactly when a session with a folder is in `sessions` | git (merge block, In progress rows), `pomade-git` (skip scheduled commit) |
| `sessions.ofTab({ tabId })` | `{ agentTab, session }`: the session bound to the agent tab with that id; `session` is `null` before the tab's first prompt | the command (its default target) |
| `sessions.agentCounts({ weekFrom, projectsFrom, timeZone? })` | per agent with a work session: its last activity, work sessions and the ~$ spent within the week, and per project its work sessions within the window and its last session's time; plus every agent with any session, and per agent provider the part it reported, with its days active and its split by role (§2.9, §2.10) | the Roster's frames |
| `sessions.usageByDay({ ids, timeZone })` | `{ sessions }`: the named sessions' tokens and ~$ in all and per calendar day of that time zone, over the days each was active (§2.9) | other apps (Crew's card, statistics per project) |
| `sessions.numbers({ period, timeZone, project? })` | cost, tokens, work time, the user's messages and words, and active sessions of a period beside the one before; by week, project or kind, agent, model and tool; the ten most expensive sessions. Over every session, not only work sessions | no caller yet |
| `liveNow.list()` | the Live now panel's rows — one per running agent tab and per crashed session, a provider's sessions on a task or in a project left out: its project, session, agent, live state and since when, the session's name and first message, or its group, page and how many of the sessions it started work; `liveNow.changed` says when they change | the app's own frames |
| `limits.list()` | every account's limits as last read — shares used, unrounded, spans, resets, what a limit bounds, when they were read — and how each agent is signed in (§3.9); `limits.changed` says when they change | the app's own frames |
| `limits.refresh()` | has the limits read now; the answer of `limits.list` at once | the app's own frames |
| `roster.options({ project? })` | what can be started in a project: its agents with their models, efforts and accounts, the limits as last read, and why an agent or a model cannot be started now (§3.10) | other apps (Crew's table of models) |
| `models.choose({ project?, level?, agents?, model? })` | the agent and the model to start on, by difficulty and remaining limits, with the reason; or a refusal with the reset that would help (§3.10). From the limits as last read | other apps (Crew's start) |
| `settings.modelChoice()` | the accounts, their switches, the model of each level and what a start would get now; `models.changed` and `limits.changed` say when they change | the Settings page |
| `settings.setAccount({ account, name?, automatic? })` · `settings.setLevelModel({ level, model })` | renames an account or turns its switch · sets the model of a level; the settings after the write | the Settings page |
| `settings.sessions()` | which sessions are watched and how many each choice lists, the transcript folders, and what the archive did and left; `sessionSettings.changed` and `sessions.changed` say when to ask again | the Settings page |
| `settings.setWatch({ watch })` · `settings.addTranscriptFolder({ folder })` · `settings.removeTranscriptFolder({ path })` · `settings.setArchive({ on })` | change them; the settings after the write, or why a folder is refused | the Settings page |
| `roster.list()` | `{ agents: RosterAgent[] }` (the shape in Pomade's `docs/HOST-API.md` §4 "`apps` — the broker", "Platform reads of app APIs"): id, name, command, provider, config dir, enabled modes with their arguments. Hidden agents and orphans are left out | Pomade "+" menu and agent launches, Runner |
| `roster.launchSpec({ agent, mode, resume?, sessionId?, model?, effort?, prompt? })` | `{ command, args, line, sessionId, exit }`: the agent's command, the arguments, both as one shell line; the session's id (`null` when the provider cannot pre-assign it); what ends the agent. A disabled or unknown mode is refused | Pomade "+" menu, Runner, the agent page |
| `roster.projectsFor({ agent })` · `roster.agentsFor({ project })` | `{ projects }` stable project ids · `{ agents }` roster ids: the connection, read from each project's visible agents (`["*"]` = every agent; the Workspace offers every agent) | Runner (job form) |
| `roster.agents()` | every agent with its profile, hidden ones and orphans included, its default model and effort; `roster.changed` says when it changes | the app's own frames |
| `roster.connections()` | every agent's connected projects in one read | the Roster's frames |
| `roster.checkName({ name })` | whether a name can be had for a new agent: the first problem found, or none | the New agent page |
| `roster.create({ name, role, tags, projects, createId, clone? })` | creates a folder agent from the template or a clone, step by step (`roster.creating` ticks), and answers when every step has run | the New agent page |
| `roster.checkAlias({ agent })` | whether a fresh zsh resolves the agent's alias to its config folder; never writes | the New agent page |
| `roster.updateProfile({ agent, role?, tags?, modes?, hidden? })` | edits the profile's role line, tags, modes and hidden mark in `agent.yaml`; `{ profile }` | the agent page, the Roster's menus |
| `roster.permissions({ agent })` | what the agent's provider config grants: permissions, MCP servers, plugins | the agent page |
| `roster.memory({ agent })` | the project memory files a Claude Code agent keeps, by project folder | the agent page |
| `roster.modelConfig({ agent })` | the agent's default model and effort from its provider config | the agent page |
| `roster.setModel({ agent, model?, effort? })` | sets or removes the default model, and the effort kept for it, in a Claude Code `settings.json`; the config as written | the agent page |
| `roster.unclaimedFolders()` | the agent folders no profile has made its own: what an orphan can be re-linked to | the Roster's menus |
| `roster.relink({ agent, folder })` | points an orphan's profile at an unclaimed folder; `{ profile, undo }` | the Roster's menus |
| `roster.undoRelink(undo)` | takes a re-link back, both profile files as they were; `{ profile }` | the Roster's menus |
| `roster.delete({ agent })` | deletes a folder agent: copies its sessions, moves its folder to the Trash, removes its profile, alias and project connections | the agent page's menu |
| `roster.removeOrphan({ agent })` | removes an orphan's profile, alias and project connections, never an agent folder | the Roster's menus |
| `skills.catalog()` | the listed skill folders, their skills and every Claude Code agent's `skills/` entries (§3.8); `skills.changed` says when they change | the Settings page, the agent page's Skills tab |
| `settings.setSkillFolders({ folders })` | replaces the list of skill folders; the catalog, or the folder refused and why | the Settings page |
| `skills.link({ agent, name, target })` | makes a symlink in an agent's `skills/`; the catalog after the write | the agent page's Skills tab |
| `skills.unlink({ agent, name })` | takes a symlink away from an agent's `skills/`; the catalog after the write | the agent page's Skills tab |
| `provider.reportAgent(agent)` · `provider.reportSessions({ sessions })` | an agent provider's agent · its sessions, the answer naming the refused ones (§2.10); `provider.ready` says when to report | agent providers (Crew) |
| `provider.agents()` | each provider's agent as last reported, whether it reported in this launch, whether the roster has its id; `provider.changed` says when they change | the app's own frames, other apps |
| `analysis.facts({ id })`, `analysis.text({ id, stream?, from? })` | a session's numbers, and its conversation prepared for reading, from the app's copy | the command |
| `analysis.start`, `next`, `work`, `handIn`, `fail`, `end` | give the work of the analysis to agents and take in their results ([runs](modules/analysis/runs.md)) | the command |
| `analysis.ask`, `retry`, `list`, `glance`, `results`, `mark`, `contradictions`, `settle`, `job` | what is waiting, running, analysed, failed or skipped, and all that came of one; what the user asks for, marks as wrong and settles; the Runner job. `analysis.changed` says when they change | the pages of the analysis and a session's panel; the command |
| `analysis.run`, `leads`, `stop`, `again`, `schedule`, `setSchedule` | start an agent that leads a run now, with no tab, tell which work and how they ended, and stop one ([leads](modules/analysis/leads.md)), have a session read once more, and read and set when Runner starts a run: its job files are the truth, and the app writes only their switch and their schedule ([starting a run](modules/analysis/runs.md#starting-a-run)) | the pages Runs and Suggestions, a session's panel, the Settings page; the command |
| `analysis.language`, `documents`, `addDocument`, `setDocument`; `settings.language`, `setLanguage` | what was found in how the user writes, with their words counted; the documents they drop; the switch per project ([the language step](modules/analysis/runs.md#the-language-step)) | the page Runs, a session's panel, the Settings page; the command, but for the switch |
| `graph.lately`, `search`, `node`; `settings.graph`, `setGraphFolder` | the knowledge graph looked through: added or changed lately, by words and topics, one node with its neighbours; `graph.changed` says when it changed, by whomever. The folder it is in, and another in its place | the page Graph, the Settings page; the command, but for the folder |
| `graph.map` and the ten `graph.map…` beside it, `settings.graphMap`, `setGraphMap` | the graph as a map: areas, dots, links, cards, what is hidden; `graphMap.changed` says when its settings changed | the app's own frames |
| `analysis.suggestions`, `suggestion`, `accept`, `refuse`, `apply`, `takeBack`, `forAgent`, `notes` | the suggestions for how to work, what the user makes of them, the accepted ones as one text for an agent, and the notes of weak signs ([how we work](modules/analysis/how-we-work.md)); none is put into effect | the page Suggestions; the command |

**The sessions contract.** `sessions.forRepo` and `sessions.liveIn` are a contract shared with
Pomade, fixed in `pomade-kit/protocol` (`agent-sessions.ts`). The app imports its types and
constants (`SESSIONS_APP_ID`, `SESSIONS_FOR_REPO_METHOD`, `SESSIONS_LIVE_IN_METHOD`,
`RepoSession`, `LiveSession`, `SessionStatus`, `SessionLiveState`) and never redefines them.

- **`RepoSession`** = `{ id, agent, name | null, status, live, cwd, branch | null,
  project | null, startedAt, lastActiveAt }`.
  - `status`: `active` · `on-hold` · `finished` · `done` · `done-skip` (§2.4)
  - `live`: `working` · `needs-you` · `idle` · `closed` (§2.4)
  - `name: null` = unnamed; `branch: null` = the provider records none (Codex); `project: null` =
    the Workspace bucket
- **`LiveSession`** = `{ sessionId | null, agent, cwd | null, source, job | null, state?, pids? }`.
  - `cwd: null`, only with `pids` = a provider's session that changes no folder: in every answer, so that git
    does not wait for its processes; it does not make `live` true
  - `sessionId: null` = an agent tab not prompted yet
  - `source`: `tab` (a Pomade agent tab), `run` (an unattended Runner run) or `provider` (a session an agent
    provider runs itself; only for a Pomade that knows this source); `job` is the Runner job's name for a
    run and `null` for the others
  - `state` for a tab and a provider's session; `pids`: root processes of a provider's session
- **Folders** (`folder`, `cwd`) are absolute with symlinks resolved.
- **How Pomade reads them** (PLATFORM rule 7):
  - Both methods are declared in the manifest's `api`. Pomade calls them as the caller `pomade`,
    with a 1.5 s limit; after a timeout it doesn't ask again for 10 s.
  - A malformed `forRepo` session is dropped; a malformed `liveIn` answer is ignored whole.
  - The Git panel's In progress row links one session: the live one, else the latest. A worktree
    is matched by its folder, a branch by the repo folder plus the branch name.
  - "Agent live here?" joins this app's answer with Pomade's own terminals. The app's answer only
    adds to it.

**Rule 4:** this app calls no other app. Runner's runs reach it as events (§6).

## 6. Events

**Published** (declared in the manifest, delivered by `pomade:E-031`; subscribers name them
`pomade-agents:<event>`):

| Event | When | Emitted |
|---|---|---|
| **A** `session.turnFinished` | an agent answered and waits | declared; not emitted (P-013). When it is, only while someone subscribes |
| **B** `session.closed` | the session's process ended: `/exit`, tab closed, crash, a Runner run finished | yes |
| **C** `session.statusChanged` | a status changed, by the user (bulk = one event per session) or the app (§2.4; the exceptions are below), 5 s after the change | yes |
| `provider.ready` | the backend has begun to serve its API: agent providers report now (§2.10). Payload `{}` | yes |

The app's own frames hear twelve more, published unqualified by the backend: change notices
`sessions.changed`, `roster.changed`, `liveNow.changed`, `skills.changed`, `limits.changed`,
`models.changed`, `sessionSettings.changed`, `provider.changed`, `analysis.changed`, `graph.changed` and `graphMap.changed`, each `{ epoch, revision }`, which say that a read (`sessions.list`, `roster.agents`,
`liveNow.list`, `skills.catalog`, `limits.list`, `settings.modelChoice`, `settings.sessions`, `provider.agents`, `analysis.list`, `graph.lately`, `settings.graphMap`) answers differently; and `roster.creating` `{ createId, steps }`, the steps of a
Create (§3.6) as they start and end.

**Payload of A, B and C:**
- `sessionId`, `provider`, `agent` (roster id), `project` (`{ id, root }`, root
  workspace-relative; `null` for the Workspace bucket)
- `cwd`, `transcript` (the session's transcript file, absolute — Runner's hooks hand it to
  scripts), `name`, `status` (the kit's `SessionStatus` values, §5)
- `startedByRunner` (`true` with the `job` name; else `false`, `job: null`), `at`

C adds `from` and `to`. B adds `reason`: exit · tab-closed · crash · run-finished.

**How B is built:**
- from the platform's **agent tab exited** event (`agentTab.exited`), plus the session bound to
  the tab then; its reasons are the platform's. Pomade quitting (`quit`) pauses a session, so it
  publishes nothing
- for unattended runs, from Runner's **run finished**; while a run runs a session, a tab
  attached to it ending is not the session's end — one end, one B

**How C is timed:** it goes out 5 s after the session's last status change. A change taken back
inside the window (the Sessions tab's Undo) publishes nothing; several changes inside it publish
one event, from the first `from` to the last `to`. A requested stop publishes the pending ones.

**What C leaves out:** the end of a Runner run or of a script's session (B tells a run's), a task closed before
its first report (§2.10), and the moves of the first run and into the new status Finished. A Runner job that runs
when a session becomes Done would otherwise start on the end of its own run, over and over.

Runner's loop guard (it never fires its "agent session finished" hook for its own runs) reads
`startedByRunner`. C does not depend on it. Example use: Done → Runner runs the
Session Analyzer script on that transcript.

**Subscribed:**
- the platform's agent tab exited and binding changes (`pomade:E-031`, `pomade:E-033`)
- the platform's `pomade.ready` and project events: `project.created`, `project.renamed` and
  `project.removed` (the backend, which reads the project list again, and the frames, for project
  names) and `project.updated` (the frames only: a project's offered agents, group or name)
- its own notices `pomade-agents:sessions.changed`, `roster.changed`, `liveNow.changed`,
  `skills.changed`, `limits.changed`, `models.changed`, `sessionSettings.changed`, `provider.changed`, `analysis.changed`, `graph.changed`, `graphMap.changed` and `roster.creating`, by the frames
- the platform's `app.backend`: an agent provider's backend stopped, so the sessions it ran itself end
- Runner's run started / waiting / finished of agent runs (`pomade-runner:run.started`,
  `pomade-runner:run.waiting`, `pomade-runner:run.finished`: session id, job name, agent, folder, start), for ⏱ rows,
  `liveIn` and B. A run without a session id is matched to its session by folder and start time.
  Runs are held in memory: one still running when the connection to Pomade ends is let go of

## 7. Command `pomade-agents`

Linked into `~/.pomade/bin` (`pomade:E-028`):

```
pomade-agents set-name [--session <id>] "<name>"
pomade-agents set-note [--session <id>] "<note>"
pomade-agents show     [--session <id>] [--json]
pomade-agents analysis facts|text --session <id> [--json]
pomade-agents analysis start|next|work|hand-in|fail|end …
pomade-agents analysis run|schedule …
pomade-agents analysis list|results|ask|again|retry|mark|contradictions|settle|job …
pomade-agents analysis language|documents|add-document|about-document …
pomade-agents analysis suggestions|suggestion|accept|refuse|apply|take-back|to-apply|notes …
pomade-agents graph lately|search|show …
```

- **Without `--session`,** the command acts on the session bound to the terminal tab it runs in.
  The tab is identified by an environment variable Pomade gives every terminal.
- **`analysis facts` and `text`** always need `--session`. The other `analysis` commands are how agents get their work and hand it in, and how to see and correct what came of it
  ([runs](modules/analysis/runs.md)).
- **There is no status command.** The user sets the status in the UI.
- **The format skill**, `pomade-agents-sessions`, ships from this repo in the app's build. It
  teaches agents and scripts to read the session records (§4) and to use this command.
- **The skills of the analysis**, `analysis-*`, tell the agents of a run what to do. The app puts them into the workspace, `Knowledge/_skills/apps/pomade-agents/`, and never over
  one the user changed ([skills](modules/analysis/skills.md)).
- **Every failure** is one line on stderr with its own exit status ([CONTRACTS](contracts/command.md#command) "Command"); with
  Pomade closed, the line says where the record files are.

## 8. Platform and kit usage

| Need | From |
|---|---|
| app tab + panel, manifest, install, dev link, own tabs at a route | `pomade:E-027` |
| with-Pomade backend, broker, the `pomade-agents` command | `pomade:E-028` |
| Agents icon, Live now panel, badge | `pomade:E-029`, `pomade:E-032` |
| projects, groups, sidebar selection (incl. Workspace), stable project ids, project ↔ agent connection, symlinks, open a file | `pomade:E-030` |
| agent tab exited, app-published events, subscriptions | `pomade:E-031` |
| tab ↔ session bindings, titles both ways, live state, focus / launch / resume, "+" menu + clock icon | `pomade:E-033` |
| opening a Runner run's attached terminal | `pomade:E-034` |
| the tab's own route when it navigates by itself (`tabs.setRoute`: the selection) | `pomade:E-045` |
| Host API client, fake host (`pomade-kit`, §1.2) | `pomade-kit:E-001` |

The capabilities the manifest asks for, and what each is used for: [CONTRACTS](contracts/manifest-and-surfaces.md#manifest)
"Manifest".

## 9. Placement

`pomade-agents` is an app (PLATFORM rule 1). Its UI runs in a Pomade tab or side panel; a backend
and commands exist only where the hosting model allows them (PLATFORM "How an app lives inside
Pomade").

| Capability | Where |
|---|---|
| Sessions tab, Live now panel, Roster tab, detail page, create agent | this app |
| Session data: stores, attribution, names, statuses, notes, overrides, stats, last message, lookups, "live here" | this app (single owner) |
| The prepared text and the facts of a session, the numbers over many, the analysis database | this app's backend |
| The analysis of sessions: what is due, giving out the work, checking and keeping the results | this app's backend; the reading is done by agents, started from the app or by a Runner job; when a job runs is Runner's. The skills they follow are the app's, copied into the workspace's Knowledge |
| Roster data: profiles, modes, launch specs | this app; the platform's folder scan is the fallback |
| Copies of the transcripts, putting a session's files back into its agent's folder before a resume, and removing those of old sessions (§4) | this app's backend |
| The knowledge graph: writing it, looking through it, and finding what is like a new piece of it | this app's backend; other tools may write it under the same lock |
| `~/.zshrc` aliases, agent folders, provider config edits | this app's backend |
| Launching agents, agent tabs, live pty state, session-id capture (`session-watcher`) | platform |
| Project ↔ agent connection (stored as a project setting) | platform; this app edits it and answers others |
| Unattended runs | `pomade-runner` |
| Branch ↔ session link in the Git panel | platform git, using §5 |

## 10. Not in the app

Codex-based agents (P-003) · custom modes (P-004) · team-first "+" menu (P-005) ·
planned sessions (P-006) · Stats tab (P-007) ·
transcript tab (P-009) · Board cards → agents (P-010) · dashboard widgets (P-011) ·
own harness / own agents (P-012) · emitting event A (P-013) · Runner runs in the Active
group (P-014).
