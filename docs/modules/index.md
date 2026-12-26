---
doc: docs/modules/index.md
audience: engineers, product
holds: the module map — each module's scope and where it lives in code
kind: reference
---

# pomade-agents — modules

A module is a real area of the app with a home in the code. Tickets name one in `module:`;
process items use `meta`. The app's design, across modules, is
in [ARCHITECTURE](../ARCHITECTURE.md).

| Module | Covers | Where in code |
|---|---|---|
| `core` | app shell: manifest, install, backend process, surfaces and routing, settings (skill folders, watched sessions, added transcript folders, the archive's switch) and app state, usage limits and model choice, test harness | `public/`, `src/ui/core/`, `src/ui/settings/`, `src/backend/core/`, `src/backend/settings/`, `src/ui/limits/`, `src/backend/limits/`, `harness/`, `scripts/`, `e2e/` |
| `stores` | reading the agents' session stores — Claude Code (built-in + folder agents) and Codex transcripts: parsing, watching, parse index, messages, tokens, context %, cost, price table; the app's own copies of the transcripts and putting them back; the archive of old originals | `src/backend/stores/`, `src/backend/copies/`, `src/backend/archive/` |
| `sessions` | session records (names, statuses, notes, attribution, overrides), the moves of a status the app makes, kinds of sessions, crashes, the Sessions tab, the Live now panel, names = tab names, live state, what other apps report of the sessions they run | `src/ui/sessions/`, `src/backend/sessions/`, `src/backend/records/` |
| `roster` | `agent.yaml`, roster import, the Roster tab and cards, the agent detail page, modes and launch specs, creating agents and their aliases | `src/ui/roster/`, `src/backend/roster/` |
| `analysis` | what is made of a session for study: its prepared text and its facts, from the app's copy; the runs that give the reading to agents and keep what they find; the skills those follow and their copies in the workspace; the analysis database; the knowledge graph ([its shape and its writer](../KNOWLEDGE-GRAPH.md)); its pages | `src/backend/analysis/`, `src/ui/analysis/`, `src/backend/skills/`, `public/skills/analysis-*/` |
| `interfaces` | the published API through Pomade's broker, events A/B/C, the `pomade-agents` command, the session-data format skill | `src/backend/interfaces/`, `src/command/`, `src/shared/`, `public/skills/` |

## Pages

- [core](core/index.md) — the app shell ([app-shell](core/app-shell.md): manifest, surfaces and
  routing, the backend's life with Pomade, locations, tokens and theme, shared UI pieces, the app's Settings and skill folders), the settings behind the sessions
  ([session-settings](core/session-settings.md): watched sessions, added transcript folders, the archive's switch), the accounts' usage limits and the choice of a model
  ([limits](core/limits.md): how they are read, ranked, shown and set) and how
  the app is tested ([testing](core/testing.md): the gate, the fake Pomade and its shell, the
  sandbox, Playwright fixtures, `dev:fake`, the Pomade smoke).
- [stores](stores/index.md) — the Claude Code and Codex store readers, parsing and
  watching, folders the user added, tokens, context %, cost and the price table, the parse index, what is written into the Owner's stores;
  the app's copies of the transcripts ([copies](stores/copies.md): when one is made, what is never lost, putting back) and the
  archive that removes old originals ([archive](stores/archive.md): which, when, how).
- [sessions](sessions/index.md) — the Sessions tab ([sessions-tab](sessions/sessions-tab.md):
  layouts, selection and checks, status changes and Undo, rename and move, search and filters,
  hidden sessions, Open / Resume, live marks, the sessions an agent provider runs), the backend's session data
  ([session-data](sessions/session-data.md): records, attribution, live state, bound tabs, tab
  titles, `sessions.open`, agent providers' reports), what moves a status ([status](sessions/status.md): ends, new turns, kinds,
  crashes) and the Live now panel with its badge ([live-now](sessions/live-now.md)).
- [roster](roster/index.md) — the backend's roster ([roster-data](roster/roster-data.md):
  `agent.yaml` and its writers, first sight, orphans, unclaimed folders, re-link and its undo,
  `roster.list`, launch specs, project connections), the Roster tab
  ([roster-tab](roster/roster-tab.md): cards and list, Connected to, the numbers, the shared
  actions, the role line and tags edited in place, an agent provider's card), the agent's page
  ([agent-page](roster/agent-page.md): the route, the header and each tab), what the page reads and
  writes in an agent's own config ([agent-config](roster/agent-config.md): permissions, memory,
  model and effort, skill links) and creating an agent
  ([creating-agents](roster/creating-agents.md): the New agent page, the name check, Create's
  steps, the alias, Needs login and the setup prompt).
- [analysis](analysis/index.md) — the workflow in one picture ([workflow](analysis/workflow.html)); the prepared text (entries, authors, pieces, streams, secrets), the technical facts
  and the analysis database; the numbers over many sessions ([numbers](analysis/numbers.md)); the runs ([runs](analysis/runs.md): how work is given to agents and taken in, what is due,
  the JSON of each step, how to add a step); the agents that lead them, with no tab ([leads](analysis/leads.md)); the stream that suggests how to work better ([how we work](analysis/how-we-work.md)); the skills its agents follow ([skills](analysis/skills.md): what each decides, changing one, how they get into the workspace); its screens ([UI](analysis/ui.md): pages, shared parts, hooks, how a page opens something on another).
- [interfaces](interfaces/index.md) — the published API ([api](interfaces/api.md): every method
  by family and who reads it, the three lists that must agree, validation, `sessions.ofTab`, what
  Pomade itself reads, the shared types), the events ([events](interfaces/events.md): published
  and subscribed, who listens, their timing, the capabilities) and the command
  ([command](interfaces/command.md): `pomade-agents`, the `pomade-agents-sessions` format skill,
  the build check that holds the build folder installable).
