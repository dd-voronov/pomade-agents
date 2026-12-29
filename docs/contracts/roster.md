---
doc: docs/contracts/roster.md
audience: engineers
holds: the `roster.*` methods — `RosterAgent` and the profile, launch specs, creating an agent, permissions, memory and model of an agent, connections, folders with no agent, relinking
kind: reference
---

# Roster

Served by the backend; every method with its params and its answer, in one table: [published API](published-api.md).

The agents and their profiles (ARCHITECTURE §3.1, §3.2, §3.5), all shapes in `src/shared/roster.ts`;
`src/backend/roster/` keeps them.

**Agents.** The built-ins `claude` and `codex`; one folder agent per `<workspace>/Agents/<name>/`
holding a `CLAUDE.md` (not `_shared`, nothing with "template" in its name; a folder named `claude`
or `codex` is the built-in) — the same definition the session stores use (`folderAgentNames`,
`src/backend/stores/roots.ts`); and every profile in `agents/`, whose agent may be gone. A folder
whose name cannot name a file (`[A-Za-z0-9][A-Za-z0-9._-]*`, at most 128 characters) is left out
and logged. A folder that is an agent provider's own (["Agent providers"](agent-providers.md#agent-providers)) is no agent and gets no profile; one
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

- Read and written like the session records (["Backend"](backend.md#backend)): YAML 1.2 core, only changed keys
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
(["Agent counts"](session-reads.md#agent-counts)). Every card and row reads from these: the order and the hidden section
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
  | `shell` | a fresh `zsh -ilc` resolves it (`whence -v`): `detail` is zsh's line, `ls is /bin/ls`. The exact alias a Create of the name writes does not count: its folder is gone, so it is a leftover |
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
  every other key of the file (comments and extra keys included) — the rewrite rules of ["Backend"](backend.md#backend). At least one of `role`, `tags`, `modes` and `hidden` is required.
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
type RemoveOrphanResult = { agent: string; left: string[] };  // left: what could not be taken away besides the profile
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
  sessions are its sessions (["A session's agent"](sessions.md#sessions), ["Sessions"](sessions.md#sessions)). `undo` holds the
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
  nothing else is left in it — never an agent folder — and reads the roster again. Then it takes
  away what the agent left (`src/backend/roster/remove-agent.ts`): the alias line a Create writes, out
  of the rc file, when the line is exactly that and its folder is gone, and the id out of every
  project's visible agents (`project.setAgents`). What of these fails is in `left`, one line each; the
  profile stays removed. Errors as `roster.relink`; a profile already gone is no error, an agent no longer an
  orphan is `invalid-params`.

**Deleting an agent: `roster.delete`** `{ agent }` → `RemoveOrphanResult` (`src/backend/roster/delete-agent.ts`):

- It brings every session in the agent's folder into the app's copies, Test ones too, then moves the folder to the
  macOS Trash (`/usr/bin/trash`, macOS 15 or later), then does what `roster.removeOrphan` does. The sessions stay in
  `sessions.list` with `agentGone`.
- Errors, with nothing deleted: `not-found` (no such agent, or an orphan); `invalid-params` (a built-in, an agent whose
  folder is not directly in `Agents/` or is another agent's too, an unusable `agent.yaml`); `not-ready` (no workspace,
  something runs with the agent — an idle tab counts —, or it is being deleted); `io-error` (a session could not be
  copied, or the folder not moved).
- What could not be taken away once the folder moved is in `left`.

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
