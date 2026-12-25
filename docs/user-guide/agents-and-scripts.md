---
doc: docs/user-guide/agents-and-scripts.md
audience: users
holds: how an agent or a script reads session data — the `pomade-agents show` command, the work-session field, the record files, the `pomade-agents-sessions` skill and how to give it to an agent
kind: reference
---

# For agents and scripts

An agent you run in Pomade, or a script of yours, can ask the Agents app about sessions: a session's
name, status and note, whether it runs now, its project, tokens and estimated cost. There are two ways,
and the skill teaches an agent both.

## `pomade-agents show`

In every Pomade terminal the command `pomade-agents` is on `PATH`. Pomade must be running: the command
asks the Agents app through Pomade.

```
pomade-agents show                     # the session of the agent tab this terminal runs in
pomade-agents show --session <id>      # any session, by its id (what `claude --resume` takes)
pomade-agents show --json              # one JSON document instead of text
pomade-agents --help
```

- **An agent asking about itself** runs `pomade-agents show --json` in its own tab and gets its own
  session. It has none until its first prompt starts one (exit 6 before then).
- **Without `--json`** it prints the name, then lines for status and note, whether it is a work session
  (`work session  yes — it counts`, or `no — left out of every count and sum`), live state, agent,
  project, folder, times, messages, tokens, estimated cost and the transcript path. Times are UTC. The
  layout is for people and may change; scripts read `--json`.
- **`--json`** prints the session as the app has it, including `"work": true` or `false`: a script that
  counts or sums sessions takes the ones with `"work": true`.
