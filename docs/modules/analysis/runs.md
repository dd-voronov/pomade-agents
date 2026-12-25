---
doc: docs/modules/analysis/runs.md
audience: engineers
holds: how the analysis gives its work to agents and takes in what they hand in — streams, steps, runs, tries; the JSON of each step; what is due; marks, contradictions; the Runner job; how to add a step
kind: reference
---

# The runs of the analysis

Agents read sessions, and the app keeps what they find. The app says what is to be read, gives each step of it to one agent, checks what comes back and
writes it down. The agents reach it only through `pomade-agents analysis …`. Shapes, methods and exit statuses: [CONTRACTS "Analysis runs"](../../CONTRACTS.md#analysis-runs).
What the agents go by: [the skills](skills.md). Code: `src/backend/analysis/runs/`, `src/shared/analysis-runs.ts`, `src/command/analysis-runs.ts`.

## Words

| | |
|---|---|
| **Stream** | what is looked for: `facts` (counted by the app, no agent), `knowledge`, `language`, `work`. The app has steps for `knowledge` |
| **Source** | what is read: a session, a document, a project over all its sessions |
| **Piece** | what one agent reads at one go of a source ([pieces](index.md#pieces)) |
| **Step** | what is done with a piece, one after another: `extract`, `review`, `merge` |
| **Work** | a step of a piece given to one agent: it has a number |
| **Run** | one go of an agent at the sources that wait: at most 10 of them, up to 100 when it says so |

## How a run goes

```
pomade-agents analysis start                     → {"run": 4, "streams": ["knowledge"], "limit": 10, "waiting": 3, "skillNotes": []}
pomade-agents analysis next --run 4              → {"assignment": {"work": 17, "step": "extract", "skill": "analysis-extract", "skillPath": "/…/analysis-extract/SKILL.md", …}, "running": 1, "then": "do"}
   a fresh sub-agent, with the path of the skill and the number:
   pomade-agents analysis work --id 17 --out <folder>
   pomade-agents analysis hand-in --work 17 --file <result.json> --skill <version>
pomade-agents analysis next --run 4              … until "then" is "end"
pomade-agents analysis end --run 4
```

- **The leading agent** asks for work and starts an agent for each. It may ask again before the first is done, so several work at a time. `then: "wait"` means:
  nothing can be given until something is handed in.
- **The app knows the leader** by `CLAUDE_CODE_SESSION_ID` or `CODEX_THREAD_ID`, else by its Pomade tab. When that session ends, so does its run.
- **What one agent spent** is read from the sub-agent's transcript, by the number in its command lines. It is known when a sub-agent did one work only.

## What is due

A session is read by itself when it is **Done**, watched, of a kind the stream takes, became Done after the app began to analyse (`since` in the database), and has something
new since the last line read.

| Kind | Streams |
|---|---|
| the user's own | `knowledge`, `work`, `language` |
| an agent provider's first mate | `knowledge`, `language` |
| another agent of a provider | `knowledge`, only findings (`look: "findings"`) |
| Runner jobs, scripts, tests | none |

- **Skipped by words:** fewer than 20 of the user's own words are not worth an agent. Not asked of sessions the user does not speak in.
- **By hand:** `ask --session <id>` puts one first in the next run, `start --session <id>` begins a run with only that. It need not be Done, nor new, nor have many words.
  One read to its end is not read again until it grows.
- **A session of the analysis itself** (it led a run, and Runner or a script started it) is never read. Its facts are counted, and tell what the analysis costs.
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
- **Merging is one at a time**, over all runs, and piece after piece in a session: each compares with what the one before wrote.
- **Read is what is done.** The last line read moves when all pieces of a source are done. A session that leaves Done keeps what was read; its other pieces wait until it is Done again.

## The knowledge steps

What `work --id <n> --out <folder>` writes: `work.json` with `assignment`, `options` and `material`, and the texts beside it.

**extract** — `material`: `session`, `look`, `entities` (how many the graph has), `readAllEntities` (few enough to read). Files: `text.txt`, `entities.tsv` (id, type, names; to search in).

```json
{"finds": [{"id": "s1", "type": "preference", "text": "The questions of a quiz are read aloud.", "confidence": "high", "about": ["quizlab"],
            "quote": "Every question should be read aloud", "line": 12}],
 "entities": [{"id": "quizlab", "name": "QuizLab", "type": "app"}]}
```

- A find has the keys of the graph's [hand-in](../../KNOWLEDGE-GRAPH.md#what-is-handed-in) but `said`, which the app finds by the quote. The quote is required, word for word from one entry, with
  `…` where something is left out. `line` helps when the same words stand twice. `finds: []` ends the piece.

**review** — `material`: `session`, `look`, `finds` (with their `line`, and `similar`: the 5 known pieces most like each), `signals` (what those say), `entities`, `unknownEntities` (with the nearest there are). File: `text.txt`.

```json
{"decisions": [{"find": "s1", "decision": "keep", "changed": {"text": "Quiz questions are read aloud before the answers."}},
               {"find": "s2", "decision": "drop", "reason": "It is known"},
               {"find": "s3", "decision": "same", "into": "s1"}],
 "entities": []}
```

- One decision for each find. `drop` needs a `reason`; `same` needs `into`, a find that is kept. `changed` takes any key of the find but its quote; `resembles` names a known piece the find reminds of, and the merge must answer it. With nothing kept the piece ends.

**merge** — `material`: `session`, `finds` (each with `similar`, `exact`, `disputed`, `among`, `mustAnswer`), `signals` (those named there, whole), `entities`, `unknownEntities`.

```json
{"verdicts": [{"find": "s1", "verdict": "repeat", "target": "sig-000123"}], "entities": [], "links": [{"from": "nora", "to": "quizlab", "rel": "uses", "evidence": "s1"}]}
```

- Verdicts are [the graph's](../../KNOWLEDGE-GRAPH.md#what-is-handed-in); none means new, except where `mustAnswer` says why one is needed. The app writes the graph; the agent never does.

**Every find stays** in the table `finds`: words, quote, line, time, type, the reviewer's decision and reason, the words before the review, the verdict, the signal.

## What the user says

- **A mark** (`mark`) says a find is wrong, with a note. A find in the graph becomes `disputed` there, and the mark is the signal's, so it holds for every find that says the same.
  A find not merged yet is disputed once it is. A signal without a find here is marked by its id. `--undo` puts all back.
- **Contradictions** are pairs of signals linked by `contradicts` of which both are `active` and which the user did not say both to hold. `settle` adds a `supersedes`, and the other becomes `superseded`.

## The Runner job

`pomade-agents analysis job` prints a job for Runner: daily at 13:00 and 20:00, agent `claude`, `enabled: false`; it names the leading skill by its path. `--write` puts it into
`<workspace>/Apps/pomade-runner/jobs/session-analysis.md`, where Runner reads it; never over a file that is there. The user switches it on in Runner.

## Adding a step or a stream

`service.ts` has the list of streams. A stream is a `StreamDef` (`streams.ts`), and `runs.ts`, which gives the work out, knows no stream by name.

| Part | Says |
|---|---|
| `sources` | where its sources come from: `candidates`, `ask`, `text` in pieces. `sessionsSource` is there for sessions |
| `steps` | in order. `material` is what the agent gets; `accept` checks the result, tells every problem and gives `keep`, the rows to write; `write`, when it goes somewhere outside the database |
| `alone` | only in a run that names the stream, with `--set key=value` for its steps |
| `blocked` | why it cannot run now |
| `counts` | what came of each source, for the list |

`streams.test.ts` adds a stream over documents and one over a project this way.

## Limits

- An agent is not told that its work was given to another; it hears so when it hands in (exit 9).
- A session that was read counts as read, whichever folder the graph was in then.
- Without the database file, what was read is forgotten, and `since` begins anew: nothing is read twice by itself, and the graph adds nothing twice.
