---
doc: docs/user-guide/settings.md
audience: users
holds: the app's Settings page — which sessions are watched, transcript folders, the archive, accounts, models by difficulty, the analysis and skill folders — for users
kind: reference
---

# Settings

Click the gear at the right of the bar at the top of the Agents tab. The page holds the Agents app's own
settings, kept in `Apps/pomade-agents/settings.yaml` in your workspace, so they travel with it.

## Accounts

The accounts your agents are signed in to, each with its plan and e-mail and the agents on it.

- **Name it.** Click the pencil (**Rename**), type, then press Enter or click away; Esc keeps the old name. A name
  is one line of up to 24 characters and cannot be an e-mail address. Leave it empty to get the automatic name
  back. The name shows wherever the account does.
- **Allow automatic starts** (Claude accounts) says whether an app that asks where to start an agent may be given the account. The first
  Claude account the app sees starts switched on, every later one off. It does not affect an agent you start
  yourself. A Codex account has a name only.

The switches and names are kept when an account signs out. No e-mail is written to the file.

## Models by difficulty

**Not connected yet:** this table has no effect. Nothing in Pomade starts an agent by difficulty from here, and
Crew has its own levels of difficulty. You can still set it; each difficulty stands for a model:

| Difficulty | For | Model at first | When used up, tries |
|---|---|---|---|
| **Simple** | Small, clear work | Haiku | Normal, then Hard |
| **Normal** | Used when no difficulty is given | Sonnet | Hard, then Simple |
| **Hard** | Tricky or risky work | Opus | Normal |
| **On demand** | Only when you ask for it | Fable | Hard, Normal, then Simple |

Pick another model (Haiku, Sonnet, Opus or Fable) in a row's menu. The next difficulty's model is used only
when no switched-on account has anything left for this one. Nothing falls back to On demand.

**A start right now** shows what a choice would get at this moment, such as `Sonnet on Work`; hover it for the
reason. It may add `limits unknown`, `little left` or `Opus is used up`. When nothing can be chosen it says why:
`Waits until …`, `No account may be used`, `Only hidden agents are signed in`, `No Claude account is signed
in`, `No account is signed in`, `The accounts are not read yet` or `The settings cannot be read`.

The Agents app shows this choice and offers it to other apps in Pomade; it starts no agent with it. Starting an
agent yourself is not affected. Codex agents are never chosen. Among Claude accounts, one that lasts until its
limits reset comes before one that would run out first, then one with a tenth or less left, then one whose
limits are unknown.

## Sessions to watch

- **Every session found** — wherever it was started. This is the choice at first.
- **Only sessions in the workspace** — those started in the workspace folder or below it. A session started elsewhere shows only
  while it is open in Pomade, runs, or has crashed and waits for you.

