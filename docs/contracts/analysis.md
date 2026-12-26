---
doc: docs/contracts/analysis.md
audience: engineers
holds: the `analysis.*` methods — a session's facts and prepared text, the runs and their results, starting an analysis and its schedule, the language stream, suggestions; the analysis database
kind: reference
---

# Analysis of sessions

Served by the backend; every method with its params and its answer, in one table: [published API](published-api.md).

## Analysis

`analysis.facts` and `analysis.text` — a session's numbers and its conversation prepared for reading, made by rules from the app's copy of it
(`src/shared/analysis.ts`; how: [analysis](../modules/analysis/index.md)).

```ts
type PreparedTextParams = {
  id: string;
  stream?: "knowledge" | "language" | "work"; // which entries, and how detailed the times; absent: knowledge
  from?: number;                              // the last line read before: `through` of that answer
};
type PreparedText = {
  id: string; provider: SessionProvider; stream: Stream;
  rules: number;                              // which rules made it: another number may give another text
  through: number;                            // the transcript's whole lines
  copiedAt: string;
  pieces: Piece[];
};
type Piece = {
  number: number;                             // from 1
  read: boolean;                              // all of it comes up to `from`, or is a fork's copy of its parent
  from: number; through: number;              // lines of the transcript
  tokens: number;                             // estimated; under 100,000 in truth
  cut: "end" | "context" | "turn" | "entry" | "text"; // what ends it
  text: string;
};
```

- **The text:** `== YYYY-MM-DD (UTC) ==` where a day begins, then an entry per line: `L<line> HH:MM WHO: text` (`work`: `HH:MM:SS`, and `[after 5 min]`,
  `[took 12 s]`). `L` is the entry's line in the transcript. Further lines of an entry begin with a space, so no text can pass for an entry. WHO:

| Begins | Entry |
|---|---|
| `USER`, `USER (…)` | the user's message; in brackets how it came: `while the agent worked`, `answers the dialog`, `comments on an artifact`, `runs a command`, `runs in the shell`, `takes a suggested message` |
| `USER refused:`, `USER stopped the agent` | a refusal, with `and said:` and their words; an interruption |
| `APP <name>` | a text an app or a script wrote in the user's place |
| `AGENT`, `AGENT (asks in a dialog)`, `AGENT (its plan)`, `AGENT (while working)` | replies; a remark between tools |
| `AGENT did:` | tools |
| `SUB-AGENT "<name>" reports:`, `SUB-AGENT "<name>":`, `SESSION "<name>":` | a report; a message |
| `FAILED <what>:`, `SYSTEM:` | a failure; Claude Code's or Codex's own words |
| `CONTEXT COMPACTED`, `CONTEXT CLEARED by the user`, `CONTEXT of an earlier conversation` | a compaction with its errors and fixes; `/clear`; the summary of a conversation that is not here |

- **Parts of a message:** typed words have no label; `[pasted]`, `[chosen]` (from what was offered), `[as said at L12]` and `[like L12, changed]` (an agent said it at
  that line) stand before the others. `(not certain: …)` after WHO: the author is a guess, with the reason. `<hidden: kind>` stands for a secret.
- **The same transcript gives the same text.** One that grew gives, with `from`, the pieces up to there as they were, and new ones; only a secret recognised later
  may be hidden in the old ones too.
- **`SessionFacts`**: `rules`, `transcript` (`sha256`, `lines`, `copiedAt`), `startedAt`, `endedAt`, `time` (`spanMs`, `workedMs`, `waitedForUserMs`, `waitedForEventsMs`,
  `dialogMs`, `subAgentsMs`, `testsMs`, `toolsMs`), `tokens`, `costUsd`, `models`, `turns` (each with its line, who set it off, times, tools, tokens and ~$),
  `activity` (by the quarter of an hour: work time, the user's messages and words, the tools, the sub-agents' too), `tools`, `testRuns`, `subAgents`, `compactions`,
  `clears`, `refusals`, `interruptions`, `failures`, `loaded` (what was put into the context, in estimated tokens), `user` (messages, words typed, words
  pasted, answers, comments). Tokens, ~$ and times are the summary's when the copy is as new as the transcript.
  A sub-agent: `{ id, name, task, models, startedAt, endedAt, workedMs, tools, toolsFailed, tests: { runs, failed, ms }, failed, tokens, costUsd }`; `task`: the first 600 characters of what it was told, secrets hidden, `null` when not known; `failed`: it ended in an error.
