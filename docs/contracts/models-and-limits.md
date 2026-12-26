---
doc: docs/contracts/models-and-limits.md
audience: engineers
holds: the accounts' usage limits, choosing a model by difficulty and remaining limits with its settings, and what another app may start in a project
kind: reference
---

# Limits, model choice and the project roster

Served by the backend; every method with its params and its answer, in one table: [published API](published-api.md).

## Limits

The accounts' usage limits (ARCHITECTURE §3.9), shapes, guards and `readingKnown` in
`src/shared/limits.ts`, the pace of a window in `src/shared/limits-pace.ts`; read by
`src/backend/limits/`, shown by `src/ui/limits/`.

```ts
type LimitsAnswer = {
  epoch: string; revision: number;
  reading: boolean;             // a round of reads is under way
  checkedAt: string | null;     // ISO 8601: when the last round ended; null before the first has
  problem: string | null;       // why no Claude Code agent could be asked (no `claude` found), one sentence
  accounts: LimitAccount[];     // Claude's, then Codex's; each in the roster's order of their first agent
  agents: LimitAgent[];         // Claude Code's, then Codex's, no orphan; no Codex agent without a `codex` command
};
type LimitAccount = {
  id: string;                   // opaque, the same across restarts
  provider: "claude" | "codex";
  name: string;                 // the user's ("Model choice" below), else the provider's while it is its only account, else the e-mail
  email: string | null;
  plan: string | null;          // the provider's word: "max", "team", "go"
  agents: string[];             // roster ids, in the roster's order
  state: "pending" | "ok" | "unreadable"; // the latest try; unreadable keeps the windows read before it
  readAt: string | null;        // ISO 8601: when `windows` were read
  windows: LimitWindow[];       // the whole account's first, shortest first; then the scoped ones
  extraUsage: { state: "off" | "available" | "spent"; usedPercent: number | null } | null; // null: not told, as for Codex
};
type LimitWindow = {
  id: string;                   // unique in its account, the same from read to read: "session", "weekly_scoped:fable", "primary"
  seconds: number | null;       // its length, any; null: not told
  scope: { kind: "model" | "surface"; name: string } | null; // null: the whole account
  usedPercent: number;          // 0 to 100, unrounded
  resetsAt: string | null;      // ISO 8601; null: not started, or not told
};
type LimitAgent = {
  agent: string;                // roster id
  state: "account" | "signed-out" | "no-subscription" | "unknown"; // unknown: it could not be asked
  account: string | null;       // an id of `accounts` when `state` is "account"
};
```

- **Age** — a reading is worth something for 30 minutes (`READING_KNOWN_MS`); past that a reader shows
  its numbers as unknown (`readingKnown(account, now)`). The answer does not say it: it depends on the clock.
- **An account** is one e-mail and organisation, as `claude auth status` gives them; for Codex, the e-mail
  `account/read` gives. The same e-mail at both providers is two accounts.
- **A Codex account that is `unreadable`** may hold the last reading its sessions recorded; `readAt` is then the
  record's time, and `email` is `null` if Codex never said who is signed in.
- **`limits.refresh`** starts a round, or joins the one under way, and answers at once.
- **Change notice — `limits.changed`** `{ epoch, revision }`: published when `limits.list` answers
  differently — a round began or ended, an account was read or renamed. It names no account.
- **Privacy** — `email`, and `name` with several accounts, hold an e-mail. The backend writes neither to a
  file, a log or an event; a caller of `limits.list` keeps to the same.

## Model choice

An agent and a model for a start, by difficulty and remaining limits (ARCHITECTURE §3.10). Shapes and guards in
`src/shared/model-choice.ts`; chosen by `src/backend/limits/choose.ts`; the settings kept by
`src/backend/settings/model-settings.ts` and shown by `src/ui/settings/ModelChoice.tsx`.

**`models.choose`** — for other apps:

