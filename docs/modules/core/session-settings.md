---
doc: docs/modules/core/session-settings.md
audience: engineers, product
holds: the settings behind the sessions, backend side — which sessions are watched, the transcript folders the user added, the archive's switch, how they are kept in settings.yaml, and the numbers the Settings page shows
kind: reference
---

# Session settings (backend)

Three settings decide which sessions the app shows and what it does with old ones: which sessions are watched, which
folders beside the agents' own are read, and whether [the archive](../stores/archive.md) is on. Code: `src/backend/settings/`,
shapes in `src/shared/session-settings.ts`. The methods, params and refusals:
[CONTRACTS "Session settings"](../../CONTRACTS.md#session-settings). The page that shows them: [app shell](app-shell.md#settings).

| File | Does |
|---|---|
| `session-keys.ts` | reads and writes the three keys of `settings.yaml`, and turns paths into what the file and the page show |
| `session-settings.ts` | the settings as they stand; one change at a time; follows a hand edit |
| `transcript-folders.ts` | whether transcripts can be taken from a folder, and whose they are |
| `session-settings-view.ts` | the answer of `settings.sessions`: the settings with their numbers, and `sessionSettings.changed` |

## Which sessions are watched

`watch` is `all` or `workspace`; absent, it is `all`. With `workspace`, a session is listed when its start folder, symlinks
resolved, is the workspace or below it. A session that started elsewhere is listed only while an agent tab holds it, it runs, or
its crash waits for the user.

`session-data.ts` applies the rule, so an unwatched session is in no read, number or round of copying. Its record and its copy
stay, and it is back as it was when it is watched again. What Pomade and Runner say of its end is followed all the same
(`SessionData.known`), because that end may be what takes it off the list.

## Folders the user added

`transcriptFolders` lists them, each with a path and a provider.

- **Told by content** (`checkTranscriptFolder`). Claude Code's are `<any folder>/<session id>.jsonl`; Codex's are `rollout-…` files up to three
  folders down. The check only looks: at most 50 000 entries, and the first byte of a transcript.
- **Each transcript belongs to one folder.** A folder that is, is inside, or holds one that is read already is refused, and so
  is one that has to do with the app's copies. Folders are compared with symlinks resolved.
- **A path** is written relative to the workspace when it is inside it, else from `~`, else absolute.

How their sessions are read, and what happens when the folder is gone: [stores](../stores/index.md#folders-the-user-added).

## The file

- **The archive is on only while the file can be read and says `archive: true`.** With no file, an unusable one or no
  workspace it is off.
- **An unusable file changes nothing else.** The watch choice and the folders stay as last read, so a slip in a hand edit takes no session
  off the list. `off` says why nothing can be changed, and nothing is written over the file.
- A write keeps the file's other keys, comments and order.

## The numbers

`settings.sessions` counts what each watch choice lists, the sessions read from each folder, and the archive's state. Hidden sessions are not counted. All folder agents are
one row, `Agents/*/projects`. The numbers move with the sessions, so a reader asks again on `sessions.changed` too.

## Tests

`src/backend/settings/session-settings.test.ts`; end to end `e2e/session-settings.spec.ts` (a folder added and taken off, the
archive on, a resume after it) and `e2e/watched-live.spec.ts` (sessions of other folders while they run or wait).

Tickets: T-073, T-076.
