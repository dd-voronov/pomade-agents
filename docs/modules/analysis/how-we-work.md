---
doc: docs/modules/analysis/how-we-work.md
audience: engineers, product, and whoever starts or tunes this part of the analysis
holds: the stream `work` — when it runs and over which sessions, what its agent gets, the numbers by name and what stands out, what the app checks of a result, the three strengths, notes and more proof, the states of a suggestion, the text for an agent
kind: reference
---

# How we work

The stream `work` looks at how the user and the agents worked, and makes **suggestions**: rules, or changes of a skill, tool or setting, each with its proof. The user accepts or
refuses them. The app puts none into effect: the accepted ones go to an agent as one text. Weak signs stay as **notes** for the next runs. Shapes and methods: [CONTRACTS "Suggestions"](../../contracts/analysis.md#suggestions). The frame of
the runs: [runs](runs.md). Its skill: `analysis-work` ([skills](skills.md)). Code: `src/backend/analysis/work/`, `src/shared/suggestions.ts`, `src/command/analysis-suggestions.ts`.

## A run

```
pomade-agents analysis start --stream work [--set optimiseFor=<aim>] [--project <id>]…
```

then `next`, `work`, `hand-in`, `end`, as in every run; `analysis-run` tells a leading agent how.

- **Only when it is named, and alone:** no usual run includes it, and it takes no other stream along.
- **`optimiseFor`** is what is asked for, else the setting `workAim`; the answer of `start` has it under `options`. `speed` (the time until the work is done), `effort` (what the user writes, reads and decides) or `tokens` (what the agents use up). The agent looks for all
  three; the choice decides where they conflict, and is kept with each suggestion.
- **What it covers:** the sessions that became Done since the project was last looked at, with the same rules of what is read as [the other streams](runs.md#what-is-due): after the app
  began to analyse, the user's own, none of the analysis. A session of no project counts for `__workspace__`, the Workspace.
- **The stream `knowledge` goes first:** a session waits until that stream has read it as it is now, or skipped it, for what the user said comes from there. `analysis.suggestions` counts those that wait for it in `unread`, with
  how many of them it gave up (`failed`) and why it cannot run now (`why`). Alone they are nothing to run for.
- **All projects or those named,** at most 100 in one run. One step, `suggest`, for up to 20 sessions of one project; more make a further piece.
- **Started** by an agent, by `analysis run --for work`, or by [Runner's schedule](runs.md#by-runners-schedule).
- **One agent at a time, over all projects,** so each sees what the one before suggested.

**Nothing twice, nothing lost.** The stream is one of the run engine's: its source is a project, and each session is a line of it, in the table `looked_sessions`. So "read up to line n" means "looked at up to that
session", and tries, late hand-ins, killed runs and the one transaction a result is kept in are [the frame's](runs.md#nothing-twice-nothing-lost).

- A session gets a line once, and another when it becomes Done again with something new in it, each time after `knowledge` read it.
- **A project where nothing stands out** and nothing was said about working is skipped without an agent. Its sessions keep waiting, and are looked at with the next ones. Named with `--project`, it is read all the same.
- What was said in a session whose knowledge was read only after it was looked at comes with the next look.
- **Once more** (`analysis again --project <id>`, or `run --for work --project <id> --again`): the next run looks at all sessions the project ever had here, each once, in pieces of 20. It is for another aim or a changed skill.
  The suggestions there are stay, and the agent gets them, so only what was not suggested before is added. Each session keeps its line.
- After three goes that failed a project is held back until `retry --project <id>`; `analysis.suggestions` says so in `waiting[].failed`.

## What the agent gets

`work.json`, small enough to read whole. No conversation is in it: the agent reads a stretch where something points to it, with `analysis text --stream work --lines <a>-<b>`.

| `material` | |
|---|---|
| `optimiseFor`, `project`, `atMost` | the aim, the project's id and name, how many `suggestions` and `notes` are taken |
| `sessions` | `id`, `name`, `agent`, `began`, `done`, `themes` (entities of the graph), `knowledgeRead`, and `numbers` with `standsOut` and `subAgents`, or `noNumbers`: why there are none |
| `sessions[].subAgents` | the 3 costliest from $1 on: `id`, `name`, the first 600 characters of its `task` with secrets hidden, `models`, `numbers`. Of Codex the app knows no task |
| `usual` | the middle of some numbers over the project's sessions, from five sessions on |
| `said` | signals of the graph from these sessions, of the types `remark`, `preference`, `correction`, `friction`, `pattern`: words, how often, `why`, `refused` (what was turned down) and `once` (`true`: said for one occasion only) where the graph has them, the quotes with their line, and `before`, the other sessions they were said in |
| `together` | sessions that share a theme few others have |
| `earlier` | up to 40 suggestions there are, the project's and those for everywhere first, by likeness to what was said now; with state, the user's wording and the reason of a refusal; of a `new` one also `strength` and the `sessions` that prove it |
| `notes` | up to 20 open notes of the project and for everywhere, those seen in the most sessions first: `id`, `text`, `project`, `about`, `times`, `last`, `sessions`, the last 5 of `proof` |
| `leftOut` | how many of `said`, `earlier` and `notes` are not shown |

**The numbers** (`numbers.ts`), which a proof may name. Minutes, and thousands of tokens: `newK` is input, output and what was written to the cache, `cachedK` what was read from it. Comparisons go by the new ones, for the
cached are most of every sum and cost a tenth. One that is not known is not there.

| Of a session | Of a line | Of a sub-agent |
|---|---|---|
| `costUsd`, `newK`, `cachedK`, `turns`, `messages`, `words`, `workedMin`, `longestTurnMin`, `waitedForEventsMin`, `testRuns`, `testsFailed`, `testMin` (runs in the background not counted), `subAgents`, `subAgentsUsd`, `subAgentsShare` (of the cost, 0 to 1), `compactions`, `mostLoadedK` (the file that took most of the context), `refusals`, `interruptions`, `failures` | a turn: `costUsd`, `newK`, `cachedK`, `workedMin`, `tools`; a test run: `minutes`; a compaction: `contextK` | `costUsd`, `newK`, `cachedK`, `workedMin`, `tools`, `toolsFailed`, `testRuns`, `testsFailed`, `testMin` |

**What stands out** (`standsOut` in the same file). A limit is fixed only where it holds for everybody:

| Fixed | |
|---|---|
| a costly turn, a costly sub-agent | at least $1, a quarter of the session and three times the middle of its kind, of which there are three or more |
| tests | one run of 3 minutes, or 5 minutes in all, that the agent waited for |
| compactions; a sub-agent that failed | each, the first 3 |
| refusals and interruptions; one file loaded | 3 together; 20 thousand tokens |

All else is measured by the project: **three times the middle of its sessions**, from five sessions on (of those that have any, when they are five: many have no tests or sub-agents), and never below a least amount (`COMPARED`): cost, new tokens, time, the longest turn, turns, messages, words, test runs, failures,
waits for something outside, the number of sub-agents and their share of the cost. While no usual is known, only turns, messages, words, test runs and failures are told, from a high number on. So a project where every session has sub-agents gets no sign for having them.

## What it hands in

```json
{"suggestions": [{"title": "Run the whole test suite once, at the end", "text": "While you work, run only the tests of what you changed. …", "why": "The whole suite ran after every small change. …",
  "for": "project", "strength": "strong",
  "proof": [{"session": "<id>", "quote": "only the tests you need, please", "line": 3}, {"session": "<id>", "number": "testMin", "value": 12}]}],
 "notes": [{"text": "The agent began before the user could answer.", "for": "everywhere", "proof": [{"session": "<id>", "number": "costUsd", "value": 2, "subAgent": "a1"}]}],
 "add": [{"note": 4, "proof": […]}, {"suggestion": 7, "strength": "strong", "proof": […]}]}
```

`suggestions: []` is a good result; `notes` and `add` may be left out. At most 5 suggestions, 5 notes and 10 times more proof at one go. `for` is `project` or `everywhere`; no document is named. The app takes a result whole, or tells every problem:

- **Quotes** stand word for word in the session, `…` where something is left out. Who said it, when, and on which line is the app's to find.
- **Numbers** are those the app counted; rounding is fine. With `line` it is one of a turn, test run or compaction, with `subAgent` one of a sub-agent, else one of the session.
- **Sessions** of the proof became Done since the app analyses; they may be others than those of the piece.
- **Not again:** the text of an earlier one, whatever its state, is refused where that one holds. One that is much like an earlier one (`likeness.ts`: words in common) must say in `unlike` what makes it another.
  The same meaning in quite other words is for the agent to see, in `earlier`.

| Strength | When | What the app holds it to |
|---|---|---|
| `strong` | the user said themselves that they want it so, or two sessions or more show the same cause | a quote of the user's, or proof from two sessions |
| `fair` | one session shows the cause and what it cost | – |
| `weak` | the signs fit, and something else could explain them too | – |

### Notes and more proof

A **note** (`notes.ts`) is a weak sign an agent saw and did not suggest: a text of at most 300 characters, for the project or for everywhere, with up to 5 proofs, checked like those of a suggestion. Each time one is seen is a
row of its own in `sightings`, so what one run took for chance another can see come back.

- **The next runs get the open ones.** One nobody saw again for 90 days is `stale` and no longer given. It stays in the database, and comes back when it is added to.
- **`add`** gives more proof to an open note, or to a suggestion that is `new`; only what is not there yet. It may raise the suggestion's `strength`, by the same rules over all its proof. The card shows added proof after the first.
- **A suggestion made of a note** names it in `note`, and takes its proof over. The note is `suggested` then, and points to it.
- **What the user decided on is not added to.** One that should hold already, `applied` or refused as `inDocs`, and was not followed, is a note that names it in `about`.
- **Not twice:** a note much like an open one, or like a suggestion, is refused with the way it should go.
- **To see them:** `pomade-agents analysis notes`. They have no page. A run that only noted something says so in the news line of Suggestions, in Runs at each session, and in what `end` answers (`notes`, `added`).

## What the user makes of it

```
new ──accept──▶ accepted ──apply──▶ applied
 └───refuse──▶ refused          take-back: one step back, from each
```

- **Accepting** may carry the user's own wording. It stands beside the agent's, and is what is applied and compared later. Accepting once more changes the wording.
- **Refusing** takes a reason: free words, `inDocs` ("the documents say it already"), or both. The next agents get it. The user may leave it out on the page; the command needs one.
- **Applying** says that it is in effect now, in whatever form: a document, a skill, a hook, a setting. The app does not look.
- **Each step stays** in `suggestion_steps` with its time, also one taken back, so what was accepted when can be counted later.

**The text for an agent** (`analysis.forAgent`, `to-apply`): the accepted ones of a project, or those for everywhere, that are not applied yet, in the user's wording where there is one, with why and proof. **Found in** names
the projects the proof's sessions belong to, and is no limit to where it applies. The text asks the agent to help the user decide how each takes effect, by a new rule, a better one, a guardrail, or a change of a skill, tool or setting, and to mark it with `analysis apply`.

## Limits

- `knowledgeRead: false` tells the agent that nobody has read what was said in a session, as when it was skipped for too few words.
- A session belongs to the project it is in when it gets its line; moved later, it stays there for this stream.
- `strong` by two sessions is held to two sessions, not to their cause being the same.
