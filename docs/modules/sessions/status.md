---
doc: docs/modules/sessions/status.md
audience: engineers, product
holds: the status model in code — the statuses, the moves the app makes and what triggers each, new turns, the once-only sorting into Finished, kinds, crashes, and what other apps hear of it
kind: reference
---

# Status, kinds and crashes

A session has a **status**, which is kept, and a **live state**, which is detected
([session-data](session-data.md#live-state-and-bound-tabs)). The user sets the status, and the app moves it by itself when a session ends, goes on or
has its task closed. The **kind** of the session decides what an end does to it. A **crash** changes no status: it waits for the
user. The design, with the tables of moves and kinds: [ARCHITECTURE](../../ARCHITECTURE.md) §2.4. Which event means what:
[CONTRACTS "Sessions"](../../contracts/sessions.md#sessions), "Moves".

| File (`src/backend/sessions/`) | Does |
|---|---|
| `status-rules.ts` | the one table: a cause, the status and the kind → the next status |
| `status-moves.ts` | which events of Pomade and Runner end a session, and which sessions ended in silence |
| `session-data.ts` | applies a move, sees a new turn, sorts once into Finished, tells `onDone` |
| `rules.ts` | the first status of a session, and the moves by a provider's task (`followTask`) |
| `kinds.ts` | the kind the app finds |
| `crashes.ts` | the sessions whose agent crashed |

## Statuses

Active · On hold · Finished · Done · Done–skip/Failed. **Finished** says that a session is over and nobody judged it. **Done** is the
user's word, or the result of a Job or of a provider's task.

The record's `moved` keeps the last change: the status it led to, when, and `why` when the app made it. Without `why` the user made it. A
`moved` that does not fit the status is void, as after a hand edit of the file.

## Moves

- **An end** makes an Active session Finished: its tab was closed, its agent quit, or `/clear` started another session in the tab.
  It is no end while another tab, a run or its provider still holds the session.
- **The end of a Runner run, and of [an agent the app runs itself](../analysis/leads.md),** makes a Job Done, or Done–skip/Failed when it failed or was stopped. A Job the app had already Finished moves
  too. A session of any other kind only becomes Finished.
- **Silence** ends what no event tells of. A sweep looks once a minute (`overBySilence`): a session outside Pomade is Finished after 3 quiet
  days, and one that only a script ran after 15 minutes. It runs only while every open tab is known.
- **A new turn** makes a Finished, On hold or Done session Active, but not one that its task's closing made Done.
- **A provider's task** that closes makes an Active, On hold or Finished session Done, unless the user set its kind to Yours. A task that opens
  again takes that back, if the status was not changed since. Each closing is followed once (`closedTask` in the record).

**What moves nothing:** a crash, Pomade quitting, and a resume. The turn after a resume does.

Rules easy to break:

- **The app never leads a session of kind Yours to Done or Done–skip/Failed.**
- **The transcript is read again before an end counts** (`reread`), so that the last turn and message are in.
- **A tab that leaves the list with an agent in it is no end yet.** A crash whose shell lives on looks the same. Pomade's
  `agentTab.exited` says which it was. When none comes within 5 s (`EXIT_WAIT_MS`), no agent had run in the tab yet, and it counts as closed.
- **An end can come before the record.** A session with no record yet is waited for, 5 s at most.
- **When the connection to Pomade ends, the moves let go of the tabs first** (`drop`). Those tabs were not closed by the user.

## A new turn

The transcript's latest turn (`summary.turnAt`) started after the last change of the status. A record that keeps no `moved` is compared with the
turn the backend first saw. So a turn that is only found again after a restart is no new one. A change of status made after a turn
is never dated before it (`changeTime`).

## First sight and the sorting

- **The first run**, and a session that started before it, give a Finished record. Any other session starts Active
  ([session-data](session-data.md#first-sight-and-the-first-run)).
- **The sorting** (`sortOnce`) runs once per data folder, after the first run and once every open tab is known. A session of the first run
  that is in an open tab becomes Active. An Active one that nothing holds, and whose record keeps no `moved`, becomes Finished. One that a tab
  with no session known may hold stays. Then `finishedSince` goes into `settings.yaml`, so a sorting cut short goes on.

## Kinds

Yours · Crew · Job · Background · Test. `findKind` takes the first that holds, in the order Test, Crew, Job, Background, Yours, each time the
session is built. The found kind is not stored.

- **Job** is a session whose first message is the app's own for an analysis ([starting a run](../analysis/runs.md#starting-a-run)), however many follow. Any other needs a Runner run and no message of the user's beside the
  job's prompt; with a second message it is Yours. A Job in an agent tab becomes Finished when the tab closes; one Runner or the app itself ran becomes Done.
- **Test** goes by the start folder: a temporary one, or one with a folder named `pomade-test` or `pomade-test-…` in its path. The open workspace is
  never such a place.
- **By hand** (`sessions.setKind`): the record's `kind` wins over the found one. Setting it moves no status; the new kind's
  rules hold from the next event on.

The kind also decides whether the transcript is copied ([copies](../stores/copies.md#when-one-is-made)) and whether the session may be archived
([archive](../stores/archive.md#which-sessions-rulests)).

## Crashes

`crashes.ts` keeps each session whose agent crashed, in `<stateDir>/crashes.json`, so a restart does not hide one. `Session.crashedAt` says
when, and Live now shows the session as Needs you ([live-now](live-now.md)).

- **What counts** is an `agentTab.exited` with the reason `crash`, unless the session runs elsewhere too.
  A crash of an agent provider's session is its app's to tell of.
- **It is over** when the session runs again, when the user dismisses it (`sessions.dismissCrash`), sets another
  status on it (`changeStatus`; the status it has already does not count), or closes the dead tab, which moves the status as any
  closed tab does.
- **A session listed only for its crash** ([watched](../core/session-settings.md#which-sessions-are-watched)) leaves the list with it: the answer
  of the change does not hold it, so its row goes, its panel closes and no Undo is offered.

What Pomade calls a crash and what the app cannot know: [CONTRACTS "Crashes"](../../contracts/sessions.md#crashes).

## What other apps hear

`session.statusChanged` tells every move but those nobody watched: a run's end, a script's end, the first run and the sorting (`isTold`). A Runner job
that starts when a session becomes Done would otherwise start on its own runs, over and over. Inside the app, `onDone` tells every session
that became Done, and the app copies it at once.

## Tests

Unit: `status-rules.test.ts`, `status-moves.test.ts`, `kinds.test.ts`, `crashes.test.ts`, `rules.test.ts` (first status, tasks),
`session-data.test.ts`. End to end: `e2e/finished.spec.ts` (ends, runs, turns, the sorting), `e2e/live-now-finished.spec.ts` and
`e2e/live-now-states.spec.ts` (crashes), `e2e/provider-reports.spec.ts` (tasks), `e2e/watched-live.spec.ts`. In a real Pomade:
`live-states`, `status-moves`, `crash` and `originals-gone` in `e2e/pomade/` ([testing](../core/testing.md#the-pomade-smoke)).

Tickets: T-070, T-071, T-073, T-074, T-075, T-076.