The number beside each choice says how many sessions it lists. A session that is not watched leaves the list and the totals, and is not analyzed. Nothing is
deleted, and the app goes on [copying](sessions.md#copies-and-the-archive) it: choose the other one and it is back as it was, even if its agent
has deleted its file.

## Transcript folders

An agent writes each session into a file, the transcript. The app finds sessions by reading these files. The agents' own folders are
always read. Add a folder if you keep transcripts in another place too, such as those of an old Mac.

- **Add folder…** — type the path: a full one, one from `~`, or one inside the workspace. If the folder cannot be used, the reason stands
  under the field. The app only reads the folder.
- **Remove** — its sessions leave the list. The folder and its files stay on disk.
- **Not found** — the folder is not there now, for example because a disk is not connected. Its sessions still show, from the app's own
  copies. The app looks again by itself.

You can read a session from an added folder, but not resume it: no agent looks there.

## Archive

Off until you turn it on. It frees disk space by removing the original files of old sessions from the agents' folders.
What a copy is and what happens to a session: [Copies and the archive](sessions.md#copies-and-the-archive).

- **What is archived** — only sessions of kind **Job** and **Background**, 3 days after they became Done or Done–skip/Failed.
  Sessions of kind **Yours** and **Crew** are never archived.
- **What stays** — the app's own copy. The session is still in the list, and **Resume** puts the files back.
- **Turning it on** asks once more and says how many sessions lose their original files now. Turning it off asks nothing; what
  was archived stays archived.
- **On every Mac.** The setting is in your workspace. Each Mac that has this workspace removes the originals it has.

Under the switch:

- **Old enough now** — sessions the archive may take, on or off.
- **Archived on this Mac** — how many it took, and the space freed.
- **Waiting** — why it does nothing at the moment, for example until the app knows every open tab.
- **Sessions left as they are** — each with the reason, for example that a tab has it or that a file is not in the copy. Click a name to
  open the session. The app tries again every hour. When in doubt, it always leaves the files.

## Analysis

- **Analyze Done sessions automatically** — off at first. **When** needs Runner: click *daily* for another cadence, or type the time.
- **Sessions per run** — at most so many, or all that wait. Dropped documents count too. It also holds for **Run now**.
- **Agents at a time** — how many agents a run has at work beside the one that leads it.
- **Models** — on which Claude model each step is done: **Lead** hands out the work; **Knowledge** finds, **Review** checks and **Merge** compares with the graph;
  **Language** and **How we work** are steps of their own. A run that Runner starts is led on the model of its job. Agents other than Claude use their own.
- **Graph folder** — where knowledge is written. **Change…** takes an empty folder or one with a graph; anything else is refused with the reason.
  Nothing is moved. **Use the usual folder** goes back.
- **Map look** — how the map of the graph is drawn. **Auto** follows Pomade's theme: Night sky in a
  dark one, Ink on paper in a light one. Night sky and Ink on paper stay as they are in every theme.
- **Language** — for which projects your English is studied. **Choose projects**, search, tick; **All** and **None** act on what the search found. A new
  project is on. *Workspace, no project* is for sessions outside any project.

What the analysis gives: [Analysis](analysis.md).

## Skill folders

The folders the app reads skills from, subfolders included. An agent's **Skills** tab groups its
links by these folders, and **Add skill** offers what they hold. Paths are relative to the
workspace; `Agents/_shared/skills` and `Knowledge/_skills` are listed from the start. An agent's own
`skills/` folder is always read and is not listed.

Each row shows the folder, how many skills it holds, and the links into it — `5 links from 3
agents`, or `no links`. A folder that is no longer on disk says **Not found**.

### Add a folder

1. Click **Add folder…** and pick a folder in Pomade's picker.
2. The toast says how many skills **Add skill** now offers, or that the folder holds no skills yet
   (no `SKILL.md` found). **Undo** takes the folder off the list again.

A folder is refused, with the reason in the toast, when it is outside the workspace, is the
workspace itself, is Pomade's own `.pomade`, or sits inside a folder already listed or around one.

### Remove a folder

Click **Remove** on its row. Nothing on disk is deleted — the folder only leaves the list.

- With no links into it, it is removed at once.
- With links, a warning names the agents first: `2 skill links in 1 agent depend on this folder`.
  The links stay and keep working; **Add skill** stops offering the folder's skills, and the Skills
  tab shows those links as "not in Skill folders". **Remove from the list** confirms, **Cancel**
  keeps the folder.
- **Undo** on the toast puts the folder back.

## When the page cannot change anything

A line at the top says why, and the controls it affects are off:

- no workspace is open in Pomade;
- `settings.yaml` cannot be used (not valid YAML, for example) — the app never writes over such a
  file; fix it by hand and the page follows. Meanwhile, if the folders cannot be read, the app uses the two
  default folders, and if the accounts or models cannot be read, nothing is chosen.
  The archive is off. The sessions to watch and the transcript folders stay as they were last read.

While the app still reads the sessions for the first time, a line says that the numbers may grow. “The Agents backend is not
answering” means that the app's background part is not running; the page asks again every second.

You can edit `settings.yaml` by hand at any time: the page and the Skills tabs follow the file (`watch`,
`transcriptFolders`, `archive`, `levels`, `accounts`, `skillFolders`, and `languageOff`: the projects that are off for Language).
