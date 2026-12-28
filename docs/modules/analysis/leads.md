---
doc: docs/modules/analysis/leads.md
audience: engineers, product
holds: the agents the app runs itself for the analysis, with no tab — the keeper, the record, the start, the end, the limits, waiting, Open and Stop, what a quit and an update do
kind: reference
---

# The agents that lead runs

A **lead** is the agent that leads a run of the analysis. Run now, Analyze, Run optimization and `pomade-agents analysis run` start it, and the app runs it itself: with no tab, in a session of the app's
**keeper**. A tab can be opened on that session and closed again; the lead goes on either way. A run that [Runner's schedule](runs.md#by-runners-schedule) starts is Runner's, in Runner's keeper.

Code: `src/backend/analysis/leads/`, `src/keeper/entry.ts`, `src/shared/analysis-leads.ts`. Shapes: [CONTRACTS "Starting an analysis"](../../contracts/analysis.md#starting-an-analysis).

| File | What |
|---|---|
| `keeper.ts` | the app's keeper: started, connected to, handed over, ended |
| `store.ts` | the leads on record |
| `leads.ts` | one lead from its start to its end |
| `read.ts` | what `analysis.leads` answers: the app's own, and the leads of Runner's jobs |

## The keeper

A process of its own that holds the terminals (`pomade-kit/keeper`), so a lead lives through a restart of the backend.

- **Started** when the first lead needs it, or when the record says that one goes on. Not with the backend.
- **Its socket** is the one Pomade names (`POMADE_KEEPER_SOCKET`), so Pomade's attached tabs find it. The app's key makes the backend its owner.
- **In the build** it is `backend/keeper.mjs`, with the packages it loads at run time in `backend/node_modules/` (`KEEPER_PACKAGES`, `scripts/keeper-build.ts`). `scripts/check-build.ts` runs a session in the built one.
- **Its version** is made from its code and those packages. A backend that finds another version has it hand over to its own (`upgrade`): the sessions live on. It asks a version once; one that refuses stays, and is used.
- **The theme.** Each connection to Pomade tells the keeper its theme, and every change of it (`followTerminalTheme`): an agent whose theme follows its terminal has Pomade's.
- **The keychain.** Before each start the keeper is asked whether it reaches the macOS keychain, for an agent's sign-in is there. One that does not is started afresh, unless a lead runs in it.
- **Ended** by the backend that stops, when no lead goes on.

## The record

`leads.json` in the app's state folder: the keeper's session, the agent and its exit command, the agent's own session, the run it leads, since when it works or waits, how it ended. What happened is saved before what follows from it is done.

It is a file of this Mac and not a table of the analysis database, which travels with the workspace: a process of one Mac is nothing to another. The last 20 that ended are kept.

A backend that starts goes on from it: one that still runs is followed, one that ended meanwhile is told of, one the keeper does not know has ended with no word. A session of the keeper that is on no record is stopped.

## The start

- **The command** is the agent's own [launch spec](../roster/index.md): the agent, its mode, the leader's model, the first message, and for a Claude agent the id its session gets. The session of an agent that takes no id is the next one that begins with that message.
- **Where:** in the workspace's root, in the user's login shell, as a Pomade tab does. The session belongs to the Workspace project.
- **What it has around it:** `POMADE_HOME`, `POMADE_SOCKET`, `POMADE_WORKSPACE`, `POMADE_PROJECT_ID`, and Pomade's commands first on the `PATH`. There is no `POMADE_TAB_ID`: `analysis start` names the session by its own id.
- **Shown** in Sessions as a Job, and in Live now as an unattended run.
- **An older Pomade** cannot attach a tab to it: below 0.6.0 (`LEAST_POMADE`) `analysis.run` refuses in words.

## The end

A lead that is done with its turn gets its exit command, and has 15 seconds to end. What it does in one command, however long it waits there, and sub-agents in the background are work, not the end of a turn.

| How it went | Told as |
|---|---|
| Its run was ended by it | done |
| The turn was over before the run, or before one began | failed: "the agent ended its turn before the run was over" |
| It crashed, was not found, had no answer | failed, with that reason |
| It reached a limit | failed, with the limit |
| **Stop** | stopped by you; no reason is shown |

A run whose lead ended is over. What was handed in stays, and the rest is for the next run. What a lead had given out when **the user**, a **quit** or an **unanswered question** ended it counts as no failed try; in every other case it does.
The session becomes Done, or Done–skip/Failed when it failed or was stopped.

## The limits

| | After | Why |
|---|---|---|
| In all | 12 hours | A run over all that waits takes some hours |
| Waiting for the user, in one go | 1 hour | A question nobody sees must not hold up the analysis |
| Working without a run | 10 minutes | The first command begins it |
| Going on after its run | 10 minutes | Nothing is left to do but to tell what came of it |

The waits and the time the Mac slept do not count in the first and the third.

## When it waits for the user

A permission question, a login or a prompt, and an agent that was not seen working 20 seconds after its start. Its rows and Live now say **Needs you**, with **Open** beside it. Answered, it goes on.

## Open and Stop

- **Open** (`tabs.openAttached`) shows the lead's session in a tab beside the Agents tab, in the project one is in. The same again brings that tab to the front. One can type in it. Closing it stops nothing.
- **Stop** ends the lead (`analysis.stop`). Only the app's own have it: a job of Runner's is stopped in Runner.

## When Pomade quits, updates or opens another workspace

- **It quits:** the leads are ended ("Pomade was quit"), then the keeper. Nobody would follow them, nor answer their commands. While one works the app tells Pomade so (`work.report`), and Pomade asks before it quits.
- **The app is updated or its backend starts again:** they go on, and the next backend takes them up. The backend knows a quit by what Pomade's windows answer; without a connection to Pomade it takes it for one.
- **Another workspace is opened:** they are ended. Their runs, which are in the database of the first one, are ended when it is open again.

`backend.stopGraceMs` in the manifest gives the backend 10 seconds for this.

## Tests

`leads.test.ts` has a stand-in keeper and the clock in hand; `leads.keeper.test.ts` the real keeper with the stand-in agent; `read.test.ts` whose run is whose. Over the built app: `e2e/analysis-starting.spec.ts`; in a real Pomade: `e2e/pomade/analysis.spec.ts`.
