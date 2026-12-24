---
doc: docs/modules/stores/copies.md
audience: engineers, product
holds: the app's own copies of the transcripts — what a copy is, when one is made, what is never lost from it, how a session is put back before a resume, who else reads a copy, taking sessions in from a Harvester store
kind: reference
---

# Transcript copies

An agent may delete its old transcripts. The app keeps a copy of each session's, so the session stays in the list with
its name, cost and messages, and can still be resumed. Code: `src/backend/copies/`. The files, their fields and the
timings: [CONTRACTS "Backend"](../../CONTRACTS.md#backend), "Transcript copies". How the session store reads a
session from its copy: [stores](index.md#from-the-copies). What removes originals: [the archive](archive.md).

| File | Does |
|---|---|
| `copy-file.ts` | one copy on disk: writes, checks, opens, sets a damaged one aside |
| `tar.ts` | the tar format, as a stream; `tar -xzf` unpacks what it writes |
| `copy-store.ts` | the folder of copies: what goes into the next copy, reading, putting back |
| `originals.ts` | which files a session has in its agent's folder |
| `copying.ts` | when copies are made |
| `bring-back.ts` | puts a session's files back before a resume |
| `harvester.ts` | takes sessions in from a Harvester store |

## What a copy is

`<workspace>/Apps/pomade-agents/transcripts/` holds two files per session: `<id>.tar.gz`, the session whole, and
`<id>.json`, the facts about it, so that what is copied is known without unpacking. The archive is the truth: facts
that are missing or do not fit it are made again from it.

- **The whole session.** Claude Code: the transcript and everything in the folder `<id>/` beside it. Codex: the
  rollout and those of its sub-agents.
- **Private.** Transcripts hold live secrets, and nothing is redacted. The folder is readable by the user alone and
  holds a `.gitignore` that keeps it out of git.
- **Synced with the workspace.** Without a workspace there are no copies.

## When one is made

- **A round** goes through the sessions once the stores are read, then every hour by the clock. It copies those that
  changed, one at a time, with a pause after each as long as the copy took (30 s at most). A full or
  read-only disk ends the round; any other failure is logged and tried again in the next one.
- **At once** when a session becomes Done (`SessionData.onDone` → `copyNow`), and before the archive removes
  anything. A copy that fails leaves the status as it is.
- **Which sessions** — the watched ones ([session settings](../core/session-settings.md#which-sessions-are-watched)) of every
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
- **A damaged copy** is renamed with `.damaged-<time>` and kept, and a new one is made.
- **Nothing deletes a copy.**

One write per session runs at a time in a process. Two backends on one workspace each write a whole copy, and the last one stays.
`follow` looks every 5 s for copies that another process wrote.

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

## Tests

`src/backend/copies/copies.test.ts` (copies, failed writes, what is held, putting back, rounds, the Harvester).
End to end: `e2e/transcript-copies.spec.ts` (rounds, privacy, Done, Test, a kill in the middle of a copy, deleted originals),
`e2e/from-copies.spec.ts` (the list, resumes and a resume that cannot put back).

Tickets: T-069, T-072, T-073, T-076.
