---
doc: docs/contracts/published-api.md
audience: engineers
holds: every method the app serves, with its params, its answer and who calls it, in one table; `AppInfo`
kind: reference
---

# Published API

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
| `sessions.dismissCrash` | `DismissCrashParams` `{ id }` | `SessionsUpdated` (the app's own frames; ["Crashes"](sessions.md#crashes)) |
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
| `settings.sessions` | — | `SessionSettings` (the app's own frames; ["Session settings"](skills-and-settings.md#session-settings)) |
| `settings.setWatch` | `SetWatchParams` `{ watch }` | `SessionSettings` (the app's own frames) |
| `settings.addTranscriptFolder` | `AddTranscriptFolderParams` `{ folder }` | `AddTranscriptFolderResult` (the app's own frames) |
| `settings.removeTranscriptFolder` | `RemoveTranscriptFolderParams` `{ path }` | `SessionSettings` (the app's own frames) |
| `settings.setArchive` | `SetArchiveParams` `{ on }` | `SessionSettings` (the app's own frames) |
| `settings.graph` | — | `GraphSettings` (the app's own frames) |
| `settings.setGraphFolder` | `SetGraphFolderParams` `{ folder: string \| null }` | `SetGraphFolderResult` (the app's own frames) |
| `settings.language` | — | `LanguageSettings` (["Language"](analysis.md#language)) |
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
| `sessions.numbers` | `NumbersParams` `{ period, timeZone, project? }` | `NumbersAnswer` (["Numbers"](session-reads.md#numbers); the Numbers page) |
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
| `roster.removeOrphan` | `RemoveOrphanParams` `{ agent }` | `RemoveOrphanResult` `{ agent, left: string[] }` (the app's own frames) |
| `roster.delete` | `RemoveOrphanParams` `{ agent }` | `RemoveOrphanResult` `{ agent, left: string[] }` (the app's own frames) |
| `roster.undoRelink` | `RelinkUndo` `{ agent, agentText, folder, profileText }` | `RosterUpdateProfileResult` `{ profile: AgentProfile }` (the app's own frames) |
| `provider.reportAgent` | the kit's `ProviderAgent` | `{}` (agent providers) |
| `provider.reportSessions` | the kit's `{ sessions: ProviderSession[] }`, at most 200 | the kit's `{ refused: { index, id?, message }[] }` (agent providers) |
| `provider.agents` | — | `ProviderAgentsAnswer` `{ epoch, revision, agents: ReportedAgent[] }` (the app's own frames, other apps) |
| `analysis.facts` | `{ id }` | `SessionFacts` (the command; ["Analysis"](analysis.md#analysis)) |
| `analysis.text` | `PreparedTextParams` `{ id, stream?, from? }` | `PreparedText` (the command) |
| `graph.lately` · `graph.search` · `graph.node` | `GraphLatelyParams` · `GraphSearchParams` · `GraphNodeParams` | `GraphLately` · `GraphFound` · `GraphNodeAnswer` (the command; ["Looking through the knowledge graph"](knowledge-graph.md#looking-through-the-knowledge-graph)) |
| `graph.map` · `graph.mapTiles` · `graph.mapTopics` · `graph.mapLinks` · `graph.mapAround` · `graph.mapNames` · `graph.mapPlaces` · `graph.mapSpots` · `graph.mapCard` · `graph.mapLink` · `graph.mapTie` | — · the mark of a map and what is asked of it | the graph as a map, in parts (the app's own frames; ["The map of the graph"](knowledge-graph.md#the-map-of-the-graph)) |
| `settings.graphMap` · `settings.setGraphMap` | — · `SetGraphMapParams` | `GraphMapSettings` (the app's own frames; ["The map of the graph"](knowledge-graph.md#the-map-of-the-graph)) |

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
