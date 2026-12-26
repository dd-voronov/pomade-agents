---
doc: docs/contracts/agent-providers.md
audience: engineers
holds: what an app that runs its own agent and sessions reports, how it is checked and kept, and what the app shows and does with it
kind: reference
---

# Agent providers

Served by the backend; every method with its params and its answer, in one table: [published API](published-api.md).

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
    once. A Pomade that knows the source `provider` (["The sessions contract (git)"](session-reads.md#the-sessions-contract-git)) also sends it, and nobody listening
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
- **Place** — ["Attribution"](sessions.md#sessions), `reported`.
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
  second tab (["A link to a session"](manifest-and-surfaces.md#surfaces-and-routes)).
- **Reported texts are another app's data.** Show them as text, the icon only as an image (`<img>` with a
  data URL): `ProviderIcon` (`src/ui/core/`), which writes the icon's `currentColor` as the colour of the
  text it stands in, since an image takes none from the page.
- **On the Roster** the agent of every present provider has a card and a row (ARCHITECTURE §3.3). Its numbers
  are ["Agent counts"](session-reads.md#agent-counts) `providers`; the card says that small background calls aren't counted, and nothing of the
  rest being complete. With `settings` it has a Settings button: `apps.open(app, settings)`.