- **Errors:** `not-found` — no such session; `not-ready` — it has no copy, or a damaged one, or no workspace is open; `invalid-params` — also a `from` past the last line.

**Analysis database** — `<workspace>/Apps/pomade-agents/analysis.sqlite`, SQLite, 0600, kept out of git by a line in the folder's `.gitignore`. `application_id` `0x506f6d41`,
`user_version` the version of its tables (`src/backend/analysis/schema.ts`), 3; a file of version 1 or 2 is brought to it when it is opened: `session_facts` (a row per session: columns for sums, `details` the `SessionFacts`),
`language_finds`, `language_words` (the user's own words that were read, per piece, day and script), `documents` (each version of a document with its text), `suggestions` (`project` NULL: everywhere; `state` as its steps leave it), `suggestion_steps` (what the user did with each, with its time, and when it was taken back), `notes` (weak signs for the next runs; `about`: the suggestion that was not followed, `suggestion`: what was made of it), `sightings` (each time a note was seen, and proof added to a suggestion), `looked_sessions` (which sessions of a project the stream `work` covers, one a line), `meta` (`since`), `progress` (per source and stream: the last line read, state, attempts, the last failure),
`pieces`, `runs` (`agents` and `models` as it was started with, NULL: the settings'), `run_sources`, `work` (a step given to an agent; `batch`: the first work of those given together, `tokens`: its size, `model`: what its agent was), `finds` (every find of the knowledge stream with what became of it), `marks` (what the user found wrong). Only the backend writes it. A file that is
damaged, another program's or of a newer version is never written.

## Analysis runs

How agents get the work of the analysis and hand in what they found, and what there is to see of it (`src/shared/analysis-runs.ts`, which has every shape; how it works, and the
JSON of each step: [runs](../modules/analysis/runs.md)).

| Method | Params → answer |
|---|---|
| `analysis.start` | `{ limit?, sources?, streams?, options?, models?, agents?, session?, tabId? }` → `{ run, streams, limit, waiting, left, options, skillNotes }`. `options`: what the steps are told, with what the settings added. `left` (`{ stream, why }[]`): the streams that cannot run now, as when the graph is refused; the others run. It is an error only when a stream was named, or none can. `limit`: absent, the setting `sessionsPerRun`, or as many as are named when those are more, and for `work` 100. It is 1–100, or `"all"`: all that wait when the run begins. The stream `work` without `optimiseFor` in `options` gets the setting `aim`. `sources` (`{ kind: "session" \| "document" \| "project", id }`): only these, due or not. `models` (by step) and `agents`, for this run: absent, those of the settings |
| `analysis.next` | `{ run, waitMs? }` → `{ assignments, out, then }`: all that can be given now. An assignment is for one sub-agent: `{ works, stream, step, skill, skillPath, model, task }`; `works`: `{ work, stream, step, source, piece }[]`, in the order to do them; `skillPath`: the `SKILL.md` to follow, absolute; `model`: `sonnet`, `opus`, `haiku` or `null`; `task`: all that the sub-agent is told. `out`: what agents have now, `{ works, step, since }[]`. `then`: `do`, `wait` (until a work comes to its end), `again` (at once), `end`. `waitMs`, 20,000 at most: wait so long for a change when there is nothing to give; the answer to a change is `again` |
| `analysis.work` | `{ work }` → `{ assignment, options, material, files }`; `assignment`: the work, as in `works` above. `not-ready` for a merge while an earlier one of its batch is not handed in |
| `analysis.handIn` | `{ work, result, skill? }` → `{ ok: true, told, already? }`, `{ ok: false, problems }` (nothing kept, the work is still the agent's) or `{ ok: false, gone }` (it is not) |
| `analysis.fail` · `analysis.end` | `{ works, reason }` → `{ works: { work, gaveUp, final }[] }`; `gaveUp`: false when it was handed in or stopped before, and stays so; `final`: not tried again by itself · `{ run }` → what came of the run (`RunEnded`), for one who tells the user; of `work`: the titles of `suggestions`, how many new `notes`, and `added`, `{ suggestions, notes }`: how many of before got more proof |
| `analysis.ask` · `analysis.retry` | `{ sources, streams? }` → `{ sources: { source, asked, why, left? }[] }`; `why`: nothing is to be done for it; `left`: the streams that were not asked while others were, each with its `why` |
| `analysis.list` | `{ states?, kinds?, limit? }` → `{ totals, lastRun, running, next, items, since, skillNotes }`. `kinds`: only sources of these kinds (`session`, `document`, `project`), in the totals too, and only runs that read them. `next`: `{ sessions, work }`, when Runner starts each, ISO 8601, `null` when it is off. An item: a source with its `state` (`running`, `failed`, `waiting`, `analysed`, `skipped`), `title`, `project`, `spent`, `goesOn` (a run has done some of it and gives out its next step, so it is `waiting` for a moment only) and per stream the state, step, piece, reason, attempts and counts. A run: also `failedSources`, in how many of its sources a step failed, and of a run of `work` `gave`, `{ suggestions, notes, added }`. `notes` of an item: how many notes have a proof from the session; absent: none. 200 items, at most 5000; `totals` count all |
| `analysis.results` | a source → `{ item, facts, readings, shown, knowledge, language, suggestions, steps }`: all that came of it, and each go at a step with its times, skill, tokens and `model` (`null`: not known); the time (`ms`) and tokens of works that one agent did together are shared by their sizes. `readings`: `{ stream, number, askedAt, pieces, begunAt, endedAt, skills, models, graphs }[]`, one for each time it was read from its beginning; a find of `knowledge` or `language` names its `reading`. `shown`: by stream, the reading whose finds hold now: the last one of which a piece is done. A find of `knowledge` has `why` (or `null`), `refused` (a list) and `once`, as the review left them, and `graph`, what the graph has of it now, `{ recurrence, status, other, open }` or `null`; `other`: `{ id, text }` of the signal it replaced or contradicts; `open`: the user has not said yet which of the two holds |
| `analysis.glance` | a source → `{ item, gave, failedAt, left, since, next }`, for one line about it, without its finds. `item`: as in `analysis.list`, `null` when it was not read and does not wait. `gave`: `{ pieces, language, suggestions, notes }`, of the readings `shown`. `failedAt`: when a step of it failed last. `left`: the streams that cannot run now, as in `analysis.start`. `next`: when Runner starts the next run over sessions |
| `analysis.mark` | `{ kind: "knowledge" \| "language" \| "signal", id, wrong, note? }` → `{ mark, signal, status }`; `status`: the signal's in the graph now |
| `analysis.contradictions` · `analysis.settle` | → `{ pairs }`, both sides still active and not said both to hold · `{ holds, gives }`: the second is replaced; or `{ both: [id, id], undo? }`: both hold and stay as they are → `{ wrote }` |
| `analysis.job` | `{ write? }` → `{ text, path, state }`; `state`: `shown`, `written`, `there` (a file of that name stays as it is), `no-runner` |

- **The skills in the workspace** — `Knowledge/_skills/apps/pomade-agents/<name>/`, a copy of each `skills/analysis-*` of the build, made at the backend's start (`src/backend/skills/placed-skills.ts`).
  `.placed.json` in it: `{ version, files: { <path>: <sha256> } }`, as it was put there. Only a copy that still matches it is replaced, and not by an older version; anything else stays.
  `skillNotes`: sentences for the user on what stayed or could not be placed. Without `Knowledge` nothing is made and `skillPath` is in the installed app ([skills](../modules/analysis/skills.md)).
- **Change notice — `analysis.changed`** `{ epoch, revision }`: `list`, `results`, `glance`, `schedule` or `suggestions` answers differently.
- **Errors:** `not-found` — no such run, work, find or signal; `not-ready` — not now: a run that is over, a graph another tool is writing, no workspace; `invalid-params`; `io-error` — the
  database or the graph cannot be used.
- **`spent`** (`{ tokens, costUsd }`, tokens by kind as in `SessionSummary`) is `null` when it is not known: of a step while its run goes on, or when its agent did several works; of a run when its leader is not known.

## Starting an analysis

A run now, by Runner's schedule, and once more over what was read (`src/shared/analysis-starting.ts`; how: [runs](../modules/analysis/runs.md#starting-a-run)). Errors as above.

| Method | Params → answer |
|---|---|
| `analysis.run` | `{ what?, sources?, limit?, again?, aim?, agent? }` → `{ lead, launch, sources, left }`. Starts an agent that leads a run, with no tab ([leads](../modules/analysis/leads.md)). `lead`: its session in the app's keeper. `what`: `sessions` (absent) or `work`. `limit`: as in `analysis.start`, for this run only. At most 100 `sources`. `again`: the `sources` from their beginning. `launch`: what was started, `{ agentId, mode, model?, prompt }`; `model`: the leader's, for a Claude agent. `sources`: what became of each, as in `analysis.ask`. `left`: the streams that cannot run now, as in `analysis.start`. `not-ready` with the reason: a run is on, an agent is about to begin one, nothing waits, or Pomade is older than 0.6.0 |
| `analysis.leads` | → `{ leads: LeadTold[] }`: the agents that lead a run now, and of each `what` the app's last one that ended |
| `analysis.stop` | `{ lead }` → as `analysis.leads`. Ends one of the app's own; what it handed in stays, and the next run takes the rest. `not-found`: it has ended, or is Runner's |
| `analysis.again` | `{ sources, streams? }` → as `analysis.ask`: read from the beginning in the next run; a document whole, as it is now; a project, in the stream `work`, with all its sessions |
| `analysis.schedule` | → `{ noRunner, sessions, sessionsPerRun, work, aim, models, agents, off }`. `noRunner`: why there is no schedule, or `null`. `sessions`, `work`: `{ path, exists, problem, on, schedule, words, next, agent, mode }` as the job's file says. `sessionsPerRun`: how many sources a run takes, sessions and documents alike, 1–100 or `"all"`. `models`: `{ lead, extract, review, merge, language, suggest }`, each `sonnet`, `opus` or `haiku`. `agents`: how many sub-agents a run has at a time, 1–10. `off`: why these settings cannot be changed or are not taken, or `null` |
| `analysis.setSchedule` | `{ what, on?, schedule?, sessionsPerRun?, aim?, models?, agents? }` → as `analysis.schedule`. `sessionsPerRun` (1–100 or `"all"`) with `sessions`, `aim` (`speed`, `effort`, `tokens`) with `work`. `models` (those that change) and `agents` with either. `not-ready`: no Runner, or a file that cannot be used |

- **`LeadTold`** (`src/shared/analysis-leads.ts`), told anew with `analysis.changed`:

  ```ts
  type LeadTold = {
    lead: string;               // its session in the keeper of `app`: what tabs.openAttached opens while it goes on
    app: string;                // "pomade-agents", or "pomade-runner" for one that a schedule started
    what: "sessions" | "work";
    run: number | null;         // the run it leads; null: it has begun none
    session: string | null;     // the agent's own session; null while not known
    sources: SourceRef[];       // what its run took; before there is one, what it was started for by name
    startedAt: string;
    waitsSince: string | null;  // since when it waits for the user; null: it does not
    ended: { at: string; state: "done" | "failed" | "stopped-by-you"; reason: string | null } | null;  // reason: why it failed
  };
  ```
- **`schedule`:** the `schedule:` of a Runner job as JSON, in the format of `pomade-kit/schedule`, for both kinds. It is `null` when the job has a schedule that cannot be set here, or another trigger; `words` tells it.

  | Shape | Example |
  |---|---|
  | `every` | `{ "every": { "minutes": 30 } }` · `{ "every": { "hours": 2, "from": "9:00", "to": "19:00" }, "only": "weekdays" }` |
  | `daily` | `{ "daily": { "at": "3:00" } }` · `{ "daily": { "at": ["9:00", "13:00"] }, "only": "weekends" }` |
  | `weekly` | `{ "weekly": { "days": ["mon", "thu"], "at": "9:00" } }` |
  | `monthly` | `{ "monthly": { "days": [1, 15, "last", "first mon", "last fri"], "at": "9:00" } }` |

  Refused with `invalid-params`, each problem with its field: `once`, `always`, `after-completion`, every n-th day or week, some months only, a fifth weekday, `start` and `end`.
- **A schedule that is not saved yet** needs no call: `readRepeating(fields)` (`src/shared/analysis-starting.ts`) gives the schedule or the errors by field, and `describeSchedule` and `nextOccurrence` of `pomade-kit/schedule`
  its words and next runs. The backend uses the same three. A key without a value is left out; `null` is an error.
- **The job files:** `Apps/pomade-runner/jobs/session-analysis.md` and `how-we-work.md`, in Runner's format. The app writes `enabled` and the trigger (`schedule`, taking away `hook` and `after`), and keeps every other byte.
- **The first message** of an agent the app or its job starts begins with `[pomade-agents] context (not the user): an analysis of sessions`, as it is or, in a tab, as one paste. A session that begins so is of kind `job` and is never analysed.

## Language

What the language stream found in how the user writes, the documents it reads, and its switch per project (`src/shared/language.ts`, which has every shape; how it works:
[runs](../modules/analysis/runs.md#the-language-step)).

| Method | Params → answer |
|---|---|
| `analysis.language` | `{ types?, language?, habit?, situation?, kind?, source?, reading?, project?, from?, to?, wrong?, limit? }` → `{ finds, total, byType, habits, words, readings? }`. `reading`: of this reading of each source, by its number. `readings`, with `source` or `reading`: every reading of the sources that fit, with its times, skills and models |
| `analysis.documents` | → `{ folder, shown, documents }`. A document: `{ name, state, reason, for, situation, aboutProblem, words, writtenAt }`; `state`: `waiting`, `analysed`, `not-read` (`reason` says why) |
| `analysis.addDocument` | `{ name?, text \| base64 \| path, for?, situation?, writtenAt? }` → `{ ok: true, document, already? }` or `{ ok: false, reason }`. `name` with its extension; it may be left out with `path`, which is absolute |
| `analysis.setDocument` | `{ name, for?, situation? }` → the document; `null` takes an answer away, an absent one stays |
| `settings.language` · `settings.setLanguage` | → `{ off, switchedOff }` · `{ project, on }` → the same; `project`: one id or a list, of which all are changed or none. `switchedOff`: the project ids it is off for, `__workspace__` for sessions without a project; `off`: why it cannot be changed now |

- **Of a source read more than once** ([once more](../modules/analysis/runs.md#once-more)) `analysis.language` has the finds and words of the last reading, unless `reading` names another.
- **A find:** `{ id, reading, type, language, quote, context, line, saidAt, finding, situation, habit, times, draft, mark, source, title, project }`. `type`: `mistake`, `not-natural`, `not-accurate`, `could-be-richer`,
  `structure`, `style`. `finding`: the better wording, or the pattern for a style. `times`: how often it was there. `draft`: `{ text, change }`, the agent's words that stood there, and whether the user made them
  `better`, `worse` or `neither`. `analysis.results` has the same of one source.
- **Which finds:** newest first, 200 or `limit` (at most 5000); `total`, `byType` and `habits` count all that fit, as `{ finds, times }`. `from` and `to` are days in UTC, both counted in, of what was said, not of the
  analysis. `situation`: each of its words stands in the find's situation or in what is said beside the document. A project is the session's now; a document belongs to none, so to `__workspace__`.
  A find marked as wrong comes only with `wrong: true`.
- **A rate:** `words` (`{ all, latin, cyrillic, other }`, by script) counts the user's own words that were read in the same sources and days. It is not narrowed by `types`, `language`, `habit` or `situation`: `times` per 1000 words of
  `latin` is the rate of an English habit.
- **`already`:** the folder has the same words under that name; its answers were written, and no file was added.
- **Errors:** those of the runs; `not-found` for a document that is not there. A `settings` call answers `not-ready` with `off`'s words.
- `analysis.changed` also says that a document was added, its answers changed, or a project was switched. A file put into the folder by hand is seen at the next read.

## Suggestions

What the stream `work` suggests for how the user and the agents work, and what the user makes of it (`src/shared/suggestions.ts`; when it runs, what is checked, the names of the numbers:
[how we work](../modules/analysis/how-we-work.md)). A run of it is `analysis.start` `{ streams: ["work"], options: { optimiseFor: "speed" | "effort" | "tokens" }, sources? }`, `sources` being projects. Without
`optimiseFor` the one of `analysis.schedule` is taken; with another word, or another stream beside it: `invalid-params`. None of these methods puts a suggestion into effect.

| Method | Params → answer |
|---|---|
| `analysis.suggestions` | `{ states?, project?, session?, limit? }` → `{ suggestions, totals, waiting, unread, lastRun, running }`, the newest first. `project: null`: those for everywhere. `session`: those with a proof from it. `limit` 200, at most 5000. `totals`: per state, of that project and session. `waiting`: `{ project, sessions, failed? }[]`, what the next run would cover. `unread`: `{ sessions, failed, why }`, Done sessions the stream `knowledge` has to read before; `failed`: how many of them it gave up; `why`: it cannot run now, or `null`. `lastRun`, `running`: runs of this stream |
| `analysis.suggestion` | `{ id }` → `Suggestion`: `why`, `proof`, `unlike`, `steps`, `run` and `skill` beside what the list has |
| `analysis.accept` | `{ id, text? }` → `Suggestion`. `text`: the user's own wording, kept as `ownText` beside `text` |
| `analysis.refuse` | `{ id, reason?, inDocs? }` → `Suggestion`; with neither, the user gave no reason. The command asks for one |
| `analysis.apply` · `analysis.takeBack` | `{ id }` → `Suggestion`: it is in effect now, in whatever form · the last step undone |
| `analysis.forAgent` | `{ project }`, `null` for everywhere → `{ project, ids, text }`: the accepted ones not applied yet, as Markdown for an agent that helps to put them into effect, each with the projects it was found in; none: `text` is empty |
| `analysis.notes` | `{ states?, project?, limit? }` → `{ notes }`, those seen in the most sessions first; `project` and `limit` as in `analysis.suggestions` |

- **A suggestion in a list:** `{ id, title, text, ownText, project, strength, optimisedFor, state, madeAt, since, refused, sessions }`. `strength`: `strong`, `fair` or `weak`. `state`: `new` → `accepted` → `applied`,
  or `new` → `refused`; `since`: when it came into it. `refused`: `{ reason, inDocs }` or `null`. `analysis.results` of a session has those with a proof from it under `suggestions`.
- **`proof`:** `{ kind: "quote", session, quote, line, saidAt, by }` or `{ kind: "number", session, number, value, line, subAgent? }`, each checked when it was handed in; `line`, `subAgent`: of what in the session the number is. What later runs added comes last.
- **A note:** `{ id, text, project, state, about, suggestion, madeAt, seenAt, times, sessions, proof }`, a weak sign that was not worth a suggestion. `state`: `open` (the next runs get it), `stale` (not seen for 90 days) or `suggested` (`suggestion` was made of it).
  `about`: a suggestion that should hold already, applied or refused as `inDocs`, and was not followed.
- **Errors:** `not-found`: no such suggestion; `not-ready`: not from this state, and the message says from which. The same step once more changes nothing.
