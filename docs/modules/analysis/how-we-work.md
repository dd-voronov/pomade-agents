---
doc: docs/modules/analysis/how-we-work.md
audience: engineers, product, and whoever starts or tunes this part of the analysis
holds: the stream `work` — when it runs and over which sessions, what its agent gets, what the app checks of a suggestion, the numbers by name, the three strengths, the states of a suggestion, the text for an agent
kind: reference
---

# How we work

The stream `work` looks at how the user and the agents worked, and makes **suggestions**: rules worth a place in the user's agreement docs, each with its proof. The user accepts or
refuses them. The app changes no document: the accepted ones go to an agent as one text. Shapes and methods: [CONTRACTS "Suggestions"](../../CONTRACTS.md#suggestions). The frame of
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
- **All projects or those named,** at most 100 in one run. One step, `suggest`, for up to 20 sessions of one project; more make a further piece.
- **Started** by an agent, by `analysis run --for work`, or by [Runner's schedule](runs.md#by-runners-schedule).
- **One agent at a time, over all projects,** so each sees what the one before suggested.

**Nothing twice, nothing lost.** The stream is one of the run engine's: its source is a project, and each session is a line of it, in the table `looked_sessions`. So "read up to line n" means "looked at up to that
session", and tries, late hand-ins, killed runs and the one transaction a result is kept in are [the frame's](runs.md#nothing-twice-nothing-lost).

- A session gets a line once, and another when it becomes Done again with something new in it.
- **A project where nothing stands out** and nothing was said about working is skipped without an agent. Its sessions keep waiting, and are looked at with the next ones. Named with `--project`, it is read all the same.
- What was said in a session whose knowledge was read only after it was looked at comes with the next look.
- **Once more** (`analysis again --project <id>`, or `run --for work --project <id> --again`): the next run looks at all sessions the project ever had here, each once, in pieces of 20. It is for another aim or a changed skill.
  The suggestions there are stay, and the agent gets them, so only what was not suggested before is added. Each session keeps its line.
- After three goes that failed a project is held back until `retry --project <id>`; `analysis.suggestions` says so in `waiting[].failed`.

## What the agent gets

`work.json`, small enough to read whole. No conversation is in it: the agent reads a stretch where something points to it, with `analysis text --stream work --lines <a>-<b>`.

| `material` | |
|---|---|
| `optimiseFor`, `project`, `atMost` | the aim, the project's id and name, how many suggestions are taken |
| `sessions` | `id`, `name`, `agent`, `began`, `done`, `themes` (entities of the graph), `knowledgeRead`, and `numbers` with `standsOut`, or `noNumbers`: why there are none |
| `usual` | the middle of some numbers over the project's sessions, from five sessions on |
| `said` | signals of the graph from these sessions, of the types `remark`, `preference`, `correction`, `friction`, `pattern`: words, how often, the quotes with their line, and `before`, the other sessions they were said in |
| `together` | sessions that share a theme few others have |
| `earlier` | up to 40 suggestions there are, the project's and those for everywhere first, by likeness to what was said now; with state, and the reason of a refusal |
| `leftOut` | how many of `said` and `earlier` are not shown |

**The numbers** (`numbers.ts`), which a proof may name. Minutes, and thousands of tokens. One that is not known is not there.

| Of a session | Of a line |
|---|---|
| `costUsd`, `tokensK`, `turns`, `messages`, `words`, `workedMin`, `waitedForEventsMin`, `testRuns`, `testsFailed`, `testMin` (runs in the background not counted), `subAgents`, `subAgentsUsd`, `compactions`, `mostLoadedK` (the file that took most of the context), `refusals`, `interruptions`, `failures` | a turn: `costUsd`, `tokensK`, `workedMin`, `tools`; a test run: `minutes`; a compaction: `tokensK` |

**What stands out** is a rule on them (`LEAST` in the same file): costly or long turns, waits for tests, many test runs, turns, messages, sub-agents, failures or stops, compactions, large files loaded, and what is three times the usual.

## A suggestion

```json
{"suggestions": [{"title": "Run the whole test suite once, at the end", "text": "While you work, run only the tests of what you changed. …", "why": "The whole suite ran after every small change. …",
  "for": "project", "strength": "strong",
  "proof": [{"session": "<id>", "quote": "only the tests you need, please", "line": 3}, {"session": "<id>", "number": "testMin", "value": 12}]}]}
```

`suggestions: []` is a good result. At most 5 at one go. `for` is `project` or `everywhere`; no document is named. The app takes a result whole, or tells every problem:

- **Quotes** stand word for word in the session, `…` where something is left out. Who said it, when, and on which line is the app's to find.
- **Numbers** are those the app counted; rounding is fine.
- **Sessions** of the proof became Done since the app analyses; they may be others than those of the piece.
- **Not again:** the text of an earlier one, whatever its state, is refused where that one holds. One that is much like an earlier one (`likeness.ts`: words in common) must say in `unlike` what makes it another.
  The same meaning in quite other words is for the agent to see, in `earlier`.

| Strength | When | What the app holds it to |
|---|---|---|
| `strong` | the user said themselves that they want it so, or two sessions or more show the same cause | a quote of the user's, or proof from two sessions |
| `fair` | one session shows the cause and what it cost | – |
| `weak` | the signs fit, and something else could explain them too | – |

## What the user makes of it

```
new ──accept──▶ accepted ──apply──▶ applied
 └───refuse──▶ refused          take-back: one step back, from each
```

- **Accepting** may carry the user's own wording. It stands beside the agent's, and is what is applied and compared later. Accepting once more changes the wording.
- **Refusing** takes a reason: free words, `inDocs` ("the documents say it already"), or both. The next agents get it. The user may leave it out on the page; the command needs one.
- **Applying** says that a document has the rule now. The app does not look.
- **Each step stays** in `suggestion_steps` with its time, also one taken back, so what was accepted when can be counted later.

**The text for an agent** (`analysis.forAgent`, `to-apply`): the accepted ones of a project, or those for everywhere, that are not applied yet, in the user's wording where there is one, with why and proof. It asks the
agent to find the place in the documents and to tick each with `analysis apply`.

## Limits

- What was said is known only once the stream `knowledge` has read a session. Run that one first; `knowledgeRead: false` tells the agent what it cannot know.
- A session belongs to the project it is in when it gets its line; moved later, it stays there for this stream.
- `strong` by two sessions is held to two sessions, not to their cause being the same.
