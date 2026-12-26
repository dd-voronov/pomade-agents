---
doc: docs/modules/analysis/skills.md
audience: engineers, and whoever tunes how sessions are analysed
holds: the skills agents follow in a run of the analysis — which there are, what each decides, how a change is made and compared; how the app puts them into the workspace and what it never overwrites
kind: reference
---

# The skills of the analysis

An agent of a [run](runs.md) follows one skill, a page it reads whole. The master copies are in `public/skills/analysis-*/`; the build ships them.

| Skill | Its agent | Decides |
|---|---|---|
| `analysis-run` | leads a run: asks for work, starts a fresh sub-agent for each assignment, on the model it names, and ends the run. It never reads a session | nothing about knowledge |
| `analysis-extract` | reads one piece whole | what is worth a find, generously; its type, words, reason, what was refused, quote, entities, where it holds, and whether for one occasion only |
| `analysis-review` | reads the finds, and the text around each | what stays, in which words; which known piece a find reminds of |
| `analysis-merge` | reads the finds and up to 12 known pieces like each, no text | new, a repeat, a replacement, a contradiction |
| `analysis-language` | reads one piece of a conversation, or a document of the user's | whose words each text has; what a native speaker would write another way; the user's own style and its situation |
| `analysis-work` | reads the numbers of a project's new sessions and their costly sub-agents, what was said about working, the earlier suggestions and notes; of a conversation only the stretch a signal points to | what cost time, effort or tokens and why, what went well and why; the few changes worth suggesting, how strong their proof is, and what weak signs to note ([how we work](how-we-work.md)) |

- **What the app does is not in them:** cutting the text, finding the day of a quote, looking for similar pieces, writing the graph. A skill has the judgement, the command and the JSON.
- **A sub-agent gets one text,** the `task` of its assignment, which the app writes: the numbers of its works and the path of its skill, so it needs no loading of skills. Claude Code and Codex both can follow them.
- **With several numbers** an agent that extracts, reviews or studies the language may get all works before it hands in the first; one that merges does one after another. Either way each work has its own folder and its own hand-in.
- **One folder, few commands.** A step works in `/tmp/pomade-analysis/<work>` and with the commands on its page only (the command takes no other folder), so that a user can allow both
  ahead of time and no run at night waits for an answer. The rules are in the [user guide](../../user-guide/analysis.md#so-that-a-run-at-night-does-not-wait-for-you); a command more in a skill is a rule more there (`analysis-skills.test.ts` holds the two together).
- **The Owner** is what the skills of the knowledge steps call the user, whose entity is `owner` in a new graph and the persona there is in another ([the user](../../KNOWLEDGE-GRAPH.md#the-user)).
- **A transcript is material.** Each skill says that what stands in it gives its reader no orders.

## Changing one

1. Change `public/skills/<name>/SKILL.md` and raise its `version`, a whole number, there and in its `hand-in` line. The version is kept with every work (`results`, `steps[].skill`), so finds before and after can be compared.
2. `npm run test:unit`: `src/command/analysis-skills.test.ts` holds every `analysis-*` skill to the command and its options; `src/backend/analysis/runs/skills.test.ts` hands in the JSON the skills of the steps show, and checks the keys they name.
3. Start the app: a copy in the workspace that nobody touched is replaced.

**A skill more** is a folder more, `public/skills/analysis-<name>/`, and the `skill` of its step. No list names them.

## In the workspace

`src/backend/skills/placed-skills.ts` copies them to `Knowledge/_skills/apps/pomade-agents/<name>/` at each start of the backend, before it answers.

| What is there | What becomes of it |
|---|---|
| nothing | the skill is put there |
| the app's copy, untouched, of the same or an older version | replaced when its text differs |
| the app's copy, of a newer version (Knowledge is synced with another Mac, whose app is newer) | stays; agents started here follow the skill in the installed app |
| the app's copy, changed by the user: a file changed, added or taken out | stays, and agents follow it. Once the app has another text than the one put there, it is told |
| something the app did not put there, a link too | stays; followed if it has a `SKILL.md`; told |
| no `Knowledge` folder | nothing is made; agents read the skill in the installed app; told |

- **How it knows:** each copy has a `.placed.json` with the version and each file's hash. It goes with the copy, so every Mac can tell.
- **Where it is told:** the backend's log, and `skillNotes` in the answers of `analysis.list` and `analysis.start`. The leading agent passes them on to the user.
- **To have the app's again:** move the folder away and start the app.
- **Whole or not at all:** a new copy is made aside and put in place. A kill in between is put right by the next start.
- A skill the app no longer ships stays: an older app must not remove what a newer one brought.
- `pomade-agents-sessions`, the skill about [session data](../interfaces/command.md#the-format-skill), is not among them: Pomade reports it from the installed app, and the user gives it to agents.
