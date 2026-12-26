---
doc: docs/modules/core/limits.md
audience: engineers, product
holds: the accounts' usage limits and the choice of a model by difficulty — how they are read, ranked, shown and set
kind: reference
---

# Limits and model choice

Two features on one set of data:

- **Limits** — what each Claude and Codex account has used of its subscription, shown in the Roster's header,
  on its cards and in [Live now](../sessions/live-now.md). A limit belongs to an account, not to an agent:
  agents signed in to one account share one entry and one read.
- **Model choice** — an agent and a model for a start, by how difficult the work is and by what the
  accounts have left. The app shows the answer in its Settings and publishes it as `models.choose`; it
  starts nothing on it.

Design: [ARCHITECTURE](../../ARCHITECTURE.md) §3.9 (limits) and §3.10 (the choice). Shapes, errors and the
exact calls: [CONTRACTS "Limits"](../../contracts/models-and-limits.md#limits), ["Model choice"](../../contracts/models-and-limits.md#model-choice)
and ["Backend"](../../contracts/backend.md#backend). Users: [Roster](../../user-guide/roster.md),
[Live now](../../user-guide/live-now.md), [Settings](../../user-guide/settings.md).

## Code

| Path | Holds |
|---|---|
| `src/backend/limits/limits.ts` | the rounds of reads, one entry per account, how each agent stands (`startLimits`) |
| `src/backend/limits/user-cli.ts` | finding and running the user's `claude` or `codex`, and naming what went wrong |
| `src/backend/limits/claude-cli.ts`, `claude-usage.ts` | `claude auth status` and `claude -p "/usage"`; the usage report as windows and extra usage |
| `src/backend/limits/codex-cli.ts`, `codex-usage.ts` | `codex app-server`; its answer, and a transcript's `rate_limits`, as windows |
| `src/backend/limits/bands.ts`, `choose.ts` | how an account stands for a model; the chooser, a pure function |
| `src/backend/limits/codex-models.ts` | the models of each Codex account, read after its limits and once an hour |
| `src/backend/limits/options.ts` | the project roster (`roster.options`), each agent and model put to the chooser |
| `src/shared/model-choices.ts`, `start-options.ts` | Claude Code's models and efforts; the project roster's shapes and guard |
| `src/backend/limits/models.ts` | the chooser fed with roster, limits and settings (`startModels`) |
| `src/backend/settings/model-keys.ts`, `model-settings.ts` | the `levels` and `accounts` keys of `settings.yaml` |
| `src/backend/core/run-program.ts`, `src/backend/roster/shell.ts` (`findProgram`) | running a program with a time limit; finding it as the user's shell does |
| `src/shared/limits.ts`, `limits-pace.ts`, `model-choice.ts` | the shapes, guards and levels; the pace of a window |
| `src/ui/limits/` | `useLimits`, the words and tones (`limits-model.ts`), the header's button and popover, Live now's section |
| `src/ui/settings/ModelChoice.tsx`, `model-choice-copy.ts`, `useModelSettings.ts` (on `useAnswer.ts`) | Settings › Accounts and Models by difficulty |

The usage parser, the pace, the bands and the chooser are ported from Infinitary (MIT); the notices are in
`public/THIRD-PARTY-NOTICES.txt`.

## Reading the limits

- **Who reads.** The user's own `claude` and `codex`, as a fresh interactive zsh finds them. The app reads no
  login. A read takes no model turn and keeps no session.
- **Rounds.** At start, every 5 minutes and on `limits.refresh`; one at a time. A round asks each agent that is
  not an orphan who it is signed in as, then reads each account once through its first agent. Nothing waits for
  a round: `limits.list` answers what was read last.
- **Providers apart.** Claude's and Codex's agents are read side by side; one that fails or hangs neither
  delays nor blanks the other. Without a `codex` command nothing is said of Codex.
- **Memory only.** E-mails, shares and plans are kept in no file and no log. `limits.changed` goes out when the
  answer differs.
- **A failed read** keeps the account's last numbers with their time. A Codex account that cannot be read takes
  what its sessions' transcripts last recorded when that is newer and of the same plan
  ([stores](../stores/index.md)). Numbers older than 30 minutes are unknown, never zero.
- **An agent on no account** is signed out, has no subscription (an API key, a cloud provider, or a login
  Claude reports no limits for), or could not be asked. One that could be asked before keeps the sign-in it was
  last seen with.
- **An account's name** is the one given in Settings, else `Claude` / `Codex` while it is its provider's only
  account, else its e-mail.

## On screen (`src/ui/limits/`)

Bars and full rows say the share **used**; an account in short says the share **left**.

- **In short** (`briefOf`): `23% left · 3 d`, of the account's longest limit; a shorter one that is at least
  75 % used, and more used than the longest, stands in its place (`leadWindow`). A limit of one model stands
  only for an account that has no other. `reading…` or `unknown` stand where there is no number.
- **A window** shows its name by its length (`5 hours`, `Week`, `30 days`; `Fable, week` for one model's),
  `N% used`, a bar and one note: `resets …`, `runs out …` when its pace so far uses it up first (not before a
  tenth of its span has passed), `back …` when spent, `not started`, `reset time unknown` or `unknown now`.
  Amber from 75 % used, red from 90 %.
- **The Roster's header** (`LimitsButton`): a block per account, its name over its number; a click opens the
  **Limits** popover — when it was read, **Read the limits now**, a row per account (plan, agents or what is
  wrong with the read, every window), then the agents under **Not signed in**, **No subscription** and **Could
  not ask**. A click outside, Esc or leaving the frame closes it. A narrow header drops its parts in a fixed
  order ([roster-tab](../roster/roster-tab.md)).
- **A card** names its agent's account when there are two or more Claude accounts (`cardAccount`).
- **Not signed in** is the chip of an agent known to have no login (`isSignedOut`, `LoginChip`), on the card,
  the list row and the agent's page, in place of Needs login.
- **Live now** (`LimitsFooter`): the **Limits** section under the list ([live-now](../sessions/live-now.md)).

## Choosing a model (`choose.ts`)

- **Levels:** Simple (`low`), Normal (`medium`, when none is given), Hard (`high`), On demand (`premium`). Each
  stands for one of Haiku, Sonnet, Opus, Fable, in that order until Settings changes it. A level falls back to
  another's model only when every account that may be used has nothing left for its own: Simple to Normal then
  Hard, Normal to Hard then Simple, Hard to Normal, On demand to Hard, Normal and Simple. Nothing falls back
  to On demand.
- **No app asks by level.** Settings marks the table **Not connected yet**; Crew keeps its own levels and names a
  model.
- **A named model** is served or refused, never swapped.
- **Candidates:** the Claude agents signed in to a subscription and not hidden, or the ones the caller names
  (hidden ones too). Codex agents are never chosen. A named agent is bound by its account's limits and switch.
- **Accounts** rank by band — lasts through its resets; runs out first at this pace; a tenth or less left; not
  known — then by share left, then by roster order. A spent account serves nothing, paid usage past the plan
  included. A limit of one model counts for that model only.
- **The agent** is the first of the chosen account's candidates in roster order.
- **A refusal** is an answer with a code and, for used-up limits, the first reset that allows a start.
- **With a project** only agents it offers are chosen; `not-in-project` when none is left.
- **The project roster** says of each agent and model what the chooser would answer for them, so the two agree
  ([CONTRACTS](../../contracts/models-and-limits.md#the-project-roster)).
- **No e-mail** is in an answer of `models.choose` or `roster.options`: a `reason` names an account as the user did, else by the
  agent's id.

## Settings

`settings.yaml` holds `levels` and, by opaque account id, each account's `name` and `automatic`
([App shell](app-shell.md#settings) for the page and its file).

- **Allow automatic starts** exists for Claude accounts only and binds every choice. The first Claude account ever
  seen starts on, every later one off; `see` writes the switch down when a round ends, so it outlives a restart
  and a sign-out.
- **A name** is one line of at most 24 characters and never an e-mail.
- **An unusable file** is never written over. When `levels` or `accounts` cannot be read, the choice is refused
  (`settings-unusable`); when another part of the file is at fault, the choice works and nothing can be changed.
  With no workspace the starting values hold and nothing can be changed.
- **A start right now**, beside each level, is the chooser's own answer (`settings.modelChoice`), not worked out
  by the page. The page asks again on `models.changed`, `limits.changed` and every 30 s.

## Invariants

- The app reads no login and runs no model turn to read a limit.
- A call gets an environment made from a short list and runs in an empty folder under the state folder.
- No e-mail is written to a file, a log or an event.
- Unknown is never read as zero or as full.
- Money past the plan is never counted on.

## Tests

Unit: `claude-cli`, `claude-usage`, `codex-cli`, `codex-usage`, `limits`, `bands`, `choose`,
`options`, `codex-models` and `models`
(`src/backend/limits/*.test.ts`), `model-settings.test.ts`, `shared/limits.test.ts`, `limits-model.test.ts`,
`model-choice-copy.test.ts`, `shell.test.ts`, `codex.test.ts`, `session-store.test.ts`. End to end, against
the stand-in `claude` and `codex` ([testing](testing.md)): `limits.spec.ts`, `codex-limits.spec.ts`,
`model-choice.spec.ts`, `start-options.spec.ts`.

Tickets: E-009, T-051, T-052, T-053, T-055.
