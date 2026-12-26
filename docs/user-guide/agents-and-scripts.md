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
[knowledge graph](../KNOWLEDGE-GRAPH.md). No agent starts by itself until you switch the schedule on.

To start one, run `pomade-agents analysis run`: it starts an agent that does the work, with no tab. **Open** in Analysis › Runs shows it, `pomade-agents analysis leads` tells how it goes, and `pomade-agents analysis stop --lead <id>` ends it. None is started while a run is on or when nothing waits. Or tell an agent in Pomade: **"Read `Knowledge/_skills/apps/pomade-agents/analysis-run/SKILL.md` and follow it."** It reads what waits, with helpers for the steps, and tells you what
came of it. Name a session, or a number of them, if you do not want all.

The graph is in `Knowledge/02-Graphs/Test` until `graphFolder` in `<workspace>/Apps/pomade-agents/settings.yaml` names another folder: a graph you have elsewhere is not written into before that.

```
pomade-agents analysis list                                 # what waits, runs, is analyzed, failed or was skipped, and why
pomade-agents analysis ask --session <id>                   # analyze this one in the next run
pomade-agents analysis run --session <id>                   # study this one now
pomade-agents analysis run --session <id> --again           # study it once more from its beginning
pomade-agents analysis schedule                             # when it runs by itself
pomade-agents analysis results --session <id>               # all that came of one
pomade-agents analysis retry --session <id>                 # try again what failed
pomade-agents analysis mark --find <n> --note "Not so"      # this find is wrong; --undo takes it back
pomade-agents analysis contradictions                       # pairs that cannot both be true
pomade-agents analysis settle --holds <id> --gives <id>     # which of the two holds
pomade-agents analysis settle --both <id> --both <id>       # both do; --undo takes it back
pomade-agents graph lately                                  # what was added or changed last; --by project or session
pomade-agents graph search read aloud                       # what is known of something: words, or a topic's name
pomade-agents graph search --session <id> --outcome new     # what was new in one session; repeat, replaces, contradicts
pomade-agents graph search --session-name grilling          # what came from all sessions with this in their name
pomade-agents graph show <id>                               # one entry with its reason and what was refused, or a topic; and its neighbours
pomade-agents analysis start --help                         # and the commands for the agents
```

- **How you write** is kept too: what a native speaker would say another way, and your own style.
  `pomade-agents analysis language` shows it, with the number of your words that were read; `--type`, `--from`, `--to`, `--project` and `--situation` narrow it.
- **Texts of your own:** put them into `<workspace>/Apps/pomade-agents/documents/`, or run `pomade-agents analysis add-document --file <path> --for "Nora, a friend" --situation "an invitation"`. Text,
  Markdown, Word, OpenDocument, RTF and PDF files are read in the next run. For whom a text was, and in what situation, can also stand in a file beside it, `letter.md.about.yaml`:
  `for: Nora, a friend` and `situation: an invitation`, each on a line. `pomade-agents analysis documents` says what was read, and why something was not. The folder is not in git.
- **Not for this project:** list its id under `languageOff` in [settings.yaml](settings.md#when-the-page-cannot-change-anything), and how you write there is not studied; `__workspace__` stands for sessions without a project.
- **What is read by itself:** sessions you set to Done from now on, your own and those of agents that work for you. Not Done–skip, Failed, tests and jobs, nor a session with
  fewer than 20 words of yours. An older one, or one that is not Done, is read when you ask for it. Of one that still runs, what is there by then is read; ask again for the rest, or set it to Done.
- **A mark** also sets the entry in the graph to `disputed`, so agents no longer take it for true.
- **What the agents go by** are the skills `analysis-…`, which the app puts into `Knowledge/_skills/apps/pomade-agents/` when it starts and keeps up to date. You may change them: the app leaves a
  changed one as it is, and agents follow yours. When the app has a newer one, `analysis list` says so under `skillNotes`, and so does the agent that leads a run. To take the newer one, move your
  folder away and start the app again. Without a `Knowledge` folder nothing is put anywhere, and the agents read the skills in the app: `pomade-agents analysis job` names the path.
- **By itself, every night:** `pomade-agents analysis schedule --on` puts a job into Pomade Runner, at 3:00, and switches it on. `--off` stops it, `--daily 2:30` sets another time, and `--limit 20` how many sessions and documents
  one run takes, each counted as one (10 at first); `--limit all` takes all that wait when it begins. Other schedules: `--daily 9:00,21:00`, `--every 2h@9:00-19:00 --only weekdays`, `--weekly mon,thu@9:00`,
  `--monthly 1,last,first-mon@9:00`. Runner must be installed and opened once. You can change the job in Runner too: another agent, other words, any schedule. The app shows what stands there, and leaves a schedule of yours as it is until you
  set one here. `pomade-agents analysis job --write` puts the job there switched off, to look through first.
- **Once more:** what a session gave before stays, and `analysis results` tells the readings apart by when they were and which version of the skills did them. That is for comparing after a skill has changed, or with another model. The language finds and their
  rates go by the last reading; `analysis language --session <id> --reading 1` lists those of the first, and says when and by which model each reading was.
- **Models:** `pomade-agents analysis schedule --model language=sonnet` sets the model of a step for all runs, `--agents 3` how many helpers work at a time; both are in Settings too. For one run, give them to `analysis start`, or tell the agent that leads it.
- **A document** of yours can be read once more too: `--document <name>`.
- **The agent's own session** is of kind Job. It is never studied itself.

### Suggestions for how you work

A second kind of run looks at how the work went, not at what was said: long waits, costly stretches, rules you had to say twice, sessions that went well. It suggests a few rules or changes,
each with quotes and numbers from your sessions. Start it with `pomade-agents analysis run --for work --aim speed`, or with `effort` (what you have to do yourself) or `tokens`; it starts an agent that
does the work, with no tab. It covers what became Done since the last such run, once the usual run has read it: the rules you said come from there.

```
pomade-agents analysis schedule --for work --on             # once a week by itself; --weekly fri@18:00, --aim effort
pomade-agents analysis run --for work --project <id> --again  # look at all of a project's sessions anew
pomade-agents analysis suggestions --state new              # what was suggested; --project <id> or --everywhere for some
pomade-agents analysis suggestion --id <n>                  # one, with why and its proof
pomade-agents analysis accept --id <n> --text "…"           # accept it, in your own words if you like
pomade-agents analysis refuse --id <n> --reason "…"         # refuse it, or --in-docs: your documents say it already
pomade-agents analysis to-apply --project <id>              # the accepted ones as one text: give it to an agent
pomade-agents analysis apply --id <n>                       # it is in effect now, in whatever form
pomade-agents analysis take-back --id <n>                   # undo the last of these
pomade-agents analysis notes --state open                   # weak signs that were not worth a suggestion yet
```

- **The app puts nothing into effect.** An agent you give the text to helps you decide how, does it, and marks each.
- **Notes** are what an agent saw and did not suggest. The next runs get them, so a second case can make a suggestion of one. One that nobody sees again for 90 days is not given any more.
- **How strong is a suggestion?** `strong`: you said yourself that you want it so, or two sessions show the same cause. `fair`: one session shows the cause and what it cost. `weak`: it could have another reason too.
- **What you refused is not suggested again,** and the reason you give is read by the next agent. If your documents say it already and it is not followed all the same, you find a note about it.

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
