---
doc: docs/modules/analysis/numbers.md
audience: engineers, product
holds: the numbers over many sessions — where each comes from, the periods, what stands out in a session, the counting of facts in the background, how fast it is
kind: reference
---

# Numbers

`sessions.numbers`: what the sessions cost and took in a period. Shape and rules for callers: [CONTRACTS "Numbers"](../../contracts/session-reads.md#numbers).

## Where each number comes from

| Number | From | Of |
|---|---|---|
| cost, tokens, by model | the session store's memory ([when tokens were spent](../stores/index.md)) | every session |
| work time, the user's messages and words, tools | `activity` of the facts ([facts](index.md#facts)), held in memory by `counting.ts` | every session counted so far |

`numbers.ts` goes once through both, session by session, and adds each quarter of an hour to the sums it belongs to. What is counted once there (a fork's copied part, repeated
records, a sub-agent that repeats its parent) is so by the stores and the facts; nothing is taken out here.

Tokens stay apart by kind all the way, those without a price too, so the page can tell the new ones (input, output, written to the cache) from those read from
the cache. Nearly all are of the latter: each turn reads the whole conversation again. What is compared by tokens is compared by the new ones.

`leftOut` is the part in sessions that are Done–skip/Failed (`Session.work` is false), so the page can say why its sum is above that of the Sessions table.

`periods.ts` turns a period into quarters in the user's calendar. A day begins at its first quarter, so one of 23 or 25 hours is whole.

## What stands out

Rules in `standingOut` (`numbers.ts`), over the whole session:

| `what` | When |
|---|---|
| `sub-agents` | they cost at least half of it |
| `model` | the model that cost most of it cost at least half, and is one of the most expensive: $40 or more per million output tokens |
| `tests` | they ran at least 10 minutes and a quarter of the time the agents worked |
| `tools` | the session's agent stood still for them at least 10 minutes and half of the time it worked; tests, sub-agents and dialogs are not among them |
| `compactions` | three or more |
| `messages` | the user wrote at least 20 in it, and at least twice as many as usual |

**What is usual:** the messages in the middle one of the user's own sessions (kind Yours) that were active in the last eight weeks and have any, of every project, whatever project was asked for.
With fewer than ten such sessions counted nobody can say, and nothing is said.

## Counting in the background

`counting.ts` counts the facts of every session with a copy.

- It begins when the stores are read. What the database has of unchanged copies is taken at once; the others are counted, the last active first. A new copy,
  and another start of the session (a Runner job, a provider), count it again; until then its old numbers stand. A session that became Done goes first.
- One session at a time, then a pause as long as that took, at most 10 s.
- **How it stands** is in `progress`, stream `facts`, as for the streams with agents: `read` with the last line, or the tries and why the last one failed. So [the runs](runs.md) list and retry it.
- **A copy that cannot be counted** is tried once in each run of the backend, three times in all; then it is `failed` until the copy changes or the user tries again (`analysis.retry`). A try is noted
  before it begins, so a session that ends the backend itself is given up too.
- Each session counted is told by `analysis.changed`.
- **A stop** ends it at the next bytes of the copy; that is no try, and the session is counted after the next start.
- Without the database everything is counted anew after each start.

**How fast.** 500 made-up sessions, 1.4 GB with 240 sub-agents' transcripts, five of 90 to 120 MB: about a minute for all, with the backend's answers held
up by 23 ms at most in 99 of 100 cases and by 58 ms once; 0.1 s to take them up after a restart; an answer in about 10 ms, 22 ms the first time.

## What it does not tell

- The time of a session a computer slept through: a turn that goes on over it counts whole.
- Which of two sessions is the copy when a transcript was copied without a mark: both count, as in the Sessions table.
- What a task cost: a session does not reliably know its task.
