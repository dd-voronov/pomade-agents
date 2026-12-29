---
doc: docs/user-guide/sessions.md
audience: users
holds: how to choose whose sessions to list, follow links and go back, and how to find, read and organise sessions in the Sessions tab, task by task
kind: reference
---

# Sessions

The Sessions tab lists every agent session of a project, by status. Open it from the Agents icon's panel
(**Sessions** button), from the switch at the top of the Agents tab, or from Pomade's
History icon. Each project has its own Agents tab, which lists that project's sessions until you choose another
list; in the Workspace's tab it lists the sessions of all projects.
An agent's page in the Roster has a **Sessions** tab of its own and an **Open in Sessions** button, which opens
Sessions filtered to that agent, of the project chosen there or of all projects. In the Roster, a click on the card
of another app's agent opens Sessions of all projects, filtered to what that app started.
Shortcuts: [keyboard-shortcuts](keyboard-shortcuts.md).

## Whose sessions

The name beside **Sessions** says whose sessions are listed. Click it to choose: **All projects**, any project, or
**Workspace (no project)**; with many projects the menu has a search. Your choice changes only this list: the
project in front stays. The tab keeps the choice, also after a reload. Your search and filters stay too, but for
**Folder** and the checked rows.

## Links that lead elsewhere

A link from one of the app's pages to another never takes you to another project. Opening or resuming a session may.