```ts
type ChooseParams = {
  project?: string;             // a Pomade project id, "__workspace__" for the Workspace project: only
                                // agents it offers are chosen; absent: no such bound
  level?: "low" | "medium" | "high" | "premium"; // absent: medium; not looked at with `model`
  agents?: string[];            // roster ids to choose among, at least one; absent: every signed-in
                                // Claude agent that is not hidden
  model?: string;               // this model and no other: "opus", "opus[1m]", "claude-opus-5-6"
};
type ModelChoice =
  | {
      chosen: true;
      agent: string;            // roster id
      model: string;            // what `claude --model` takes: "haiku", "sonnet", "opus", "fable",
                                // or the named model as given
      account: string;          // an id of `limits.list`
      level: Level | null;      // the level whose model it is; null for a named model
      code: "level"             // the model of the level asked for
          | "fallback"          // of another level: the asked one's is used up on every account
          | "named";            // named by the caller
      band: "room" | "conserve" | "near-floor" | "unknown";
      leftPercent: number | null; // 0 to 100, unrounded: the share left of the tightest limit; null: not known
      reason: string;           // one plain sentence
    }
  | {
      chosen: false;
      code: "used-up"           // no account that may be used has anything left for a model that would do
          | "none-automatic"    // "Allow automatic starts" is off for every account of the candidates
          | "not-signed-in"     // no candidate is signed in to a Claude subscription
          | "not-read-yet"      // who the candidates are signed in as is not known: ask again in a moment
          | "not-in-project"    // the project offers none of the named agents, or no Claude agent at all
          | "codex-unsupported" // only Codex agents were named
          | "unknown-model"     // the named model is of none of the four families
          | "settings-unusable"; // settings.yaml cannot be read
      resetsAt: string | null;  // ISO 8601, with "used-up": the first reset that would allow a start;
                                // null: none is known, and with every other code
      reason: string;
    };
```

- **A refusal is an answer, not an error.** Errors are for a malformed call: `invalid-params`, and
  `not-found` for a named agent that is not in the roster or is an orphan, and for a project Pomade does not have.
- **With `project`** the choice is among the agents `roster.agentsFor` answers for it: a hidden agent is offered by
  none, so it is not chosen even when named. Of several named agents, those outside the project are passed over;
  `not-in-project` is for when none is left. Without `project` a named agent is taken wherever it is connected.
- **It never waits** for a read of the limits: the answer is from what was read last. With `project` it asks Pomade
  which agents that offers. It holds for now; ask
  right before the start.
- **`band`** — how the account stands for that model: `room` lasts through its resets, `conserve` would run
  out before one at the pace so far, `near-floor` has a tenth or less left, `unknown` has no usable reading
  (older than 30 minutes, failed, pending, or its reset has passed since) or none its pace can be told from.
  Accounts rank in that order, then by `leftPercent`.
- **`resetsAt`** — an account is back when all its spent limits for the model are; the earliest of these over
  the accounts and models that were tried.
- **Name a `model`** when your app has its own levels of difficulty, as Crew does, and ask again with the next one after
  `used-up`. `level` follows the Agents app's own table, which no app uses.
- **Named agents** are bound by their account's limits and by its switch "Allow automatic starts", as any other. To
  start an agent whatever its limits, start it without asking.
- **Paid usage past the plan** is never counted on: a spent account is spent.
- **Privacy** — no answer holds an e-mail. `reason` names an account as the user did, else by the
  agent's id. It does not tell the time of the reset: a caller words `resetsAt` itself.

**The settings** — for the app's own frames:

```ts
type ModelSettings = {
  off: string | null;           // why they cannot be changed now
  levels: Record<Level, "haiku" | "sonnet" | "opus" | "fable">;
  automatic: Record<string, boolean>; // by account id, Claude accounts only
  now: Record<Level, ModelChoice>;    // what `models.choose({ level })` answers now
  limits: LimitsAnswer;
};
```

- **`settings.setAccount`** — `name` is one line of at most 24 characters and never an e-mail
  (`invalid-params`); `null` or empty brings the automatic name back. `automatic` for a Codex account is
  `invalid-params`; an account not in `limits.list` is `not-found`.
  A Codex account whose e-mail is not known is another account than the one with it, and keeps its own name.
- **Both changes** answer the settings after the write; `not-ready` with `off`'s words while they cannot be
  made, `io-error` when the file cannot be written.
- **Change notice — `models.changed`** `{ epoch, revision }`: the names, the switches, the map or `off` changed,
  here or by hand in the file, or a Codex account has other models ("The project roster" below). `now` also changes with the limits (`limits.changed`) and the clock.

## The project roster

What another app can start in a project: every agent, its models and their efforts, the account it uses with its
limits, and whether it may be started now. Shapes and the guard `isStartOptions` in `src/shared/start-options.ts`;
built by `src/backend/limits/options.ts`.

