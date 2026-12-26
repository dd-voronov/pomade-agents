---
doc: docs/CONTRACTS.md
audience: engineers
holds: the index of the interfaces this app offers and the ones its parts share — what each doc in docs/contracts/ holds, section by section, and what is true of all of them
kind: reference
---

# pomade-agents — Contracts

The interfaces this app offers and the ones its own parts share. Pomade's conventions apply
(`../Pomade/docs/CONTRACTS.md` "Conventions"); the protocol under all of it is the Host API
(`../Pomade/docs/HOST-API.md`).

Each part is a doc of its own; read only those of the interface you use or change. A citation like CONTRACTS
"Live now" names a section: the table says which doc has it.

| Doc | Read it for | Sections |
|---|---|---|
| [manifest-and-surfaces](contracts/manifest-and-surfaces.md) | every key of `public/manifest.json` with what each capability is for, the build check, and the app's surfaces — the panel, the wide tab, its pages, routes, links and filters | [Manifest](contracts/manifest-and-surfaces.md#manifest) · [Surfaces and routes](contracts/manifest-and-surfaces.md#surfaces-and-routes) |
| [published-api](contracts/published-api.md) | every method the app serves, with its params, its answer and who calls it, in one table; `AppInfo` | [Published API](contracts/published-api.md#published-api) |
| [sessions](contracts/sessions.md) | the `Session` shape and the `sessions.*` methods of the app's own list — a session's agent, project, status, kind, name, tab, live state and change notice — and crashes | [Sessions](contracts/sessions.md#sessions) · [Crashes](contracts/sessions.md#crashes) |
| [session-reads](contracts/session-reads.md) | what is read from the session data beside the list — Live now, what git views and Runner ask, the session of a tab, counts per agent, usage by day, the numbers over a period | [Live now](contracts/session-reads.md#live-now) · [The sessions contract (git)](contracts/session-reads.md#the-sessions-contract-git) · [Reads for Runner](contracts/session-reads.md#reads-for-runner) · [Session of a tab](contracts/session-reads.md#session-of-a-tab) · [Agent counts](contracts/session-reads.md#agent-counts) · [Usage by day](contracts/session-reads.md#usage-by-day) · [Numbers](contracts/session-reads.md#numbers) |
| [roster](contracts/roster.md) | the `roster.*` methods — `RosterAgent` and the profile, launch specs, creating an agent, permissions, memory and model of an agent, connections, folders with no agent, relinking | [Roster](contracts/roster.md#roster) |
| [models-and-limits](contracts/models-and-limits.md) | the accounts' usage limits, choosing a model by difficulty and remaining limits with its settings, and what another app may start in a project | [Limits](contracts/models-and-limits.md#limits) · [Model choice](contracts/models-and-limits.md#model-choice) · [The project roster](contracts/models-and-limits.md#the-project-roster) |
| [agent-providers](contracts/agent-providers.md) | what an app that runs its own agent and sessions reports, how it is checked and kept, and what the app shows and does with it | [Agent providers](contracts/agent-providers.md#agent-providers) |
| [skills-and-settings](contracts/skills-and-settings.md) | the skills catalog, the skill folders, linking a skill to an agent; the settings behind the sessions — which are watched, transcript folders, the archive | [Skills](contracts/skills-and-settings.md#skills) · [Session settings](contracts/skills-and-settings.md#session-settings) |
| [knowledge-graph](contracts/knowledge-graph.md) | the graph's folder and its setting, `graph.*` — what was added lately, search, one node — and the graph as a map | [The knowledge graph's folder](contracts/knowledge-graph.md#the-knowledge-graphs-folder) · [Looking through the knowledge graph](contracts/knowledge-graph.md#looking-through-the-knowledge-graph) · [The map of the graph](contracts/knowledge-graph.md#the-map-of-the-graph) |
| [analysis](contracts/analysis.md) | the `analysis.*` methods — a session's facts and prepared text, the runs and their results, starting an analysis and its schedule, the language stream, suggestions; the analysis database | [Analysis](contracts/analysis.md#analysis) · [Analysis runs](contracts/analysis.md#analysis-runs) · [Starting an analysis](contracts/analysis.md#starting-an-analysis) · [Language](contracts/analysis.md#language) · [Suggestions](contracts/analysis.md#suggestions) |
| [command](contracts/command.md) | the `pomade-agents` command — its calls, options, output and exit statuses — and the skill that comes with it | [Command](contracts/command.md#command) |
| [events](contracts/events.md) | the events the app publishes for other apps, with their payloads and when each goes out, and the events it subscribes to and what each does | [Published events](contracts/events.md#published-events) · [Subscribed events](contracts/events.md#subscribed-events) |
| [backend](contracts/backend.md) | the backend's environment, every file it keeps with its format and guarantees, its watchers, connection and timings, transcript copies, the archive | [Backend](contracts/backend.md#backend) |
| [test-harness](contracts/test-harness.md) | what the tests are run with — the fake Pomade, the fixtures and the hooks specs use | [Test harness](contracts/test-harness.md#test-harness) |
