---
doc: docs/modules/sessions/live-now.md
audience: engineers, product
holds: the Live now panel — where its rows come from, which sessions have one, a provider's group sessions, grouping and order, the filters, clicks, the Limits section, the badge, the specs
kind: reference
---

# Live now

The side panel the Agents strip icon (`agents`, manifest `strip`, `action: "panel"`) opens: the agents
running now across projects and the sessions whose agent crashed, but for an agent provider's sessions on a task or in a project. One bundle serves every surface; `viewFor` renders `LiveNowPanel` for the
panel surface. Row shapes: [CONTRACTS "Live now"](../../contracts/session-reads.md#live-now).

## Rows

Built by the backend (`backend/sessions/live-now.ts`, `startLiveNow`) from the live state ([session-data](session-data.md)
"Live state and bound tabs"), not by the UI:

- **Tab row** — one per live agent-tab entry (`working`, `needs-you`, `waiting`, `idle`; `exited` is not live). Waiting is an idle tab whose last turn the user has not seen. The tab is bound to
  a session no provider reported or not yet prompted. Carries the session's name and first message (one line, without a paste's tags), the agent's
  roster id (`agent`) and roster name (`agentName`, its id when the roster has none) and `since`.
- **Run row** — one per Runner agent run from its run started to its run finished, and one per [agent the app runs itself](../analysis/leads.md) (`app`): Needs you while it waits (Runner says so with `run.waiting`), else Working, titled
  by the job's name, with the run's attached terminal when Runner named it ([session-data](session-data.md)
  "Runner runs"). A run stays a run row whether its session is reported or not.
