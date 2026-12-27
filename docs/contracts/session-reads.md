---
doc: docs/contracts/session-reads.md
audience: engineers
holds: what is read from the session data beside the list — Live now, what git views and Runner ask, the session of a tab, counts per agent, usage by day, the numbers over a period
kind: reference
---

# Reads over the sessions

Served by the backend; every method with its params and its answer, in one table: [published API](published-api.md).

## Live now

The Live now panel's rows (ARCHITECTURE §2.8), shapes in `src/shared/live-now.ts`, built by
`src/backend/sessions/live-now.ts` from the [live state](sessions.md#sessions).

```ts
type LiveTabRow = {
  kind: "tab";
  tabId: string;              // the agent tab: what a click focuses (agentTabs.focus)
  project: string;            // the tab's project id; "__workspace__" for the Workspace
  sessionId: string | null;   // null before the tab's first prompt
  agent: string;              // roster id: its session's agent ("Sessions", sessions.md) once the session is known, else the tab's agentId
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
type LiveGroupRow = {         // a session an agent provider reported for a group ("Agent providers", agent-providers.md), in a tab or run by it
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
type LiveCrashedRow = {       // a session whose agent crashed ("Crashes", sessions.md)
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
  session or not, except the reported ones below, and one per Runner agent run from its run started to its run finished (["Subscribed
  events"](events.md#subscribed-events)), and one per agent the app runs itself (`analysis.leads`). The answer is unordered; the panel groups and orders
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
- **Filters** — what the panel hides is its own view: `liveNow.list`, its counts and the badge know nothing of it. The
  choice is kept in the frame's `localStorage` under `pomade-agents.live-now.filters`, a JSON list of `idle`, `first-mates` and `other-projects`.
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

## The sessions contract (git)

`sessions.forRepo` and `sessions.liveIn` follow `pomade-kit/protocol` `agent-sessions` (ARCHITECTURE §5
"The sessions contract"): types and constants imported from the kit; every answer passes the
kit's `checkRepoSessions` / `checkLiveIn` unchanged. Pomade asks them as the caller `pomade`, with a
1.5 s limit (`src/backend/sessions/for-git.ts`).

- **Folders** — the caller's `folder` (absolute, else `invalid-params`) and every recorded folder
  are compared absolute with symlinks resolved; each folder is resolved once and kept 30 s
  (`src/backend/core/real-paths.ts`); one that does not exist stands as it is. Every read that
  matches folders compares this form: `forRepo`, `liveIn` and `find` here, and the attribution
  that gives `RepoSession.project` (["Sessions"](sessions.md#sessions)), so a session matches its repo and its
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
- **A session an agent provider runs itself** (["Agent providers"](agent-providers.md#agent-providers), `live`) is `{ sessionId, agent:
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

## Reads for Runner

`sessions.get`, `sessions.lastMessage` and `sessions.find` (ARCHITECTURE §5), shapes in
`src/shared/sessions.ts`; `src/backend/sessions/for-runner.ts` answers `find`. The `Session`
`get` answers carries `tab` — the agent tab bound to it, or `null` (["Sessions"](sessions.md#sessions)).

```ts
type SessionsGetResult = { session: Session };          // "Sessions", sessions.md

type SessionsLastMessageResult = {
  message: { text: string; at: string | null } | null;  // the agent's last text answer; null while it has not answered
};

type SessionsFindParams = {
  cwd: string;          // absolute
  startedFrom: string;  // ISO 8601 date and time with a zone (Z or ±hh:mm)
  startedTo: string;
  agent?: string;       // roster id: matches the session's agent ("Sessions", sessions.md)
};

type FoundSession = {
  id: string;
  provider: "claude-code" | "codex";
  agent: string;        // roster id: the session's agent ("Sessions", sessions.md)
  cwd: string;          // the start folder, absolute, symlinks resolved
  startedAt: string;    // ISO 8601, as the transcript records it
  lastActiveAt: string;
};
type SessionsFindResult = { sessions: FoundSession[] };  // earliest start first
```

- **The agent** — `Session.summary.agent`, `FoundSession.agent` and `find`'s `agent` are the
  session's agent (["Sessions"](sessions.md#sessions)): the roster id of the agent whose profile holds the session's
  store — the id Runner launched it as, a re-linked agent's included, never the name of a folder
  its profile was re-linked to. A re-link or its Undo changes it for the agent's sessions at once,
  `sessions.changed` says so.
- `Session` carries `hidden` (["Sessions"](sessions.md#sessions)): a hidden session is answered like any other.
- `Session` carries `work` (["Sessions"](sessions.md#sessions)): `true` for a work session — one that counts. A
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

## Session of a tab

`sessions.ofTab` — the session bound to an agent tab, by the tab's lasting id (`POMADE_TAB_ID` in
its terminal); what the `pomade-agents` command asks for its default target. Answered from the
agent tabs Pomade lists (["Bound tabs"](sessions.md#sessions)).

```ts
type SessionsOfTabParams = { tabId: string };
type SessionsOfTabResult = {
  agentTab: boolean;        // Pomade lists an agent tab with this id; false: a plain terminal's tab, or one that is gone
  session: Session | null;  // the session the tab names; null: no agent tab, the agent not prompted yet,
                            // or its transcript not read yet
};
```

An empty or non-string `tabId` is `invalid-params`.

## Agent counts

`sessions.agentCounts` — each agent's counts over work sessions (["Sessions"](sessions.md#sessions)), for the
Roster's frames (ARCHITECTURE §3.3, §3.4); shapes and the counting (`agentCounts`) in
`src/shared/work-sessions.ts`. The windows are the caller's: the rule knows none.

```ts
type AgentCountsParams = {
  weekFrom: string;      // ISO 8601 with a zone: `week` counts the work sessions active, and the ~$ spent, from then on
  projectsFrom: string;  // ISO 8601 with a zone: `ProjectCounts.sessions` counts those active from then on
  timeZone?: string;     // IANA name, the user's: whose days `ProviderCounts.week.days` counts; without it `providers` is []
};

type AgentCountsAnswer = {
  epoch: string;         // the sessions' epoch and revision the counts are of ("Change notice", sessions.md)
  revision: number;
  indexing: boolean;     // the first walk of the stores is still running: the counts are partial
  agents: AgentCounts[]; // every agent with a work session, a provider's own among them; one missing has none
  providers: ProviderCounts[]; // every provider with a session the app lists, by app id, present or not
  withSessions: string[]; // every agent with a session of any status, Skip/Failed included, by id
};

type AgentCounts = {
  agent: string;                                      // roster id: the sessions' agent ("Sessions", sessions.md)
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

## Usage by day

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
- **Money beyond turns:** what Claude Code's own total has above the turns (["Sessions"](sessions.md#sessions)) is in `costUsd` of the day of the
  latest time before its record, with no tokens; in `undated` when no time comes before it.
- **When a turn was spent:** Claude Code — the time of the first record of its API message; Codex —
  the time of the `token_count` record whose totals grew. A record without a usable time counts at the
  latest time before it in the transcript; with none before it, it is `undated`.
- An id no transcript is known of is left out of the answer. Ask again when `sessions.changed` says
  sessions changed; `sessions.list` carries no days.
- Errors: `invalid-params` when `ids` is empty or holds no session ids, or `timeZone` names no time zone.

## Numbers

`sessions.numbers` — what the sessions cost and took in a period, beside the period before; shapes in `src/shared/numbers.ts`, how it comes about in
[analysis "Numbers"](../modules/analysis/numbers.md).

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
- **`standsOut`** is of the whole session (`whole`), the most telling first. The rules are in [analysis "Numbers"](../modules/analysis/numbers.md#what-stands-out).
- **`uncounted`:** work, words and tools come from the facts (["Analysis"](analysis.md#analysis)), which are counted in the background from the copies. `waiting` — not counted yet:
  `analysis.changed` is published as they are counted; `failed` — the copy cannot be read; `withoutCopy` — of the kind Test, or no copies are kept; `behind` — counted, but the session went on since its copy, which is made hourly.
- **Errors:** `invalid-params` — an unknown `period`, no such `timeZone`, an empty `project`. A project without sessions, or that does not exist, has zeros.
