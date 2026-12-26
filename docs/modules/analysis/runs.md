---
doc: docs/modules/analysis/runs.md
audience: engineers
holds: how the analysis gives its work to agents and takes in what they hand in — streams, steps, runs, batches, models, tries; the JSON of each step; what is due; marks, contradictions; how a run is started: now, by Runner's schedule, once more; how to add a step
kind: reference
---

# The runs of the analysis

Agents read sessions, and the app keeps what they find. The app says what is to be read, gives each step of it to an agent, checks what comes back and
writes it down. The agents reach it only through `pomade-agents analysis …`. Shapes, methods and exit statuses: [CONTRACTS "Analysis runs"](../../contracts/analysis.md#analysis-runs).
What the agents go by: [the skills](skills.md). Code: `src/backend/analysis/runs/`, `src/backend/analysis/starting/`, `src/shared/analysis-runs.ts`, `src/command/analysis-runs.ts`.

## Words

| | |
|---|---|
| **Stream** | what is looked for: `facts` (counted by the app, no agent), `knowledge`, `language`, `work`. The app has steps for `knowledge`, for `language`, and for `work`, which runs apart ([how we work](how-we-work.md)) |
| **Source** | what is read: a session, a document, a project over all its sessions |
| **Piece** | what one agent reads at one go of a source ([pieces](index.md#pieces)) |
| **Step** | what is done with a piece, one after another: `extract`, `review`, `merge`; `language`; `suggest` |
| **Work** | a step of a piece given to an agent: it has a number, its own result, its own checks and its own failure |
| **Batch** | the works of one step that one agent gets together, an assignment in the answers |
| **Run** | one go of an agent at the sources that wait: at most as many as the settings say (10 at first), or as it says itself: a number up to 100, or `all`. A stream that runs apart takes 100, whatever the settings say |
| **Reading** | one go through a source from its beginning, and on as it grows. The user asks for another with `again` |

## How a run goes

```
pomade-agents analysis start                     → {"run": 4, "streams": ["knowledge", "language"], "limit": 10, "waiting": 3, "left": [], "skillNotes": []}
pomade-agents analysis next --run 4              → {"then": "do", "assignments": [{"works": [17, 18], "step": "extract", "model": "sonnet", "task": "Do the works 17 and 18 of …"}, …]}
   a fresh sub-agent for each assignment, on its model, with the task as it stands; for each of its works:
   pomade-agents analysis work --id 17 --out /tmp/pomade-analysis/17
   pomade-agents analysis hand-in --work 17 --file /tmp/pomade-analysis/17/result.json --skill <version>
pomade-agents analysis next --run 4              … until "then" is "end"
pomade-agents analysis end --run 4
```

- **The leading agent** starts an agent for each assignment and asks again. An answer has all that can be given now, up to the number of agents at a time. With nothing to give, `next`
  waits until a work comes to its end, then answers; `then: "wait"` is said when nothing came in all that time, with the works that are `out`, so that the leader looks for a sub-agent that broke off.
- **Waiting** is done in calls of at most 20 seconds, which the backend answers as soon as something changed. A call that waited gives nothing out: it says `again`, and the command asks anew. So a
  command that was stopped in the middle takes no work along. The command waits 100 seconds unless told otherwise: Claude Code stops one after two minutes.
- **The app knows the leader** by `CLAUDE_CODE_SESSION_ID` or `CODEX_THREAD_ID`, else by its Pomade tab. When that session ends, so does its run.
- **What one agent spent** is read from the sub-agent's transcript, by the numbers in its command lines, and so is its model. What an agent with several works spent, and its time, is shared among
  them by their sizes (`runs/shares.ts`): the shares add up to the whole, but one work's share is an estimate.

## Batches

An agent that starts anew reads some 35,000 tokens before it begins, so small works go together (`runs/packing.ts`). Sizes are the app's estimate, and the limits are soft: a work over its limit goes alone.

| Step | Up to about | Counted |
|---|---|---|
| `extract`, `language` | 90,000 tokens | the text |
| `review` | 100,000 tokens | the text, the finds and what is known like them |
| `merge` | 70,000 tokens | the finds and what is known like them |
| `suggest` | one work | |

- **What goes together:** works in their order, those of the same session before others, then those of the same project; 8 at most. No better packing is looked for.
- **A review waits** until all that its finder got is handed in, given up or stopped, so what was read together is reviewed together.
- **A merge waits** until its batch is full, or nothing more can come to it in this run: no piece at a step before, and no source left to take. A piece that failed is not waited for. The agent gets, judges
  and hands in one work before it gets the next: the app refuses the next one's material until then, for the similar pieces have to hold what the one before wrote.
- **Each work stands alone.** One that failed, was refused or was left takes nothing from the others of its batch.
- **An agent that broke off:** the leader gives up its works, `fail --work 17 --work 18`; those handed in before stay. One of which nothing came for two hours, counted from its last hand-in, is taken for gone, and its works are for a later run.

## Models

Each step (`src/shared/analysis-models.ts`) has a model, `sonnet`, `opus` or `haiku`, and so has the leader. The assignment names it, and the leader starts the sub-agent on it.

- **Where it comes from:** `start --model`, for that run; else the setting `analysisModels`; else Sonnet for the leader and `extract`, Opus for the others. `agents` goes the same way: `start --agents`, `analysisAgents`, 4.
- **The leader's own** holds when the app starts it. Runner starts its agent as its job says.
- **An agent that cannot choose** a model for a sub-agent, or is no Claude, uses its own. Which one did a work is read from its transcript, and kept with the work.

## What is due

A session is read by itself when it is **Done**, watched, of a kind the stream takes, became Done after the app began to analyse (`since` in the database), and has something
new since the last line read.

| Kind | Streams |
|---|---|
| the user's own | `knowledge`, `work`, `language` |
| an agent provider's first mate | `knowledge`, `language` |
| another agent of a provider | `knowledge`, only findings (`look: "findings"`) |
| Runner jobs, scripts, tests | none |

- **Skipped by words:** fewer than 20 of the user's own words are not worth an agent. Not asked of sessions the user does not speak in, nor of documents.
- **Switched off:** the language stream leaves out the sessions of a project that is switched off for it (`languageOff` in `settings.yaml`); a session without a project counts as the Workspace's.
  While the file cannot be used, it reads no session.
- **By hand:** `ask --session <id>` puts one first in the next run, `start --session <id>` begins a run with only that. It need not be Done, nor new, nor have many words.
  Of one that still runs, what is there when its piece is made is read, up to its last whole line. What comes later is read when it is asked for again, or by itself once it is Done.
  One read to its end is not read again until it grows, or until the user asks for it [once more](#once-more).
- **A session of the analysis itself** (its first message is the app's own, or it led a run and Runner or a script started it) is never read, whatever kind the user gives it. Its facts are counted, and tell what the analysis costs.
- **Facts** are counted by the app of every session it has a copy of, Done or not, a job's too, and first of one that became Done ([counting](numbers.md#counting-in-the-background)).
  Only a failure shows in the list: after three starts of the app without success. `retry` puts it first in the line and does not wait for it.

## Nothing twice, nothing lost

The database decides, by rows that can be there once only: one agent per piece, one result per step.

- **A step stopped in the middle** is given out again by the next run. A run stops when its agent ends it, when that agent's session ends, or after two hours without a sign of it.
  A result handed in late still counts while nobody else has begun.
- **A failure** (`fail`, or a source that cannot be read) is not tried again in the same run, but in the next two. After three goes without success, stopped ones counted, it is `failed`
  until the user tries again (`retry`).
- **A result that must be written elsewhere** (the graph) is first kept in the work's row, `writing`; then written; then its rows. A kill in between is gone on with at the
  next start: the graph takes the same hand-in twice without a change.
- **Merging is one batch at a time**, over all runs, and piece after piece in a session: each compares with what the one before wrote.
- **Read is what is done.** The last line read moves when all pieces of a source are done. A session that leaves Done keeps what was read; its other pieces wait until it is Done again.

## The knowledge steps

`work --out` and `hand-in --file` take only paths inside `/tmp/pomade-analysis/`, with no link that leads out of it (`src/command/steps-folder.ts`): a user who allows the two commands
allows no writing or reading elsewhere. Without `--out` all is printed; without `--file` the result comes from standard input.

What `work --id <n> --out <folder>` writes: `work.json` with `assignment`, `options` and `material`, and the texts beside it.

**extract** — `material`: `session`, `look`, `entities` (how many the graph has), `readAllEntities` (few enough to read). Files: `text.txt`, `entities.tsv` (id, type, names; to search in).

```json
{"finds": [{"id": "s1", "type": "preference", "text": "The questions of a quiz are read aloud.", "confidence": "high", "about": ["quizlab"],
            "why": "Nora learns by ear.", "refused": ["a silent quiz"], "quote": "Every question should be read aloud", "line": 12}],
 "entities": [{"id": "quizlab", "name": "QuizLab", "type": "app"}]}
```

- A find has the keys of the graph's [hand-in](../../KNOWLEDGE-GRAPH.md#what-is-handed-in) but `said`, which the app finds by the quote. The quote is required, word for word from one entry, with
  `…` where something is left out. `line` helps when the same words stand twice. `finds: []` ends the piece.

**review** — `material`: `session`, `look`, `finds` (with their `line`, and `similar`: the 5 known pieces most like each), `signals` (what those say), `entities`, `unknownEntities` (with the nearest there are). File: `text.txt`.

```json
{"decisions": [{"find": "s1", "decision": "keep", "changed": {"text": "Quiz questions are read aloud before the answers."}},
               {"find": "s2", "decision": "drop", "reason": "The agent proposed it, and nobody answered"},
               {"find": "s3", "decision": "same", "into": "s1"}],
 "entities": []}
```

- One decision for each find. `drop` needs a `reason`; `same` needs `into`, a find that is kept. `changed` takes any key of the find but its quote, and `null` takes away a `why`, `refused` or `once`; `resembles` names a known piece the find reminds of, and the merge must answer it. With nothing kept the piece ends.

**merge** — `material`: `session`, `finds` (each with `similar`, `exact`, `disputed`, `among`, `mustAnswer`), `signals` (those named there, whole, with `why`, `refused` and `once` where they have them), `entities`, `unknownEntities`.

```json
{"verdicts": [{"find": "s1", "verdict": "repeat", "target": "sig-000123"}], "entities": [], "links": [{"from": "nora", "to": "quizlab", "rel": "uses", "evidence": "s1"}]}
```

- Verdicts are [the graph's](../../KNOWLEDGE-GRAPH.md#what-is-handed-in); none means new, except where `mustAnswer` says why one is needed. The app writes the graph; the agent never does.

**Every find stays** in the table `finds`: words, reason, what was refused, quote, line, time, type, the reviewer's decision and reason, the words before the review, the verdict, the signal.

## The language step

One step, `language`: an agent reads both sides of a conversation, or a document, and hands in what a native speaker would have written another way, and the user's own style with its situation.
The app judges no progress: it keeps the finds, and others read them with [`analysis.language`](../../contracts/analysis.md#language).

`material`: `session` (`id`, `name`, `project`) or `document`, `for`, `situation`; `habits` named before, with their counts, so that one habit keeps one name; `atMost`, 40 finds. Files: `text.txt`;
`drafts.txt`, with the agents' drafts from before the piece that the user changed in it.

```json
{"finds": [{"type": "mistake", "language": "en", "quote": "it depends from the size", "line": 14, "finding": "it depends on the size", "habit": "preposition after a verb",
            "also": ["depends from the day"]},
           {"type": "style", "language": "en", "quote": "Hi Sam, short one:", "finding": "Says at once how long it will be", "situation": "to a colleague, asking for something small",
            "draft": "I hope this message finds you well", "change": "better"}],
 "own": [{"line": 52, "why": "They say that it is their letter"}]}
```

**Whose words** (`own-words.ts`). A quote must stand in one part of a message, or one paragraph, of the user's in this piece. It is refused, with the reason, when it is

- an agent's or an app's text, or what the user picked from what was offered;
- in a text the user repeats as an agent said it;
- what an agent said before, word for word: in a changed draft always, elsewhere from five words on. A cut or a change is shown by `draft`, the agent's words that stood there, which the user's text must no longer have;
- in a paste that no agent said, unless `own` names its line and says why it is the user's;
- in what was read before.

**What else is checked:** a known type, a language code, a `finding` that differs from the quote by more than capitals and spaces, a `situation` for `style`, `change` with `draft`, nothing twice. All problems are told at once.

**Words for a rate.** With the finds the app counts the user's own words of the piece, by day and script: typed ones, changed drafts without the sentences that are the agent's, and pastes named in `own`.

### Documents

`<workspace>/Apps/pomade-agents/documents/` (`documents/`), made by the app and not in git. The user puts texts of their own there, by hand or with `analysis.addDocument`. That they are there is the wish to have them read.

| | |
|---|---|
| **Read** | `.md`, `.markdown`, `.txt` in UTF-8, whole. `.docx`, `.doc`, `.odt`, `.rtf` through `textutil` and `.pdf` through PDFKit, both of macOS |
| **Not read, and told why** | another kind; a hidden file; a folder; a link; over 10 MB, or a million characters; empty, damaged or not in UTF-8; a PDF without text (a scan); changed less than 3 seconds ago, as it may still be written |
| **Beside it** | `<file>.about.yaml` with `for` and `situation`, both optional, by hand or by the app. Other keys and comments stay |

- **A version is its words**, not its bytes: the same text in another format, or with other line breaks, is the same version, and is read once. The database keeps its text, with secrets hidden, so a file that changes while an agent has it does no harm.
- **A changed file** is read again from its beginning. Paragraphs an earlier version had are marked `[read before]`; a quote from them is refused, and their words are not counted again.
- **A renamed file** is the same document: what came of it goes over to the new name. A copy beside it is not read.
- **What was said when:** a document's day is the file's time of change.
- The switch per project is for sessions; documents are always read.

## What the user says

- **A mark** (`mark`) says a find is wrong, with a note. A find in the graph becomes `disputed` there, and the mark is the signal's, so it holds for every find that says the same.
  A find not merged yet is disputed once it is. A signal without a find here is marked by its id. `--undo` puts all back.
- **Contradictions** are pairs of signals linked by `contradicts` of which both are `active` and which the user did not say both to hold. `settle` adds a `supersedes`, and the other becomes `superseded`.

## Starting a run

`STARTS` (`starting/starts.ts`) has what can be started: `sessions`, all that waits, and `work`, how we work. Each has its leading skill, its streams, its job file and its first time; one more is one more entry.
Shapes: [CONTRACTS "Starting an analysis"](../../contracts/analysis.md#starting-an-analysis).

**The first message** is the same from the app and from Runner: a fixed line, `[pomade-agents] context (not the user): an analysis of sessions`, then the skill by its path and the command to begin with.
The agent has it as it is. Handed over in a Pomade tab it is one paste, which Claude Code records in `<pasted_content>` tags.
By that line, in tags or not, the session is known (`startsAnalysis`): its kind is Job as soon as the transcript has its first message, before the run began, after a restart and without the database, and also when the user writes in
it. A user who takes the line out of the job's text gets a session known only by Runner's word and by the run it led.

### Now

`analysis.run` starts an agent with no tab, in the workspace's root (`starting/run-now.ts`): [a lead](leads.md), which the app follows to its end.

- **Who leads:** the agent named, else the one of the Runner job with its mode, else `claude`, else the first other Claude agent of the roster; mode `normal`. The account is the one that agent is signed in to.
- **Refused** while a run over one of the same streams is on, while Runner runs that job, while an agent started for it has not begun its run, when nothing waits, and for
  sources of which none can be read.
- **A stream that cannot run now** (the graph is refused) is left out and told in `left`, as by `start`: the others run. Only when none can, or `work` cannot, is no agent started.
- **Named sources** are asked for first, for the streams that can run, and the command in the message names them.

### By Runner's schedule

| | File in `Apps/pomade-runner/jobs/` | At first |
|---|---|---|
| `sessions` | `session-analysis.md` | off, daily at 3:00 |
| `work` | `how-we-work.md` | off, Sundays at 4:00 |

- **The file is the truth** (`starting/schedules.ts`): it is read at each question, and nothing of it is kept elsewhere. A change of it is told by `analysis.changed`.
- **A change** touches `enabled` and the trigger only (`starting/job-file.ts`). It takes [every schedule Runner's form can make](../../contracts/analysis.md#starting-an-analysis), read and written with `pomade-kit/schedule`. Any other one is told in words with `schedule: null`, and stays until one is set; the switch leaves it.
- **Written** through a file beside it that takes its place, only while it still says what was read. Runner has no lock to share, so it is looked at again 200 ms later and the change made once more if Runner's write took it back.
- **The file is made** by the first switch or schedule set, or by `analysis job --write`. Without `Apps/pomade-runner` nothing is made. One that cannot be understood is told of and stays.
- **How many sources a run takes** (`analysisSessions`; `sessionsPerRun` in the answers) counts every session and every document as one, however many streams read it and however long it is. A run of `work` does not go by it: it takes up to 100 projects.
  Sessions and documents share the number: with 10, two documents that wait leave room for 8 sessions. What was asked for by hand comes first, then what was begun, then what waits longest.
- **`all`** is all that wait when the run begins: `start` writes them down as the run's sources. What becomes due while it goes on is for the next run, so a run surely ends. A run with a number does take what becomes due
  meanwhile, up to its number. The greatest number, 100, only guards against a slip of the hand; nothing in a run depends on it. `analysis.run` takes at most 100 named sources, for the first message names each.
- **That number, and what "how we work" optimises for,** are in the app's `settings.yaml` (`analysisSessions`, `workAim`, as are the models and the agents at a time), not in the job: Runner refuses fields it does not know, and the text is the
  user's to edit. The app adds them when a run begins without `--limit` or `--set optimiseFor=…`, so they hold for every run; one that gives them in the job's text goes by that text.

### Once more

`analysis again --session <id>`, `--document <name>` or `--project <id>`, has the next run read it from its beginning (`runs/again.ts`). It is for what was read; what failed is for `retry`. No run does it by itself.

- **What came before stays.** Pieces are numbered on, and the table `rereads` says after which number a reading begins. `results` tells the `readings` with their times, skill versions and graphs, and each find its `reading`.
- **In the graph** the finds of a reading are new sources: what the graph has already is a `repeat`, which raises its recurrence; in another graph they are new.
- **A document** is read as it is now and whole: no paragraph is marked as read before. What an older version gave stays with the readings before. A renamed one takes its readings along.
- **A project** is looked at anew with all its sessions, for another aim or a changed skill ([how we work](how-we-work.md#a-run)).
- **Of a session** each stream that read it to its end reads it again; one that did not is named in `left`. `--stream` takes one only.
- **The counts in the list**, and the finds, habits and words of `analysis.language`, are those of the last reading that has a piece: a rate would else count the same words twice. `results` has all.
- **Two readings side by side:** `analysis language --session <id> --reading 1`, then `--reading 2`. The answer also has the `readings`, each with its times, skill versions and models. To compare two models:
  `again --session <id> --stream language`, then `start --stream language --session <id> --model language=sonnet`.
- **A mark** on a language find is of that find. A new reading that finds the same has it unmarked; a mark on knowledge is the signal's, and holds.

## Adding a step or a stream

`service.ts` has the list of streams. A stream is a `StreamDef` (`streams.ts`), and `runs.ts`, which gives the work out, knows no stream by name.

| Part | Says |
|---|---|
| `sources` | where its sources come from: `candidates`, `ask`, `text` in pieces. `sessionsSource` is there for sessions, `projectsSource` for a project with its sessions as lines |
| `steps` | in order. `most` is what one agent gets together, in tokens (absent: one work), and `size` what a work counts (absent: its text); `material` is what the agent gets; `accept` checks the result, tells every problem and gives `keep`, the rows to write; `write`, when it goes somewhere outside the database |
| `alone` | only in a run that names this stream and no other. `--set key=value` is for its steps, and `wrongOptions` says what is missing there |
| `blocked` | why it cannot run now. A `start` that names no stream goes on with the others, and tells it in `left` |
| `counts` | what came of each source, for the list |

`streams.test.ts` adds a stream over documents and one over a project this way.

## Limits

- An agent is not told that its work was given to another; it hears so when it hands in (exit 9).
- A merge of a batch is not held back by an earlier piece of the same session that failed in that batch: it compares with what is written.
- A session that was read counts as read, whichever folder the graph was in then.
- Without the database file, what was read is forgotten, and `since` begins anew: nothing is read twice by itself, and the graph adds nothing twice.
