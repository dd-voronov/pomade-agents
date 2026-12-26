---
doc: docs/modules/stores/index.md
audience: engineers, product
holds: how the app reads Claude Code and Codex session stores — roots, folders the user added, watching, reading from the app's copies, parsing, the parse index, tokens, context %, cost and the price table — with a summary of the copies and the archive
kind: reference
---

# stores

Turns the agents' transcript files into one `SessionSummary` per session and keeps them current.
The `sessions` module takes the summaries and adds
records, attribution, live state and what an agent provider reported. Code: `src/backend/stores/`, and `src/backend/copies/` and `src/backend/archive/` for the two pages below. The summary's shape:
[CONTRACTS "Sessions"](../../contracts/sessions.md#sessions); the store's place in the backend:
[CONTRACTS "Backend"](../../contracts/backend.md#backend).

| Page | Summary |
|---|---|
| [copies](copies.md) | The app's own copy of every session's transcript, made hourly and when a session becomes Done: what it holds, why nothing is lost from it, how a session is put back before a resume, taking sessions in from a Harvester store. |
| [archive](archive.md) | Off until the user turns it on: removes the originals of Jobs and Background sessions that have been Done for 3 days, once their copies are sure to hold them. Which sessions, when, the steps, and what leaves a session whole. |

## What is written into the Owner's stores

The app never changes or renames a transcript under `~/.claude`, `~/.codex` or an agent folder's `projects/`. It touches those
folders in two cases:

- **It creates files that are gone**, from its own copy, before a resume ([copies](copies.md#putting-back)). Never over a file that is there.
- **It deletes the originals of old sessions** while the user has the archive on ([archive](archive.md)). A removal that is
  stopped in the middle is undone from the copy.

The code in `src/backend/stores/` only reads: a transcript is opened, read and closed within one call
(`transcript-file.ts`), and the only file written is the parse index in the app's own state
folder. Keep it so: a change that needs a transcript edited is a change to the product, not to this module.

## Where the stores are (`roots.ts`)

| Store | Root | Session file |
|---|---|---|
| built-in `claude` | `~/.claude/projects` | `<encoded-cwd>/<sessionId>.jsonl` |
| folder agent `<name>`, or an agent provider's own folder | `<workspace>/Agents/<name>/projects` | same |
| built-in `codex` | `~/.codex/sessions` | `**/rollout-<launch time>-<sessionId>.jsonl` |
| a folder the user added | anywhere | as its provider's |

- A folder agent is a folder under `<workspace>/Agents/` holding a `CLAUDE.md`, not `_shared`, with
  no "template" in its name (`folderAgentNames`). The roster takes its folder agents from the same
  function, so the two never disagree. Which agent a store's sessions belong to is the roster's
  answer, not the folder's name ([session-data](../sessions/session-data.md) "A session's agent").
- An agent provider's own folder is one the roster names (`claimedFolders`); it needs no `CLAUDE.md`.
- Only regular `.jsonl` files at exactly those depths count. Claude's `memory/` is skipped.
- **Sub-agents' transcripts** are read for what they spent and are no sessions of their own
  (`state.excluded`): Claude Code's in the session's folder (`<sessionId>/subagents/`), and a Codex
  rollout whose `session_meta.source` names a `subagent` ("Sub-agents" below).
- The session's id is the file name's (Claude: the whole name; Codex: the trailing UUID) unless the
  Codex `session_meta` carries an `id`.

## Folders the user added

A folder on the list ([session settings](../core/session-settings.md#folders-the-user-added)) is a store like the others (`addedRoot`). Its sessions
are the built-in agent's of their provider, with records and copies as any.

- **They cannot be resumed**, because no agent looks there, and are never archived.
- **An agent's own folder comes first.** A session that is, or was, in its agent's own folder never gives way to a transcript in an added one.
- **A folder that is gone for a while**, as with an unplugged disk, leaves its sessions to their copies. **One taken off the list** takes
  them along; its files, their records and their copies stay.
- Codex limits are not read from added folders.

## From the copies

A transcript whose original is gone is read from the app's copy of its session ([copies](copies.md)), in its original's place (`held-copies.ts`). The summary is
the same, with `fromCopy` set.

- **The original wins** while it is there. When it comes back, it is read again.
- **On a start**, copies come after every original was read, since only then it is known which are gone. What each copy holds is
  known without unpacking it.
- **One archive is unpacked at a time**, the sessions' own transcripts before their Claude Code sub-agents'. One whose content was parsed already is not unpacked (`isAllOf`).
- **A folder that is no agent's any more** is not read, so its sessions come from their copies too.
- **A file that was put back** counts as written when the original was, not when it was put back.

## Watching and reading (`session-store.ts`)

- **One recursive `fs.watch` per root.** On macOS that is one FSEvents stream per root, so
  hundreds of transcripts cost no descriptors. An event names a path; the path is stat'ed and read
  from its parsed offset, so a repeated or coalesced event costs a stat.
- **Walks.** A root is walked when its watch starts, and again 1 s later (`STREAM_START_MS`): the
  stream starts on its own thread and misses what changed before it runs. A transcript that changed
  is read once more 500 ms later (`RECHECK_MS`) because FSEvents can swallow a second change to a
  path that just changed.
- **2 s tick** (`TICK_MS`). Checks roots that do not exist yet (an agent that never ran, no
  Codex), roots that went away, and roster changes (a folder agent added or removed): the set of
  roots is recomputed each tick and the store follows it.
- **Reads** run four at a time (`CONCURRENCY`), at most two of them Claude Code sub-agents'
  (`SUBAGENT_CONCURRENCY`); events gather 40 ms before they are read (`SETTLE_MS`).
- **The first fill.** Sessions are parsed first and listed at once; then the sub-agents' transcripts are
  read, and the sessions' sums move at most once a second (`FILL_MS`) until `filled` resolves.
- **Revisions.** Every change bumps a revision. `answer(since)` returns the summaries that changed
  after `since.revision` plus the transcripts gone since, or everything when `since` is missing, from
  another `epoch` (one store run) or ahead of the store. `onChange` notices are coalesced to one per
  150 ms (`NOTIFY_MS`). `indexing` is true until the first walk of every root is parsed; `indexed` resolves then.
- **Startup log.** One line: sessions, transcripts, milliseconds, malformed lines; one when the
  sub-agents' transcripts are counted, and one for the sessions that come from copies, if any.

## Parsing

`transcript-file.ts` reads a transcript from where the last parse stopped; `parser.ts` splits the
chunk into lines and hands each to the provider's record reader.

- **Offsets sit on a line boundary.** A last line without its newline is still being written and is
  left for the next read. A line longer than the 1 MiB read buffer grows the buffer.
- **A transcript only grows.** The previous state is reused only when the inode is the same, the
  size is not below the parsed offset, and the byte before the offset is a newline. Anything else is
  another file at the same path and is parsed from the start.
- **A line that is not JSON** is counted (`malformedLines`) and skipped; it never fails a read.
- **`SessionState`** (`session-state.ts`) is the plain-JSON accumulation per transcript: first
  `cwd` and `gitBranch`, time span, latest model and effort, the timeline of what was spent when, the usage records counted,
  Claude Code's own totals, context, first and last user message, last answer, and for Codex the last recorded limits. `summarize` turns it into the `SessionSummary`.
  Message texts are trimmed and cut at 4000 characters, ending in "…" (`MESSAGE_MAX_CHARS`).
- **Claude Code** (`claude.ts`): every record with a `timestamp` widens the time span; sidechain
  records (`isSidechain`) in a session's own transcript count for time only. One API message is written as
  several records that repeat `message.id`, so its usage counts once, at the first record's time; older
  models' first records hold only a part of the output tokens, and what a later one has more is added
  there (the last four messages stay open for it, `OPEN_MESSAGES`). A record with `forkedFrom` is a copy:
  the session it came from counts it. `cost-state` records are Claude Code's own totals ("Cost" below).
  `<synthetic>` and API-error records are no turn. The last text block of an assistant record is the last answer.
- **Codex** (`codex.ts`): `session_meta` on line 0 gives id, `cwd`, branch and whether it is a
  sub-agent; later `session_meta` lines are not this session's (a sub-agent repeats its parent's, a
  resume in the desktop app writes it again). `turn_context` gives the model and effort of the
  turns after it. `token_count` carries cumulative totals; a turn's tokens are the difference
  between consecutive totals, billed at the model in force; a drop in a total means the counters
  restarted and the new total is that turn's share. Tokens before any `turn_context` are counted
  under the model key `unknown`, which is never in the price table.
- **Codex limits:** a `token_count` record may carry `rate_limits`. The last one of the account's own limit
  (`limit_id` `codex` or none) that has a window is kept in the state (`codexLimits`: its time, the plan,
  `primary`, `secondary`). `SessionStore.codexLimits(configDir)` answers the newest among that agent's
  rollouts, a sub-agent's left out, since it may repeat its parent's old records under new times. It stands in
  when Codex cannot be asked ([limits](../core/limits.md)).
- **What counts as the user's message** (`prompts.ts`): not tool results, skill bodies, system
  reminders, command caveats and output, task notifications, interrupt markers, compaction summaries,
  or Pomade's file-context prompt (`Read <file>`). A slash command the user typed is kept as typed.
  Claude Code records with `origin` count only when `origin.kind` is `human`; older records count
  as plain text no client injected. Codex: `user_message` events are the source; rollouts that carry
  none (seen from codex-tui 0.147 to 0.153) fall back to the user `response_item`s that are not
  Codex's own context, and the first `user_message` event drops what the items gave.

## When it was spent (`timeline.ts`)

A state keeps its usage per quarter of an hour, counted from the UTC epoch, so the days of any time zone
are sums of whole quarters and the index holds no zone. A quarter is there when the session wrote any
record in it, spent or not: the quarters are also when it was active. Usage without a time counts at the
latest time before it, or as `undated`. `usageByDay` answers `sessions.usageByDay`; `costSince` gives
`sessions.agentCounts` the cost of a week: only what was spent in it, whenever the session began, and
`daysSpentSince` the days of an agent provider's week: those with tokens or money, a day with records
alone not counted.

## Sub-agents (`families.ts`, `counted.ts`)

What a session's sub-agents spent is part of its tokens, cost and days, at the time they spent it. The
summary's `subAgents` says how much of the two sums it is.

- **Whose they are.** Claude Code: the session whose folder holds the transcript. Codex: the thread that
  `subagent.thread_spawn.parent_thread_id` names, up the chain to a session; a chain that ends nowhere
  counts to none.
- **Once per session.** A sub-agent's transcript may repeat its parent's records. Each counted record
  leaves an 8-character key in the state (`counted`), and a record another transcript of the session
  counts is skipped: the session's own transcript comes first. When a session's transcript turns out later
  to hold what a sub-agent's has counted, the sub-agent's is read again.
- **Not included:** messages, model, context and last activity are the session's own.

## Tokens, context %, cost (`usage.ts`, `prices.ts`, `recorded.ts`)

- **Tokens** are kept per model and price tier, in five kinds: uncached input, output, cache read,
  cache write (5 min), cache write long (1 h). The summary's `tokens` sums them (`input` is uncached
  input; both cache writes are `cacheWrite`). Codex's `input_tokens` includes cached and cache-write
  tokens, so uncached input is the rest.
- **Context %** (`contextPercent` in `src/shared/sessions.ts`): the latest turn's input-side tokens
  over the window. Claude: `input + cache read + cache write` over the price table's window for the
  model. Codex: the latest request's input over `model_context_window` as the rollout records it,
  else the table's. No window, no context: the UI shows nothing, never a guess.
- **Cost** (`costOf`): dollars per million tokens by model, tier and kind, summed turn by turn, so a
  session that switched models or crossed a threshold is billed at what each turn ran at. It is
  `null` (shown "—") when any tokens ran on a model, tier or kind the table has no rate for.
- **Claude Code's own total** (`recorded.ts`). As it exits, Claude Code writes what the whole session cost
  (`cost-state`, `totalCostUSD`), with its sub-agents and calls no transcript holds. What a total has above
  the turns up to its record is dollars without tokens, counted at the latest time before the record. Turns
  after the record add to it. A total is ignored when it is below the turns, not above the one before it,
  unreadable, of another session or a fork, has `hasUnknownModelCost`, or follows a turn without a price. A
  running session shows its turns alone until it exits.
- **Tiers.** `standard`; `long` when a request's whole prompt (all input, cached or not) exceeds the
  model's `longPrompt.above`; `fast` when the Claude record says `speed: "fast"`, every rate times
  `fastMultiplier` (a model without it has no fast rate, so no cost).
- **The price table** (`PRICE_TABLE`) is hand-kept: Anthropic and OpenAI models that occur in the
  stores, with the sources and the date checked in the file's header. Model ids resolve exactly, by a
  listed alias (a dated snapshot) or by a listed context variant (`claude-opus-4-8[1m]`). There is no
  prefix or fuzzy matching, so a new model shows "—" and no context % until a row is added. Claude's
  own `costUSD` in `cost-state` records agrees with these rates; compare there when updating. To
  add a model: a row, a test in `prices.test.ts`.

## The parse index (`index-file.ts`)

`<stateDir>/session-index.json` (`<userData>/app-state/pomade-agents/`) stores, per transcript, its
inode, parsed offset and `SessionState` (for one read from a copy, the hash of its content instead of an inode), so a warm start reads only what grew. It is machine-local
and rebuildable: a missing, corrupt or stale file is a cold start, never an error.

- It is valid only for the parser and prices that wrote it: `PARSER_VERSION` and a fingerprint of
  the whole `PRICE_TABLE`. **Bump `PARSER_VERSION` on any change to `SessionState` or to how a
  record is read**; any edit to the price table invalidates the index by itself.
- Each entry is checked (`isSessionState`) before it is taken over; a file's first read takes its
  carried entry as the previous state and drops it from the carried set. What is left of the set is dropped
  once the first fill ends. A state is written without the fields that are as in a new one.
- Saved atomically (temp file, rename) at most every 5 s while summaries change (`SAVE_MS`), and on
  stop; it stays when the backend stops.

## Invariants

- `src/backend/stores/` is read-only on every store (above); its only write is the index.
- Offsets are always just after a newline; a half-written line is never parsed.
- No descriptor stays open between reads.
- A sub-agent's transcript (`excluded`) keeps its parse state but has no summary.
- A usage record counts once in a session, whichever transcripts repeat it.
- The days and `undated` of a session sum to its cost and tokens. Claude Code's total never lowers a cost.
- A model or tier missing from the price table gives no cost and no context, never an estimate.
- A change that alters what a state holds bumps `PARSER_VERSION`.

## Tests

Unit tests beside each file: `claude.test.ts`, `codex.test.ts`, `parser.test.ts`,
`transcript-file.test.ts` (appends, shrunk or replaced files, long lines, gone files),
`index-file.test.ts` (missing, corrupt and foreign indexes),
`prices.test.ts`, `roots.test.ts`, `timeline.test.ts` (days, zones, weeks), `sub-agents.test.ts`,
`recorded.test.ts` (Claude Code's own totals), `from-copies.test.ts` (originals gone and back, added folders), `session-store.test.ts` (first walk, growth and half-written lines, stores that appear or go away, warm and
corrupt-index starts). They
read the synthetic transcripts in `harness/fixtures/transcripts/` (invented text, the real stores'
record structure) through `test-helpers.ts`; the e2e sandbox seeds its stores from the same
fixtures (`e2e/transcripts.ts`, `harness/sandbox.ts`).

Tickets: T-003, T-052, T-057, T-058, T-059, T-062, T-072, T-073, T-076.
