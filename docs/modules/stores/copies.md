---
doc: docs/modules/stores/copies.md
audience: engineers, product
holds: the app's own copies of the transcripts — what a copy is, which folder it is in, when one is made, what is never lost from it, how a session is put back before a resume, who else reads a copy, taking sessions in from a Harvester store
kind: reference
---

# Transcript copies

An agent may delete its old transcripts. The app keeps a copy of each session's, so the session stays in the list with
its name, cost and messages, and can still be resumed. Code: `src/backend/copies/`. The files, their fields and the
timings: [CONTRACTS "Backend"](../../contracts/backend.md#backend), "Transcript copies". How the session store reads a
session from its copy: [stores](index.md#from-the-copies). What removes originals: [the archive](archive.md).

| File | Does |
|---|---|
| `copy-file.ts` | one copy on disk: writes, checks, opens, sets a damaged one aside |
| `tar.ts` | the tar format, as a stream; `tar -xzf` unpacks what it writes |
| `agent-folders.ts` | the agents' folders: which one is whose, where a session's copy is |
| `one-copy.ts` | one copy per session, in its agent's folder: moves it, makes one of two |
| `copy-store.ts` | the copies as a whole: what goes into the next copy, reading, putting back |
| `originals.ts` | which files a session has in its agent's folder |
| `copying.ts` | when copies are made |
| `bring-back.ts` | puts a session's files back before a resume |
| `harvester.ts` | takes sessions in from a Harvester store |

## What a copy is

`<workspace>/Apps/pomade-agents/sessions/<agent>/` holds two files per session: `<id>.tar.gz`, the session whole, and
`<id>.json`, the facts about it, so that what is copied is known without unpacking. The archive is the truth: facts
that are missing or do not fit it are made again from it.

- **The whole session.** Claude Code: the transcript and everything in the folder `<id>/` beside it. Codex: the
  rollout and those of its sub-agents.
- **Private.** Transcripts hold live secrets, and nothing is redacted. Each agent's folder is readable by the user alone and
  holds a `.gitignore` that keeps it out of git. The folder `sessions/` and the records in it are as any.
- **Synced with the workspace.** Without a workspace there are no copies.

## Whose folder

The agents' folders are in `sessions/`, beside the session records, `sessions/<id>.yaml`. What reads the records passes over them,
and what is written in them makes the records' watch read nothing.

- **`<agent>` is the roster id of the session's agent**, as its record has it: `claude`, `codex`, a folder agent's id, or the id of the
  agent an app reported.
- **`_other`** is for a session whose agent is not known, and for an agent whose id cannot name a folder (`folderNameOf`). An id must
  be letters, digits, `.`, `_` or `-`, beginning with a letter or digit, so none leads out of `sessions/`. An id that ends
  in `.yaml` would pass for a record. Names that differ in case only are one folder.
- **A session has one copy**, found by the session's id in whichever folder it is.
- **When the agent changes, the copy moves** with the next round, or at once when the session becomes Done, though nothing is left to copy or no copy is due. It gets its
  second name in the new folder before it loses the first, so a kill in between leaves it in at least one of them.
- **Two copies of one session** can be left by two backends that do not agree on the agent, or by a sync. They become one before the next write,
  move or putting back. Until then the app goes by the one of an agent's own folder, then the one with the longer transcript, then the later.
  That one takes in the files only the other has, and the other's transcripts that go on where its own end. The other is removed once the
  one is sure to hold all of it. What cannot go into one, because the two differ under one name, stays: the other is kept as `<id>.tar.gz.other-<time>-<random>`.

The folder of an agent that has no copies any more stays, empty.

## When one is made

- **A round** goes through the sessions once the stores are read, then every hour by the clock. It copies those that
  changed, one at a time, with a pause after each as long as the copy took (30 s at most). A full or
  read-only disk ends the round; any other failure is logged and tried again in the next one.
- **At once** when a session becomes Done (`SessionData.onDone` → `copyNow`), before the archive removes
  anything, and before an agent is deleted: then all of its sessions, Test ones too. A copy that fails leaves the status as it is.
- **Which sessions** — every one the stores find, [watched](../core/session-settings.md#which-sessions-are-watched) or not, of every
  [kind](../sessions/status.md#kinds) but Test. `core/backend.ts` gives the rule as `wanted`. It is asked when a copy
  is due: a copy that exists stays, whatever the rule says later.
- **Changed** means another size or another modified time. A file of the same size with another time is compared by
  its hash, once.

## What is never lost

- **A write replaces a copy only when it is good.** It goes into a temporary file, is brought to the disk, unpacked and
  compared with what was read, then renamed. A failure or a kill leaves the copy before it. What a process
  that ended left behind is swept by the next write.
- **A copy keeps what it holds** (`planCopy`). A file that is gone from the agent's folder, and a `.jsonl` that is
  shorter than its copy, go into the next copy as the last one had them.
- **A session that moved** to another folder takes its copy along, unless its transcript there is shorter.
- **A copy of an agent's own folder** never gives way to one from a folder the user added: only the first can be resumed.
- **A damaged copy** is renamed with `.damaged-<time>-<random>` and kept, and a new one is made.
- **Nothing deletes a copy**, but one of two that hold the same.

One write per session runs at a time in a process. Two backends on one workspace each write a whole copy, and only in the place of the one they
began with: when that is another by then, the write starts over, three times at most, and is then left to the next round. There is no lock, so a write that lands
between that last look and the rename is replaced; the copy both began with is in either.
`follow` looks every 5 s for copies that another process wrote, in new agents' folders too. One that only moved is not told of.

## Putting back

`bringBack` runs before every resume: in `sessions.open`, and in `roster.launchSpec` with `resume`.

- When the session's transcript is on disk, or there is no copy, it does nothing.
- Otherwise `CopyStore.putBack` writes the files where they were: all of them, checked by hash, or none; never over a
  file that is there; the transcript last, so that a session that shows is whole. The files get the time of the write.
- The agent's own folder is not made again. When it is gone, the resume is refused.
- A failure is `io-error` with a plain reason ("the disk is full"), and nothing opens.
- A session in a folder the user added is refused with `not-ready`: no agent looks there.
- The backend asks the archive first (`Archive.spare`), so a removal under way ends before files are put back.

This is the only place where the app writes a transcript into an agent's folder, besides the archive undoing a removal of its own.

## Taking in from a Harvester store

`takeIn` (`harvester.ts`) makes copies of chosen sessions from a Harvester store. It only reads the store: its
`manifest.csv` and the gzip files that names. A copy that exists gets only what it lacks. Nothing in the app calls it;
`scripts/take-in-harvester.ts` does.

The agent is the one the session's record names. Without a record it is the one whose sessions folder the transcript was in
(`~/.claude/projects`, `~/.codex/sessions`, `Agents/<name>/projects`). For a transcript from anywhere else it is the one the manifest names, whose `claude-default` is
`claude`. The app's next round puts right what differs from its own answer.

## Tests

`src/backend/copies/copies.test.ts` (copies, failed writes, what is held, putting back, rounds, the Harvester),
`agent-folders.test.ts` (whose folder, moves, two copies, other processes; `killed-copying.ts` is the process that gets killed) and
`src/backend/records/beside-copies.test.ts` (the records pass over the folders).
End to end: `e2e/transcript-copies.spec.ts` (rounds, privacy, Done, Test, a kill in the middle of a copy, an agent that changes, deleted originals),
`e2e/from-copies.spec.ts` (the list, resumes and a resume that cannot put back), `e2e/unwatched-copies.spec.ts` (a session that is not watched).

Tickets: T-069, T-072, T-073, T-076, T-078, T-079.
