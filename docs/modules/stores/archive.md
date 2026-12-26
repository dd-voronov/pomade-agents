---
doc: docs/modules/stores/archive.md
audience: engineers, product
holds: the archive — which sessions' originals it removes, when, how one removal goes, what stops it, what it keeps of its work, the reasons a session is left
kind: reference
---

# The archive

While the user has it on, the archive removes the originals of old sessions from the agents' folders. The app's
[copies](copies.md) stay, so the sessions stay in the list and can be resumed. It is off until the user turns it on.
Code: `src/backend/archive/`. The design: [ARCHITECTURE](../../ARCHITECTURE.md) §4 "The archive". The switch and its
numbers: [session settings](../core/session-settings.md).

It is the only code that deletes a transcript, so **every doubt leaves the session whole**. Keep it so.

## Which sessions (`rules.ts`)

All of this must hold:

- The record can be used, and its status is Done or Done–skip/Failed.
- The kind the session has and the kind the app finds are both Job or Background. So a session of kind Yours or Crew is never
  taken, whoever set the kind. A Test one has no copy.
- No agent provider has to do with it.
- Its transcript is in its agent's own folder, not in one the user added.
- It has been so for 3 days (`ARCHIVE_AFTER_DAYS`), counted from the last change of its status or its last activity,
  whichever is later. A record without that date counts from when the app first saw it done.

## When (`archive.ts`)

A round starts when the archive is turned on, when Pomade connects, and then every hour. It takes one session at a time.

- **Pomade must be there to say what it holds:** connected for a minute, with every open tab known, and the stores read.
  `ArchiveState.waiting` says what is missing.
- **Nothing may hold the session.** No tab in any state, run or provider has it; no tab with no session known may have
  it (`SessionData.mayBeHeld`); its crash, if any, is seen to; it has one transcript only.
- **It must be quiet.** None of its files was written in the last day.
- **A resume comes first** (`spare`). It stops a removal of that session, waits until its files are settled, and keeps the
  archive off it for an hour.

What holds the session, a resume and the switch are asked about again before every file. Turning the archive off stops it in the middle of a session.

## How one session goes (`removal.ts`)

1. The copy is brought up to date (`copyNow`). An outcome other than copied or unchanged leaves the session.
2. The session's files are listed. Each must be a plain file with one name, at its very place in the agent's folder,
   and in the copy.
3. The copy is read from the disk to its end and checked against its hashes. Then each original is, against the same hashes.
4. The copy is flushed to the disk and the removal is written into the ledger. The files are listed again and must be as they were.
5. The files go one by one, the transcript first. Then the session's own empty folders go.

**When something changes in the middle**, the files already removed are put back from the copy. **When the backend is killed**, nothing is
lost: the copy was whole before the first file went. The session is read from the copy, a resume puts back what is missing, and
the next round removes the rest by the same rules.

## What it keeps (`ledger.ts`)

`<stateDir>/archive.json`, on this Mac only: what was removed, with files and bytes, and since when a done session without a
date has been seen done. The fields: [CONTRACTS "Backend"](../../contracts/backend.md#backend), "The archive". A session put back by a resume leaves
the ledger at the next round.

`state()` answers how many sessions are old enough, how many are archived, the bytes freed, and those the last round left. Each of
those has a `LeftReason` (`src/shared/session-settings.ts` explains every one) and a sentence. A removal that was cut short is in none of the numbers until it is finished.

## Tests

`src/backend/archive/archive.test.ts`: which sessions, when, the steps, a file that changes at each step, a backend killed in the
middle (`killed-archive.ts` is the process that gets killed), and that no other code of the app deletes such files. `test-rig.ts` builds the
throwaway folder it all runs in. End to end: `e2e/session-settings.spec.ts`.

Tickets: T-073, T-076.
