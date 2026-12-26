---
doc: docs/modules/analysis/index.md
audience: engineers, product
holds: the analysis of sessions — the prepared text and its entries, pieces, streams, secrets; the technical facts; the analysis database; what a transcript does not tell
kind: reference
---

# analysis

What the app makes of a session for whoever studies it: the **prepared text**, the conversation as an agent can read it, and the **facts**,
its numbers. Rules make both, without a model. Agents then read the text, and the app keeps what they find: [the runs](runs.md), each led by [an agent with no tab](leads.md), by [the skills](skills.md); one stream looks at [how we work](how-we-work.md). The shapes and methods are in [CONTRACTS "Analysis"](../../contracts/analysis.md#analysis); this page
says how they come about. What many sessions cost and took by period is in [numbers](numbers.md); the graph as [a map](map.md); the screens in [the UI](ui.md). Code: `src/backend/analysis/`, `src/shared/analysis.ts`, `src/command/analysis-text.ts`.

**The whole workflow in one picture:** [workflow.html](workflow.html), to open in a browser. Who changes the workflow of the analysis (streams, steps, who does them, what passes
between them, how a run starts) changes this diagram in the same change.

## From a copy to an answer

1. `analysis.ts` answers `analysis.facts` and `analysis.text`. It reads the app's copy of the session ([copies](../stores/copies.md)),
   never the original, which may be gone or still grow. So a session without a copy (a Test one, or one not copied yet) has no answer.
2. `session-reader.ts` goes once through the transcript, as a stream, line by line (`lines.ts`). Each record goes to the stores' parser, which counts
   tokens, cost and turns, and to the provider's reader.
3. `claude-reader.ts` and `codex-reader.ts` turn records into what was said and the tools used (`reading.ts`).
4. `prepared.ts` makes entries, text and pieces (`pieces.ts`) from that; `facts.ts` the numbers, with the sub-agents' transcripts
   (`copied-session.ts`).

**Nothing looks ahead.** What a record becomes depends on it and on those before it. So a transcript that grew gives its old text again, and what is
new after it. One exception: a secret that only the new part gives away is hidden in the old part too.

## Entries

What was said is there whole. What was done is one line: tools between two texts together, with what they were for, never their results.

| Kind | Author | From |
|---|---|---|
| `message` | the user, or an app in their place | a prompt, one typed while the agent worked, the answer to a dialog, a comment on an artifact, a command, a suggestion taken (`via`) |
| `reply`, `remark` | the agent | its text that ends a turn, and that before a tool; a dialog's questions and a plan are replies |
| `tools` | the agent | tool calls |
| `refusal`, `interruption` | the user | no to a tool, with their words; a stop |
| `failure` | the system | a tool's or a request's error, its first 200 characters |
| `report` | a sub-agent | what it gave back, once, however many records repeat it |
| `session` | another session, or a sub-agent at work | a message to this one |
| `system` | Claude Code, Codex | a finished background task, a limit, a turn taken back |
| `compaction`, `clear` | the agent, the user | the end of a context; of a compaction's summary only "Errors and fixes", or all of it when the conversation it sums up is not in the transcript |

**Whose words.** Much under the transcript's user role is not the user's. Each text goes to its author by the record's own marks. A message has parts:
typed, pasted (in the client's paste tags) or chosen. A part that repeats what an agent said (`likeness.ts`: at least half of its runs of
five words) is labelled with that text's line, and stays whole: it may be the user's edited version.

**Texts of apps.** Pomade types them into the prompt, so the transcript has them as the user's (`authorship.ts`). The first message of a Runner session is
the job's, and the first one of a session of an agent provider the provider's. Later ones there are an app's when they are one paste,
else the user's; both say that this is not certain (`unsure`), and the facts do not count them as the user's words.

## Pieces

A piece is what is read at one go: about 70,000 tokens, never over 100,000. Tokens are estimated at 2.5 characters each, which was up to 12% too
low, so a piece stops at 88,000 by the estimate. It ends at a compaction or `/clear`; short stretches are joined. A stretch
that is too long by itself is cut before a turn, else between two entries, else at a paragraph; the piece says so in its last line and in `cut`.

`from` is the last line read before: the pieces up to there are marked `read`, and a new one begins after it. What a fork copied from its
parent counts as read.

## Streams

`knowledge` reads every entry. `language` reads the user's messages, replies, remarks and refusals; an app's text is one line there. `work` reads
every entry, with seconds, how long tools took, and how long the user's message came after the entry before.

## Secrets

`secrets.ts` hides them as `<hidden: kind>`: the shapes of known keys and tokens, values assigned to a telling name, passwords in a sentence or a URL.
One found anywhere in the transcript, in a tool's result too, is hidden everywhere in the text. A secret of an unknown shape with nothing beside
it that names it stays: the rules are one guard, not a promise.

## Facts

Tokens, cost and turns are the session store's, sub-agents included, so they equal the session's summary when the copy is as new as the transcript. A session that is an
unmarked copy of another may differ in cost: only the store sees both. A test run is a command that names a known runner (`isTestRun`);
a script of another name is not told, and a pipe that ends well hides a failure. The time of a tool includes the wait for a permission.

**By the quarter of an hour.** `activity` says when things happened, in quarters counted from the UTC epoch as the stores keep what was spent, so that
the days of any time zone are sums of whole ones (`activity.ts`). A turn that goes over several is divided between them.

**Sub-agents' work** (`sub-agent-work.ts`). A sub-agent works from what set it to work up to its last record before the next such message. The time in which only sub-agents
worked is `subAgentsMs`: several at once count once, and what lies within a turn of the session's own agent is in `workedMs` already. Their tools are in `activity`,
and their tests in `testsMs`; `tools`, `testRuns` and `turns` are the session's own agent's. Each of `subAgents` has its own: from the call that
set it to work, with what it was told, its time, tools, tests, and whether it ended in an error. What stands in its transcript from before that call is the lead's, and is left out.

## The database

`<workspace>/Apps/pomade-agents/analysis.sqlite` (`database.ts`, tables in `schema.ts`), through `node:sqlite`. It is made at the backend's first start. The facts of a session are kept there
and counted again when its copy, the rules (`FACTS_RULES`) or what is known of its start changed ([in the background](numbers.md#counting-in-the-background)). While the file cannot be used, facts are
counted for each answer and the reason is in the log. The rest is how far each stream is, the runs with their works, what was found, the texts of the user's [documents](runs.md#documents), the suggestions with what the user made of them, and the [notes](how-we-work.md#notes-and-more-proof).

- Opened for each use, and written with the rollback journal: one file, which a sync or a restore may replace at any time.
- A damaged file, another program's, and one of a newer version are left as they are.
- A change of the tables is a new step at the end of `MIGRATIONS`; a released step never changes.

## What a transcript does not tell

- **Claude Code:** whether a short text without paste tags was pasted; that an app typed a text, beyond the rules above.
- **Codex:** what is a paste; what agents and sub-agents wrote to each other, which Codex encrypts (`(encrypted by Codex)`); a compaction's errors and fixes, and who
  asked for it.