- **A session another app runs** (for example one of Crew's "First mate") has `reported` in `--json`:
  that app's id, the role, the task, who started the session and where the app shows it. It is `null`
  for any other session. The text without `--json` leaves it out.
- **What was said in a session, and its numbers:** `pomade-agents analysis text --session <id>` prints the conversation without tool
  output, `pomade-agents analysis facts --session <id>` counts time, turns, tools, test runs, tokens and cost. Both are made
  from the app's copy of the transcript, so they work after the original is gone. Known secrets are hidden.
- **Agents can study your sessions** with `pomade-agents analysis …`: the app gives them the work and keeps what they find; see
  [below](#let-agents-study-your-sessions).
- **Outside a Pomade terminal** name the session with `--session <id>`; the command still needs Pomade
  running.
- **There is no command that sets a status.** You set it in the Sessions tab. It also changes when you
  resume a session (to Active) and, for a session another app runs, with its task: a closed task turns
  Active or On hold into Done, and reopening the task makes a session it turned Done Active again,
  unless its status was changed in between.

The command prints one line on stderr when it cannot answer, and exits with:

| Exit | Meaning |
|---|---|
| 0 | printed |
| 1 | Pomade refused the command, or it was not started through Pomade's command folder |
| 2 | usage: an unknown command or option, `--session` without an id |
| 3 | Pomade is not running (the line says where the record files are) |
| 4 | the Agents app's background part is not answering; try again in a moment |
| 5 | not in a Pomade terminal and no `--session` |
| 6 | the terminal's tab has no session: not an agent tab, or the agent has not been prompted yet |
| 7 | no session with that id |
| 8 | `analysis hand-in`: the result is not right, and nothing was kept; each problem is on a line |
| 9 | `analysis hand-in`: the work was given to another agent meanwhile; nothing was kept |

## Let agents study your sessions

Agents read what was said in a session and hand in what is worth keeping: decisions, preferences, facts. The app checks it, keeps it, and writes it into the
[knowledge graph](../KNOWLEDGE-GRAPH.md). No agent starts by itself.

To start one, tell an agent in Pomade: **"Read `Knowledge/_skills/apps/pomade-agents/analysis-run/SKILL.md` and follow it."** It reads what waits, with a helper for each step, and tells you what
came of it. Name a session, or a number of them, if you do not want all.

```
pomade-agents analysis list                                 # what waits, runs, is analysed, failed or was skipped, and why
pomade-agents analysis ask --session <id>                   # analyse this one in the next run
pomade-agents analysis results --session <id>               # all that came of one
pomade-agents analysis retry --session <id>                 # try again what failed
pomade-agents analysis mark --find <n> --note "Not so"      # this find is wrong; --undo takes it back
pomade-agents analysis contradictions                       # pairs that cannot both be true
pomade-agents analysis settle --holds <id> --gives <id>     # which of the two holds
pomade-agents analysis start --help                         # and the commands for the agents
```

- **What is read by itself:** sessions you set to Done from now on, your own and those of agents that work for you. Not Done–skip, Failed, tests and jobs, nor a session with
  fewer than 20 words of yours. An older one, or one that is not Done, is read when you ask for it.
- **A mark** also sets the entry in the graph to `disputed`, so agents no longer take it for true.
- **What the agents go by** are the skills `analysis-…`, which the app puts into `Knowledge/_skills/apps/pomade-agents/` when it starts and keeps up to date. You may change them: the app leaves a
  changed one as it is, and agents follow yours. When the app has a newer one, `analysis list` says so under `skillNotes`, and so does the agent that leads a run. To take the newer one, move your
  folder away and start the app again. Without a `Knowledge` folder nothing is put anywhere, and the agents read the skills in the app: `pomade-agents analysis job` names the path.
- **As a job:** `pomade-agents analysis job --write` puts a job into Pomade Runner, twice a day, switched off. Look it through there and switch it on. Without `--write` it only prints it.

### Suggestions for how you work

A second kind of run looks at how the work went, not at what was said: long waits, costly stretches, rules you had to say twice, sessions that went well. It suggests a few rules for the documents your agents
read, each with quotes and numbers from your sessions. Tell an agent: **"Read `Knowledge/_skills/apps/pomade-agents/analysis-run/SKILL.md` and look at how the work goes, optimise for speed"** (or effort: what you have to do yourself; or
tokens). It covers what you finished since the last such run. Let the usual run read those sessions first: the rules you said come from there.

```
pomade-agents analysis suggestions --state new              # what was suggested; --project <id> or --everywhere for some
pomade-agents analysis suggestion --id <n>                  # one, with why and its proof
pomade-agents analysis accept --id <n> --text "…"           # accept it, in your own words if you like
pomade-agents analysis refuse --id <n> --reason "…"         # refuse it, or --in-docs: your documents say it already
pomade-agents analysis to-apply --project <id>              # the accepted ones as one text: give it to an agent
pomade-agents analysis apply --id <n>                       # it is in the document now
pomade-agents analysis take-back --id <n>                   # undo the last of these
```

- **No document is changed by the app.** An agent you give the text to does that, and ticks each.
- **How strong is a suggestion?** `strong`: you said yourself that you want it so, or two sessions show the same cause. `fair`: one session shows the cause and what it cost. `weak`: it could have another reason too.
- **What you refused is not suggested again,** and the reason you give is read by the next agent.

## The record files

Names, statuses and notes are also files you can read with Pomade closed:
`<workspace>/Apps/pomade-agents/sessions/<session-id>.yaml`, one per session. Read them, never edit
them: the app keeps tab titles and events in step with them. The skill below describes every key.
The folders in `sessions/` hold the app's [copies of the transcripts](sessions.md#copies-and-the-archive).

Beside them, `reports/` and `providers/` hold what other apps reported of their sessions and agents.
The skill does not describe those files; read a session's `reported` with the command.

## Give the skill to an agent

The Agents app ships the skill `pomade-agents-sessions`. It tells an agent where the records are, what
each key and status means (Done–skip sessions are left out of statistics), and how to use the command.
Pomade does not link it into any agent; you do:

1. Find its folder: after installing the app it is `<Pomade user data>/apps/pomade-agents/skills/pomade-agents-sessions`
   (the install prints it as "Skill pomade-agents-sessions is at ...").
2. Copy or link that folder into the agent's skills folder (for a Claude Code agent, its `skills/`).
3. Ask the agent about a session ("which of my sessions are on hold, and why?"); it loads the skill
   when the question is about session names or statuses.
