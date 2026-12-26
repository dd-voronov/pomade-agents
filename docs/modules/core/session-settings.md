---
doc: docs/modules/core/session-settings.md
audience: engineers, product
holds: the settings behind the sessions — which sessions are watched, the transcript folders the user added, the archive's switch, how they are kept in settings.yaml, the numbers, and the part of the Settings page that shows them
kind: reference
---

# Session settings

Three settings decide which sessions the app shows and what it does with old ones: which sessions are watched, which
folders beside the agents' own are read, and whether [the archive](../stores/archive.md) is on. Code: `src/backend/settings/`, `src/ui/settings/`,
shapes in `src/shared/session-settings.ts`. The methods, params and refusals:
[CONTRACTS "Session settings"](../../contracts/skills-and-settings.md#session-settings). The page as a whole: [app shell](app-shell.md#settings).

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

`session-data.ts` applies the rule, so an unwatched session is in no read or number. It is [copied](../stores/copies.md#when-one-is-made) like any
other, with nobody told, and its record stays: it is back as it was when it is watched again, also when its agent deleted its original meanwhile. What Pomade and Runner say of its end is followed all the same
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

## The page

Three sections on top of the Settings page (`SessionSettings.tsx`), their words in `session-settings-copy.ts`.

- **`useSessionSettings`** asks `settings.sessions`, again on `sessionSettings.changed` and `sessions.changed`, when the tab comes back into view,
  and every second while there is no answer (`useAnswer.ts`, which the accounts and models use too). A change takes the settings its
  answer carries. Until the first answer, and while `off` or a change is under way, every control is locked; `off` stands once on top of
  the page, whichever settings say it.
- **Sessions to watch** — two choices, each with its number of sessions. A choice holds at once, with Undo.
- **Transcript folders** — a folder is typed, not picked: Pomade's picker takes none outside the workspace. A refusal stands under
  the field in the backend's words, the path still there to mend. Remove asks first when sessions leave with the folder or the folder is not there now; a
  folder that is not there gets no Undo, for it could not be added again.
- **Archive** — what it does stands beside the switch before it is on. Turning it on asks once more, with the number of
  sessions whose originals go (`oldEnough`). Turning it off does not ask, and gives no Undo: Undo would turn it on
  without asking.
- **What the archive left** — the first three with **Show all N**, each with its `detail`; a name opens the session in
  Sessions ([how](../analysis/ui.md#opening-something-on-another-page)). The names come from `useSessions`, asked only while there is such a list.
- **Narrow** (560 px and less, a container query) — what a folder holds goes under its path, and a reason under its session's name.

A session of an added folder (`summary.addedFolder`) cannot be resumed; the Sessions tab says so ([sessions tab](../sessions/sessions-tab.md#open--resume)).

## Tests

`src/backend/settings/session-settings.test.ts`; end to end `e2e/session-settings.spec.ts` (a folder added and taken off, the
archive on, a resume after it), `e2e/watched-live.spec.ts` (sessions of other folders while they run or wait) and
`e2e/unwatched-copies.spec.ts` (an unwatched session's copy, and its return without its original).
The page: `session-settings-copy.test.ts`, `e2e/session-settings-page.spec.ts` (every control through the built backend; the states and widths from a
backend of the spec's own).

Tickets: T-073, T-074, T-076, T-079.
