---
doc: docs/user-guide/settings.md
audience: users
holds: the app's Settings page — accounts, models by difficulty and skill folders — for users
kind: reference
---

# Settings

Click the gear at the right of the **Sessions | Roster** bar. The page holds the Agents app's own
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

You can edit `settings.yaml` by hand at any time: the page and the Skills tabs follow the file (`levels`,
`accounts` and `skillFolders`).