- **Crashed row** — one per session whose agent crashed, Needs you since the crash, until it runs again, is dismissed, gets another status from the user or its dead tab is closed
  ([status](status.md#crashes)). A session with no messages has none: there is nothing to resume.
- **Group row** — a session a provider reported for a group and no task, live in a tab or run by the provider itself
  ([ARCHITECTURE](../../ARCHITECTURE.md) §2.10): the provider's app, role, group, page, and `started`, by
  role, how many of the sessions it started at any depth are Working (what any session of the same member
  started counts).
- **No row** — a tab whose session was reported on a task or in a project, whatever its state: it is in no
  count and not in the badge; its provider tells the user of it. The report is read where it is kept, so
  a session without a transcript follows it too.

Rows are rebuilt whenever the live entries, the crashes, the sessions, the providers' reports or the roster change; a different answer is a new
revision, and `liveNow.changed` goes out. `useLiveNow` asks `liveNow.list` once its subscription
stands, again when a notice is ahead of its copy, and every second while the backend does not answer.
The answer is unordered; the panel orders it.

## Panel

`live-now-model.ts` (pure) and `LiveNowPanel.tsx`.

- **Header** — "Live now" and what calls the user, "2 need you · 1 waiting"; with neither, "5 running" (`headerCount`); empty with nothing running. It goes over all rows, filtered out or not. At the right edge, the filter button; in a panel too narrow for both, the count takes a second line.
- **Filters** — the button opens a menu of three items ticked on and off in place (`ROW_FILTERS`, `Menu` items that `stays`): **Hide idle** (an idle group row
  stays while a session it started is working), **Hide first mates** (every group row, whatever its role), **Hide other projects** (leaves the rows of the project in
  front, the Workspace included; group rows belong to no project and go too). `filterRows` applies them before the rows are grouped, so a section's number is that of its
  visible rows and one with none is not shown. The button is in the accent while one is on. The choice is kept in `localStorage`, `pomade-agents.live-now.filters`
  (`useRowFilters`); the backend and the badge know nothing of it. It has nothing to do with sessions hidden in the Sessions tab.
- **Last line** — while rows are filtered out: "9 hidden · 1 needs you · Show all" (`FilteredOut`), the middle part only for hidden Needs you rows; hidden Waiting rows are
  not named. "Show all" turns the three off.
- **Buttons** — "Sessions", "Roster" and "Analysis" open or focus the app's one wide tab at that route
  (`openTab` → `tabs.openApp({ route })`, no project named, so Pomade picks); a failure is logged to the console.
- **Role sections** — on top, one per provider and role over the group rows (`roleSections`), titled with the
  role's own label for several and their number, by app id then title; inside, `byUrgency`. The head is
  not clickable.
- **Group row** — live mark, the provider's icon, the group's name (`useGroupNames`, `project.list`; its id
  until known), time since; state word · "3 crewmates working", "4 sessions working" over several roles,
  "no crewmates working" (`startedText`). The tooltip names role, group, state since when, who works by
  role and what a click does (`groupRowTooltip`).
- **Groups** — one per project that has tab, run or crashed rows: the active project first with a "current" tag, then projects in
  Projects panel order, the Workspace last (`groupRows`). Inside a group: Needs you → Waiting → Working → Idle, then
  the latest `since` first, ties by the row's key (`byUrgency`).
- **Row** — live mark (`LiveMark`: a red disc with "!" for Needs you, an amber dot for Waiting, a spinner for Working, a grey ring for Idle), title, time since (`formatAgo`), state word · agent. The agent shown is the row's
  `agentName` (`rowAgent`): "Claude", "Codex", a folder agent's id. Title: a run's job name; a
  tab's session name, else its first message in grey, else the agent's name (`rowTitle`). Run rows carry a ⏱
  and "unattended · <agent>", crashed rows "crashed · <agent>". The tooltip is "Working since 09:05 — switches project and focuses the tab" /
  "— opens the run’s terminal tab" / "— Runner did not say which terminal it runs in" (`rowTooltip`); the
  mark's own title is the state word.
- **Clicks** — tab row: `agentTabs.focus` (Pomade switches to the tab's project). Run row:
  `tabs.openAttached({ session: { app: "pomade-runner", session: terminal }, title, projectId })`, for the app's own with its `app` and without a project, so in the one in front; a run
  without a known terminal is disabled. Crashed row: `sessions.open`, which resumes it in a new tab; its × is `sessions.dismissCrash`, which takes the row away and
  changes no status. Group row (`groupRowTarget`): the provider's page
  (`apps.open(app, page)`); without one `agentTabs.focus`, or, for a group's own tab (in no tab strip),
  `tabs.openApp` of `sessions/<id>` in the project in front, in its tab **Agents · All projects** (in the Workspace
  project, in its own tab). When nothing opened, a line above Limits says "The
  first mate’s page was not opened." (tab, session), the reason on hover. Group header: `project.activate` of the group's project — it
  comes to the front with its own active tab, and no tab is focused; a project Pomade no longer has changes
  nothing.
- **Empty** — "No agents running — Sessions with an open agent tab and unattended runs show up here."
  (also when the only sessions running are ones without a row; not when the filters hide every row).
- **Limits** — `LimitsFooter` (`src/ui/limits/`), a section under the list, a 2px line between them: below.
- **Footer** — `BackendStatus`: "Background: running" with the version, or "not answering" with Pomade's reason.
- The panel opens nothing and sets no badge on its own (`panel.spec.ts`).

## Limits section

The accounts' usage, from `limits.list` through `useLimits`, apart from the rows
([limits](../core/limits.md)). Its head is **Limits**, which folds the section (kept in `localStorage`,
`pomade-agents.limits.folded`), when it was read (`3 min ago`, `Reading…`) and **Read the limits now**.

- **An account** folds on its own and starts folded: its name and the share **left** (`23% left · 3 d`).
  Unfolded, it shows its plan — or `last read …`, `could not read`, `reading…` — and a line per limit:
  short name (`5 h`, `Week`, `Fable`), bar, `N% used`, time to the reset (or `not started`, `unknown`).
- **No account:** `Reading the limits…`, why no agent could be asked, `The limits could not be read.` or
  `No agent is signed in.`

## Badge

`keepBadge` sets the `agents` icon's badge (`strip.setBadge`): red (`urgent`) with the number of Needs you rows; with none, amber (`waiting`) with the number of
Waiting rows; `0` clears it. It is set whenever it changes. It runs in the backend from Pomade's start, so the badge is right before
the panel's frame exists. A new connection starts from no badge; on `pomade.ready` a non-zero count is set
again for a window that came up after the first set. Rows of every kind can be Needs you; only tab and group rows can be Waiting.

## Tests

Unit: `live-now.test.ts` (rows, revisions, badge), `live-now-model.test.ts` (grouping, order, filters, texts),
`limits-model.test.ts` (the Limits section's words).
End-to-end: `live-now.spec.ts` (grouping, order, current project following, clicks, badge from the start and
clearing, empty, a tab coming alive, an unattended run and its terminal), `panel.spec.ts`,
`runner-runs.spec.ts`, `live-now-states.spec.ts` (Waiting, crashed rows), `live-now-finished.spec.ts` (a crash and the status), `watched-live.spec.ts`
(sessions of other folders), `live-now-groups.spec.ts` (role sections, sessions without a row, the badge,
`started`, group-row clicks), `live-now-filters.spec.ts` (the menu, what each filter hides, the last line, the choice over a reload, the separator), `limits.spec.ts`, `codex-limits.spec.ts`, `hidden-sessions.spec.ts` ("a hidden session with an agent tab": Live now lists its
tab), `look.spec.ts`.

Tickets: T-014, T-015, T-048, T-051, T-052, T-063, T-064, T-067, T-071, T-076, T-113.