- A link to a session that this list does not show (another project's, say) opens a second tab beside it,
  **Agents · All projects**, with the session selected. The next such link uses the same tab.
- A link that leads to another page in the same tab, for example from **Runs** to a session, leaves
  **Back to …** at the top. It brings the page back as you left it: unfolded rows, filters, the selected session,
  the place you had scrolled to. Several links make several steps back. Choosing a page at the top ends it, and a
  reload does too. In a narrow tab it is an arrow; hover to read where it leads.

## What you see

The header names whose sessions are listed and says
`3 work sessions · ~$4.20 est.` — the count and the estimated cost of the **work sessions**: every session
except those in **Done–skip/Failed**. Hidden sessions are never counted, and neither a search nor a filter
changes the header. `Indexing…` shows while the agents' stores are still being read for the first time.

Below the header, a search field and filters (**Agent**, **Kind**, **Started by**,
**Folder**), then
five groups, each with its [status](#statuses), its count and the cost of its work sessions: **Active**, **On hold**,
**Finished**, **Done**, **Done–skip/Failed**. The count of a group is of its rows; the Done–skip/Failed group shows
`not in totals` instead of a cost. A group's chevron hides and shows its rows. A long Finished, Done or Done–skip/Failed group
shows its latest 10 with **Show all N**; **Show the latest 10 only** goes back.

Columns, left to right: **Name**, **Project** (with **All projects**), **Agent**, **Model · effort**, **Context**,
**~$ est.**, **Last active**. A narrow tab drops them in this order: effort, model, ~$ est., context, agent.
Name and Last active always stay.

- **Name** — the name you gave the session; a session without one shows its first message in grey, and one that leads an analysis what it does: "Session analysis" or "How we work".
  A grey icon before it shows its [kind](#kinds); a fork has a fork mark after it. Chips say `shared folder`,
  `outside Pomade` (you started it in a terminal of your own, not in a Pomade tab), or the job's name for a run of a
  Runner job. In a narrow tab a chip that does not fit is left out. A session another app runs has a mark of its own
  ([below](#sessions-another-app-runs)).
- **Live mark** at the left edge — what the agent does now: a blue spinner when it is Working, a red mark when it
  Needs you, an amber dot when it is Waiting, a grey ring when it is Idle, nothing when it is Closed.
  [What the colours mean](live-now.md#what-the-colours-mean). Hover for "Working since 09:05".
- **Context** — how full the model's context window was at its last turn; amber from 75 %, red from 90 %.
- **~$ est.** — the estimated cost, with that of the sub-agents the session started. Once a Claude Code
  session exits, it is Claude Code's own total. `—` means unknown; hover for why (no answer yet, or the
  model is not in the price table). A Done–skip/Failed session's cost is not counted in the header or in
  any group's cost; its panel says `not counted in totals`.
- **Last active** — `now`, `5m`, `3h`, `yesterday`, `4d`, `Nov 3`, `Nov 2025`; hover for the exact time.
- A note you attached shows under its row.

Hover a row for its checkbox, its **Open tab** / **Resume** button (or the one that opens another app's page) and ⋯ (the row's menu). Right-click opens the
same menu.

A new session appears within a couple of seconds, as Active. Sessions that existed when the app first
ran are in Finished.

## Statuses

A status says where the session is in your work. You can set any status at any time. The app also moves some
sessions by itself; the line under the status buttons then says why, for example
`Finished: its tab was closed · today, 14:05`.

| Status | What it means | What moves a session there by itself |
|---|---|---|
| **Active** (full blue square) | Work goes on | It is new. Or its agent starts a new turn while it is On hold, Finished or Done |
| **On hold** (two amber bars) | You put it aside | Nothing, only you |
| **Finished** (empty grey square) | It ended, and nobody said the work is done | It was Active, and: its tab was closed, its agent was quit (`/exit`), `/clear` started a new session, its script ended, or it had no open tab and nothing happened in it for 3 days |
| **Done** (green square with a tick) | The work is done | The Runner job or the analysis that ran it ended well, or its task was closed in the app that runs it |
| **Done–skip/Failed** (grey square with a dash) | Dropped, or it failed. Its cost is in no total | The Runner job or the analysis that ran it failed or was stopped |

- Your own session never becomes Done by itself. Only you say that.
- **Resume alone changes no status.** The session becomes Active when its agent starts a new turn. The panel says so under
  **Resume**. Two exceptions stay as they are: a Done–skip/Failed session, and one that is Done because its task was closed.
- Quitting Pomade changes no status, and neither does a crash. A crashed session is red until you deal with it
  ([below](#when-an-agent-crashed)).
- If a closed task is opened again, its session becomes Active, unless the status was changed in between.

## Kinds

A kind says who runs the session. The app finds it by itself. A grey icon before the name shows it; hover for what it
means. Your own sessions have no icon.

| Kind | What it is |
|---|---|
| **Yours** | You work in it. Also a Runner job's session once you write into it |
| **Crew** (a ship's wheel) | An app that runs agents, such as Crew, runs it |
| **Job** (a stopwatch) | A run of a Runner job, with nobody in it, or an agent that [studies your sessions](agents-and-scripts.md#let-agents-study-your-sessions) |
| **Background** (code brackets) | A script started it |
| **Test** (a flask) | A try-out, started in a temporary or test folder. The app makes no copy of it. A copy made before you marked the session as Test stays, and gets no updates |

If the app is wrong, change the kind: click **Kind** in the panel, or right-click a row → **Change kind…**. **Let the
app decide** takes your choice back. **Undo** in the toast works here too. A change of the kind moves no status.

## Read a session

Click a row. The tab becomes a list with the session's panel on the right. The list's five tabs —
**Active**, **On hold**, **Finished**, **Done**, **Skip/Failed**, each with a count — switch the status shown; the list
opens on the selected session's status. The panel shows:

- its name and the **×** (or Esc) that closes it, which stay in sight while you scroll, and its live state: "Working · since 09:05", or, Closed, "Closed · last active today, 09:05"; for a [crashed](#when-an-agent-crashed) one, when it crashed, and **Dismiss**;
- the buttons **Open tab** / **Resume**, **Rename**, **Move to project**;
- for a session another app runs, who started it;
- notes about how it started: an unattended run, a fork (a link to the parent), a shared folder, outside Pomade (not for a job);
- **Status**: five buttons, why the app moved the status, and a note field;
- facts: **Kind** (click it to change it), **Project**, **Started in** (the start folder relative to the project, or
  "Project root", with the branch), **Started**, **Last active**, **Agent**, **Model**, **Context**, **~$ est.**
  (`~$42.00 · sub-agents ~$31.00` when sub-agents spent a part of it), **Session ID** with a button that copies it;
- **First message**, **Last message**, **Last agent answer**. Long texts are cut; **Show more** / **Show less**.

↑ ↓ move to the previous and next session; Esc returns to the table with the row in view.

## Set a status

- Press **1** to **5** — Active, On hold, Finished, Done, Done–skip/Failed — for the checked rows, or for the
  selected one when none is checked. While you type in a field, the keys only write.
- In the panel, click a status button. Add a one-line note in the field **Add a one-line note…**: Enter or
  leaving the field saves, an empty field removes the note, Esc discards. Changing only the status keeps the note.
- From the row's menu: **Set status** → a status.
- Drag a row onto a group header (table) or a status tab (list).

A toast says what happened — `“Name” → Done` — with **Undo** for 4 seconds. Other apps are told about a
status change only 5 seconds after your last change, so an Undo takes it back before anyone hears of it.
If a change is refused, the panel (or the toast) says why and the row stays as it was.

## Change several at once

- Click a row's checkbox, or Cmd/Ctrl+click a row, to check it. Shift+click checks a range. Cmd+A (Ctrl+A)
  checks every row shown. The checkbox in the column header checks or clears them all.
- The bar **N selected** replaces the search and the filters. Pick a status (or press 1 to 5), or **Kind** to change the kind; **Clear**
  (or Esc) clears the checks.
- Right-click or ⋯ on a checked row: **Set status · N sessions** and **Change kind · N sessions…**. Dragging a checked row drags them all.

The checks clear once the change went through, and stay if it was refused. Rows that leave the list (or no
longer match your search) are unchecked.

## Rename a session

Click the name in the panel, or press **Rename**, F2, or right-click → **Rename**. Type, then Enter or
click away to save; Esc keeps the old name; an empty field makes the session unnamed again. The name is
also the title of the session's agent tab, both ways: renaming the tab renames the session.

## Move a session to another project

**Move to project** in the panel (or right-click → **Move to project…**) lists the projects and
**Workspace (no project)**; the one the session shows in now is ticked. Choosing one overrides where the
session would otherwise go (the tab that started it, then the folder it started in). A session moved
out of the listed project leaves the list. **Undo** in the toast puts it back. A session in a
`shared folder` (several projects on the same root) shows in each until you move it. A session an app runs
for a group belongs to no one project: it is in the Workspace and has no **Move to project**.

## Find sessions

- **Search** (press `/`) looks in names, messages (first, last, the agent's last answer), notes and, for a
  session another app runs, its task and role. Several
  words are one phrase. Matches are marked; a hit hidden in the row appears as a line under it
  (`Agent: …`, `Task: …`, `Role: …`). The toolbar shows `N matches` and **Clear**.
- **Agent**, **Kind**, **Started by**, **Folder** open menus of the values the list holds, each with a count
  of what it would leave; **All agents** / **All kinds** / **Anyone** / **All folders** remove the filter.
  **Started by** offers **Me** and each app that runs sessions, by its agent's name; an unattended run is
  neither. Coming from **Open in Sessions** on an agent's page, the list opens with the **Agent**
  filter already set, and from an app's card in the Roster with **Started by**; **Clear**
  removes them. Folders read `project root`,
  `docs/api`, `workspace root`, `no folder recorded`.
- While a search or filter is on, every match shows, grouped by status. Opening a status tab clears the
  search and filters. **No sessions match** has **Clear search and filters**.
- ↓ in the search field goes to the first row.

## Hidden sessions

A session that holds no message from you and no answer from the agent — a file only a `/clear` wrote —
is hidden from the list, the counts, the sums and the search. `N hidden` in the header shows them dimmed
with a `hidden — no messages` chip; click again to hide. A link to a hidden session shows them, so that it is
selected. They appear in the list by themselves once
they have a message. A hidden session cannot be resumed.

## Get back into a session

**Open tab** / **Resume**, or the app's page — the button in the panel, the button on a hovered row, the row's menu, Enter on the selected or marked
row, or a double-click:

- **Open <role>**, for example **Open first mate** — the app that runs the session has a page for it: that
  page opens, never an agent tab. If it does not open, a toast says why.
- **Open tab** — the session has an agent tab: Pomade switches to it.
- **Open run terminal** — an unattended run is running it with no tab: its terminal opens.
- **Resume** — the session is Closed: it starts again in a new agent tab, in its project and start folder. Its status
  changes to **Active** when the agent starts a new turn, not before.

A toast says what was done, or why not (for example, the session started outside the workspace, its agent is
not in the roster, or it has no messages).

A session from a [folder you added](settings.md#transcript-folders) cannot be resumed: no agent looks there. Its **Resume** is grey
and says so. So is that of a session whose agent was deleted: “This agent doesn’t exist anymore.” Make an agent of the same name
and it can be resumed again.

## Copies and the archive

An agent keeps each session in a file and may delete old ones. So the app keeps a copy of its own of every session it finds, but not of Test ones, in
your workspace, in a folder per agent (`Apps/pomade-agents/sessions/<agent>`). Copies are made every hour, and at once when a session becomes Done.

- **If you delete an agent**, all its sessions are copied first, Test ones too.
- **If the agent's file is gone**, the session is still in the list, with its messages and cost. **Resume** puts the file back first.
- **Copies are private.** Transcripts can hold passwords and keys. Only you can read the agents' folders, and they stay out of git. They do travel with
  your workspace to your other Macs.
- **A session that is not in the list** because you watch [only sessions in the workspace](settings.md#sessions-to-watch) is copied too.
- **If the session's agent changes**, the copy moves to the new agent's folder within the hour.
- **Nothing deletes a copy.**
- **The archive** is a switch in [Settings](settings.md#archive), off at first. It removes the agent's files of old Job and Background
  sessions, to free disk space, and only after it has checked the copy. For you nothing else changes.

## When an agent crashed

A session whose agent ended with an error shows red, as **Needs you**, here and in [Live now](live-now.md). Its status
stays. The red goes away when you:

- **Resume** it — the session goes on in a new tab;
- set a status, any other than the one it has;
- press **Dismiss** in its panel, right-click it → **Dismiss the crash**, or press × on its row in Live now;
- close the dead tab, if the crash left one. An Active session becomes Finished then.

If you watch [only sessions in the workspace](settings.md#sessions-to-watch), a crashed one from elsewhere then leaves the list.

An agent you stopped by force counts as crashed too: the app cannot tell the two apart.

## Sessions another app runs

Another Pomade app that runs agents (Crew, for example) can tell the Agents app which sessions are its own.
They stay the sessions of the agent that ran them and count once, for that agent.

- **The mark** follows the agent (the name, in a narrow tab): the task the session works
  on (`QUIZ-3`), or its role when it has no task (for example Crew's "First mate"). It is purple for a
  session that works for a group. Hover for the role, the task or group, and who started it.
- **The project** is the one the app reports; a session for a group is in the Workspace. **Move to project**
  still wins. Such a session is never marked `outside Pomade`.
- **The panel** says the role and task, and **Started by** with a link to that session — `Run by <app>.`
  when none is named, `Started by a session that is not listed.` when it cannot be shown.
- **Sessions it started** lists what a session started, and what those started, indented under them, the
  ones at work first; the head gives their number and ~$. **Show all N** shows a long list. A click on a
  link or a row shows that session, in **Agents · All projects** when this list does not hold it.
- A group's session also shows **Days active**: the days it spent anything on, over its whole life.
- To see only these, or only your own, use **Started by**.

In **Live now** they follow [rules of their own](live-now.md#sessions-another-app-runs).

## When something is off

- "Reading the session stores…" — the app's background part does not answer yet; the tab asks again every second.
- A line under the header — session records are not kept right now (no workspace open, or the app's
  `settings.yaml` cannot be read, so new sessions get no record until it is fixed or deleted).
- A session's record file that cannot be read (bad YAML) is left alone; fix or delete the file. Changes to
  that session say so.