**The two calls.** Read `roster.options` to fill a table of what to start on, and ask `models.choose` with `project`,
`model` and perhaps `agents` right before each start. The project roster puts every agent and model to the chooser, so both
say the same of an agent at the same moment.

**`roster.options`** — for other apps:

```ts
type StartOptionsParams = {
  project?: string;             // a Pomade project id, "__workspace__" for the Workspace project;
                                // absent: every agent of the workspace
};
type StartOptions = {
  project: string | null;       // the one asked for
  reading: boolean;             // the limits are being read now
  checkedAt: string | null;     // ISO 8601: when the last round of reads ended; null before the first has
  agents: AgentOption[];        // in the roster's order
  accounts: AccountOption[];    // those the agents above are signed in to, each once
};
type AgentOption = {
  agent: string;                // roster id
  name: string;
  provider: "claude" | "codex";
  account: string | null;       // an id of `accounts`; null: signed in to none, or not known
  blocked: StartBlock | null;   // null: at least one of its models may be started now
  models: ModelOption[] | null; // null: not known; never empty
};
type ModelOption = {
  model: string;                // what the provider's `--model` takes: "opus"
  name: string;                 // for a screen: "Opus"
  efforts: string[] | null;     // what its effort option takes, lightest first; []: none; null: not known
  blocked: StartBlock | null;   // null: the agent may be started on it now
  band: "room" | "conserve" | "near-floor" | "unknown" | null; // as in `models.choose`; null while blocked
  leftPercent: number | null;   // 0 to 100, unrounded: the share left of the tightest limit;
                                // null while blocked, or when not known
};
type StartBlock = {
  code: RefusedCode;            // what `models.choose` refuses with for this agent alone
  resetsAt: string | null;      // ISO 8601, with "used-up": when a start is possible again; null: not known,
                                // and with every other code
  reason: string;               // one plain sentence
};
type AccountOption = {
  id: string;                   // opaque, the same as in `limits.list` and `models.choose`
  provider: "claude" | "codex";
  name: string | null;          // the name the user gave it; null: none
  plan: string | null;          // the provider's word: "max", "team", "go"
  automatic: boolean | null;    // "Allow automatic starts"; null: Codex, which has no such switch, or
                                // settings.yaml cannot be read
  state: "pending" | "ok" | "unreadable"; // the latest read; unreadable keeps the windows read before it
  readAt: string | null;        // ISO 8601: when `windows` were read
  known: boolean;               // `windows` still tell what is used now: read without failure in the last 30 minutes
  windows: LimitWindow[];       // as in "Limits"
};
```

- **An agent that cannot be started stays,** with why: `not-signed-in`, `none-automatic`, `used-up`, `not-read-yet`,
  `codex-unsupported` or `settings-unusable`. An agent of another project is not in the answer.
- **Which agents:** those of `roster.agentsFor` for the project; without one, those of `roster.list`. A hidden agent
  and an orphan are in neither. An agent whose `agent.yaml` cannot be used is there, under its first-sight values.
- **An unknown limit does not block:** `band: "unknown"` may be started, as `models.choose` would.
- **A limit of one model** blocks that model alone. The agent's own `blocked` is set when every model is blocked; with
  `used-up` its `resetsAt` is then the earliest of theirs.
- **Claude Code's models** are the aliases `haiku`, `sonnet`, `opus` and `fable`, each the latest of its family. The
  efforts are those `claude --effort` takes for what the alias stands for with a subscription. An older model
  named in full may take fewer; Claude Code then runs at the highest one it has below.
- **Codex's models** are those its account is offered (`model/list`), under the names `codex --model` takes, the
  hidden ones left out. They are read after the account's limits, once an hour; a failed read keeps the last list.
  They are `null` before the first read and for an agent on no ChatGPT account. Naming one to `models.choose` is `unknown-model`.
- **It never waits** for a read, only for Pomade to say which agents the project offers. "Now" is the limits at this
  moment: the app keeps no hours in which an agent may run.
- **Errors:** `not-found` for a project Pomade does not have, `invalid-params` for a malformed one.
- **When to ask again:** on `roster.changed`, `limits.changed` and `models.changed`. No event of this app tells that a
  project's agents changed, and `known` and `band` also change with the clock.
- **Privacy** — no e-mail in the answer: an account without a given name has only its `id`.
