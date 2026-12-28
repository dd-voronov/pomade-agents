---
doc: docs/user-guide/analysis.md
audience: users
holds: the Analysis pages — Suggestions, Graph with its search and map, and Runs with documents — and what the analysis gave for a session, task by task; what to allow so that a run at night does not stop to ask
kind: reference
---

# Analysis

The app can read your Done sessions and keep what later work needs: pieces of knowledge, how you write, facts about the work, and suggestions for
how to work. Open it with **Analysis**, in the Agents icon's panel or at the top of the Agents tab. When it runs, and into which graph it writes, is in
[Settings](settings.md#analysis). The agents that read use your accounts' tokens.

## Suggestions

What to do differently, with the proof from your sessions.

- **To decide:** accept one as it is or in your own words (**Edit and accept…**), or refuse it with a reason; the next run reads your reasons.
- **To apply:** the accepted ones. The app changes nothing itself. Put them into effect yourself, or copy a group for an agent with its copy icon. The text asks the agent to help you decide how: a rule in a document,
  clearer words for one that is there, or a change of a skill, tool or setting. Then click **Applied** or **Apply all**.
- **Contradictions,** under To decide: two pieces of the graph that cannot both hold. Pick the one that does, or say **Both hold**.
- **Run optimization** looks at the sessions that became Done since the last time. The usual analysis has to read them first: the line below says how many still wait for that, and with only such ones the button is off. Choose what it is for: speed, your effort or tokens. The switch lets it run by
  itself (needs Runner). While an agent works on it, **Open** shows it and **Stop** ends it, as [in Runs](#runs).
- **Notes for later:** a weak sign that is not worth a suggestion yet. The next runs get it and look for more of it, so a second case can make a suggestion. More proof also goes to suggestions you have not decided on. An agent or you can list
  the notes with [a command](agents-and-scripts.md#suggestions-for-how-you-work).

The number beside **Suggestions** at the top counts what waits for your decision.

## Graph

Everything the analysis has kept, of all projects, the newest change on top. The folder it comes from stands at the right; click it to change the folder in Settings.

- **Search** finds pieces, their reasons, what was refused, quotes, topics and people, and narrows by [session and outcome](#search-by-session-and-outcome). Click a row with # to see all that is linked to it; the filters work there too.
- **Wrong** shows what you marked as wrong, **Orphans** what is linked to nothing.
- Click a piece to see it whole: under its text, **Why** and **Refused** if a session told them, and **For one occasion only** if it is no lasting rule. Then click its neighbors. **Back** goes the same way back.
- Keys: `/` search, `↑` `↓` through the list, `Esc` closes.

### Search by session and outcome

Type these words in the search, alone or with plain words. Each becomes a chip with its own ×.

| Type | What you get |
|---|---|
| `session-name:grilling` | What came from all sessions with this in their name. Quotes hold a name with spaces together: `session-name:"step 5"` |
| `session-id:…` | What came from one session. Paste the whole ID, from the session's panel |
| `outcome:new` | What became of a find: `new`, `repeat` (known before, and given one more proof), `replaces` an older one, or `contradicts` one |

- One session or one name, and one outcome, at a time.
- While you type, sessions and outcomes are offered. `↓` and `Enter` choose.
- Click into a search that has something in it to see these words again for a few seconds.
- `Backspace` in an empty field takes out the last chip. `Esc` closes the menu, then clears the words.
- If pieces marked as wrong are left out, a line says how many; **Show them** (or **Show it**) turns **Wrong** on.

### Map

**List · Map** at the right switches to a map of the whole graph: areas, their topics, and single pieces as you come closer.

- **Move:** drag, or the arrow keys. **Zoom:** the wheel, a pinch, a double click, `+` and `−`; `0` shows all of it.
- **Click** anything for its card: a piece, a topic, an area, a line. From there **Zoom in**, **Hide** or **Open in the list**. **Show on the map** in the
  list goes the other way. A dot with a number holds several pieces; a click zooms in to them.
- **Search** (`/`) goes to what you pick.
- **Hidden** lists what the map leaves out. Hide single ones or a whole kind, such as Projects; later ones of that kind are hidden too. The map closes
  the gap. The list and the search still have them. Your own node is hidden at first.
- **General** holds pieces that belong to no area. **Orphans** shows what is linked to nothing.
- The map has two looks, Night sky and Ink on paper. It follows Pomade's theme, unless you pick one: [Settings](settings.md#analysis).

## Runs

When the analysis last ran, when it runs next, and every session and document by state.

- **Run now** reads all that wait. **Analyze** on a row reads that one. **Analyze a session** takes any session, also one that still runs or was read before.
- An agent does the work, with no tab. **Open**, on each row it works on and beside the last run, shows its session in a new tab. You can type there; closing the tab stops nothing.
- **Needs you** on a row: the agent has a question. **Open** and answer it. Without an answer it is ended after an hour.
- **Stop** ends the agent. What it handed in stays, and the next run takes the rest. It also ends when Pomade quits, and after 12 hours.
- **Not finished** on a row says why the last agent did not get to its end. The next run takes it again.
- When it is done, the agent's session is in Sessions, in the Workspace, as a **Job**: resume it there.
- Click a session's name for its results. A click anywhere else on the row, or on its chevron, shows the steps with their time and tokens. A document opens in its place.
- Tokens are two numbers, `1.2M (884M)`: the new ones, and in brackets those [read from the cache](numbers.md).
- One agent can read several short sessions at one go. Its time and tokens are then shared among them by their length.
- **Done by** has the version of each step's skill and the model that did it, once it is known.
- In the steps of a session, click a number beside **Merge** to see those pieces in the Graph; **Back to Runs** brings you back. A number counts finds, and the Graph has a piece once: `2 repeats of 1 piece` is one row there.
- Click the finds beside **Language** to read them in a window: copy the better words, select text, mark a find as wrong.
- **Drop a document** anywhere on the page: Word, RTF, ODT, PDF, Markdown or text, up to 10 MB. It is read for your language only. Whom it was for and in what
  situation can be left out.
- **Failed:** tried three times, now it waits for you. **Try again** starts over.
- **Skipped:** left out, with the reason. Sessions that were Done before the analysis began are here too, and are read only by hand.

## What the analysis gave

Under a session's facts, **Analysis** says in one line what was found, or why there is nothing yet. Click it to see the knowledge with its reasons and your words as proof,
your language beside better words, the facts, and the suggestions that came from this session.

- With more than 5 pieces, the first 4 show, then **Open full list in a new tab**: the tab **Agents · Graph** with all pieces of this session. The session stays where it is.

- The flag marks a find as wrong, with a note if you like; **Undo** takes it back. A piece marked as wrong is left out of search, for agents too.
- **How it was analyzed** shows each step with its time and tokens. The numbers beside **Merge** open **Agents · Graph**, and the finds beside **Language** open in a window, as in Runs.
- **Analyze now** reads a session at once, also one that still runs. It is in the menu of the session's row too. If a run is on, the session is first in line.

## So that a run at night does not wait for you

A run goes on in an agent of yours, by that agent's permission settings. If Claude Code asks before it runs a command, the first question stops
the run until you answer it. Allow what a run needs once, in the `.claude/settings.json` of your workspace folder:

```json
{
  "permissions": {
    "allow": [
      "Bash(pomade-agents analysis start *)",
      "Bash(pomade-agents analysis next *)",
      "Bash(pomade-agents analysis work *)",
      "Bash(pomade-agents analysis hand-in *)",
      "Bash(pomade-agents analysis fail *)",
      "Bash(pomade-agents analysis end *)",
      "Bash(pomade-agents analysis list *)",
      "Bash(pomade-agents analysis results *)",
      "Bash(pomade-agents analysis text *)",
      "Bash(pomade-agents analysis facts *)",
      "Bash(pomade-agents analysis contradictions *)",
      "Bash(pomade-agents analysis suggestions *)",
      "Bash(pomade-agents analysis notes *)",
      "Read(//tmp/pomade-analysis/**)",
      "Edit(//tmp/pomade-analysis/**)",
      "Bash(rm -r /tmp/pomade-analysis/*)"
    ]
  }
}
```

- If the file has `permissions` already, add the lines to its `allow`.
- What they let any agent of this workspace do unasked:
  - begin and end a run, take its work, give it up, and read what the sessions and documents say and what was found in them;
  - `hand-in`: write finds and suggestions into the app's data, and, at the step that merges, pieces into the knowledge graph in the folder named in
    [Settings](settings.md#analysis);
  - read, write and delete files in `/tmp/pomade-analysis/`. The app's command takes files nowhere else.
- What they do not: accept a suggestion, settle a contradiction or mark a piece as wrong. An agent that wants to do that still asks.
- Starting the agents that read, and reading in the workspace, needs no rule. With Claude Code's **auto** mode its own check decides on starting them.
- Try it by day first: **Run now**, then **Open**, and see that the agent goes to its end without a question.
