---
doc: docs/modules/sessions/index.md
audience: engineers, product
holds: the sessions module — its scope, code locations, the work-session rule in brief and a summary of each page
kind: reference
---

# Module: sessions

Session records (names, statuses, notes, attribution, overrides), what moves a status, kinds of sessions, crashes, the Sessions tab, the Live now panel,
names = tab names, live state, what agent providers report of their sessions, and the one rule for which
sessions count. Code: `src/ui/sessions/`, `src/backend/sessions/`, `src/backend/records/`; shared shapes
in `src/shared/sessions.ts`, `src/shared/session-kinds.ts`, `src/shared/providers.ts`, `src/shared/live-now.ts` and
`src/shared/work-sessions.ts`; the Sessions routes in `src/ui/core/routes.ts`; end-to-end specs in `e2e/`.
Reads the `stores` module's session summaries; the published API and events are in
[CONTRACTS](../../CONTRACTS.md) (["Sessions"](../../contracts/sessions.md#sessions), ["Live now"](../../contracts/session-reads.md#live-now),
["Agent providers"](../../contracts/agent-providers.md#agent-providers), ["Agent counts"](../../contracts/session-reads.md#agent-counts),
["Published events"](../../contracts/events.md#published-events)); the design is [ARCHITECTURE](../../ARCHITECTURE.md) §2.4–2.10. For users:
[user guide](../../user-guide/index.md).

**Work sessions.** Every count and sum the app shows is over work sessions: a session is one unless its
status is Done–skip/Failed. The backend sets `Session.work` from that one rule
(`isWorkSession`); the Sessions tab's header and group sums, the command and `sessions.agentCounts`
(the Roster's frames) read the field. A window ("this week", "the last 90 days") belongs to the
view that counts, not to the rule.

| Page | Summary |
|---|---|
| [sessions-tab](sessions-tab.md) | The Sessions tab: the table and the list with the detail panel, selection as the tab's route, the header's and the groups' work-session count and ~$ sums, checks and the bulk bar, status changes from five places with one toast and Undo (4 s, inside the backend's 5 s status window), rename and Move to project, whose sessions the list shows (the menu beside the title), search and filters (including those a `sessions?agent=…&startedBy=…` route presets), hidden sessions, Open / Resume (or the provider's own page), live marks, the kinds and how the user changes one, crashed sessions, and of a session an agent provider runs its mark, the Started by filter, who started it and what it started; how the agent page's Sessions tab relates to it; the pure model files that hold each rule and the e2e specs that cover them. |
| [session-data](session-data.md) | The backend: record files (atomic, hand-edit-safe, watched), the first run's adoption, how a session joins its summary, record, project(s), live state, bound tab and work flag, attribution and its symlink resolution, names = tab titles, agent providers' reports, the work-session rule and the per-agent counts, the hidden rule, `sessions.open`, events B and C, Runner runs, and the reads other apps make. |
| [status](status.md) | What moves a status: the ends of a session, its runs, silence, a new turn, a provider's task; the first run and the once-only sorting into Finished; the kinds (Yours, Crew, Job, Background, Test) and what each decides; crashes; which moves other apps hear of. |
| [live-now](live-now.md) | The Live now side panel: backend-built rows for agent tabs, Runner runs and crashed sessions, sections on top for providers' group sessions (their sessions on a task or in a project have no row), grouping by project (current first) and ordering by urgency, the filters that hide rows, what a click does, the Limits section under the list, the strip icon's badge (red for Needs you, else amber for Waiting), and the specs. |

Tickets: T-004, T-005, T-006, T-007, T-008, T-009, T-010, T-011, T-012, T-013, T-014, T-015, T-022, T-027, T-029, T-030, T-033, T-034, T-060, T-061, T-063, T-070, T-071, T-074, T-076.
