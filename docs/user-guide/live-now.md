---
doc: docs/user-guide/live-now.md
audience: users
holds: the Live now panel, its filters, its Limits section and the Agents icon's badge, for users
kind: reference
---

# Live now

Click the **Agents** icon in Pomade's strip: the side panel **Live now** lists the agents running right now,
across all projects (some [sessions another app runs](#sessions-another-app-runs) are left to that app).

## What the colours mean

| Mark | State | What it means | What you do |
|---|---|---|---|
| Red, with **!** | **Needs you** | The agent asks you something or wants a permission, and it stopped until you answer. Or the agent crashed | Answer it, or resume it |
| Amber dot | **Waiting** | The agent ended its turn, and you have not looked at its tab since | Look when you have time |
| Blue spinner | **Working** | The agent works | Nothing |
| Grey ring | **Idle** | The agent ended its turn and you have seen it | Nothing |

A look is enough: once you open the tab, amber turns grey. The state comes from the agent, not from you. The status —
Active, Done and so on — is another thing: [Statuses](sessions.md#statuses).

**The badge** on the Agents icon is red with the number of agents that need you. When none does, it is amber with the
number that wait. With neither there is no badge. It is right from Pomade's start, before you open the panel.

## What you see

The header says who calls you, `1 needs you · 2 waiting`; when nobody does, `3 running`; nothing when nothing runs. Three buttons, **Sessions**,
**Roster** and **Analysis**, open the Agents tab at that view, or bring it forward if it is open.

Below any [sections for another app's groups](#sessions-another-app-runs), the rows are grouped by project: the project in front first, marked `current`, then the others in the
Projects panel's order, the Workspace last. A group header shows the project's name and how many rows it has. Inside
a group the rows are ordered: **Needs you**, then **Waiting**, **Working** and **Idle**, the most recent first.

A row has the agent's mark, a title, how
long ago it entered that state (`now`, `5m`, `3h`), then the state word and the agent (`Claude`, `Codex`, or a folder agent's id).
Hover the row for "Working since 09:05 — switches project and focuses the tab".

- **Agent tabs** — the title is the session's name; an unnamed session shows its first message in grey, one that
  leads an analysis what it does ("Session analysis", "How we work"); a tab that has not been prompted yet shows the agent's name.
- **Unattended runs** — agents Runner runs on a schedule or trigger, and the one that [studies your sessions](analysis.md#runs) — show with ⏱, the job's name as the
  title and `unattended · <agent>`. They are Working, or Need you while the
  job waits for your answer; such a run counts in the badge.
- **Crashed sessions** — `Needs you · crashed`. The row stays, also after Pomade restarts, until you resume the
  session, set its status, close the dead tab it left or press × on the row. The × changes no status.

## Hide what you don't need

Click the button with three lines at the right of the header and tick what to hide. The menu stays open until you press Esc or
click outside it, and the app remembers your choice on this Mac.

- **Hide idle** leaves the sessions that need you, wait or work. A first mate that is idle stays while a session it started is working.
- **Hide first mates** hides the sections on top: all [sessions that work for a group](#sessions-another-app-runs).
- **Hide other projects** leaves only the project in front, and follows you when you switch. The sections on top go too: a group is not a project.

While something is hidden the button is blue and the list ends with a line such as `9 hidden · 1 needs you · Show all`. **Show all**
brings everything back. The header's count and the badge always count every session, hidden here or not.

## Go there

- Click an agent-tab row: Pomade switches to that tab's project and focuses the tab.
- Click an unattended run: its terminal opens as a tab in its project, that of an analysis in the project you are in. A run whose terminal Runner did not
  report cannot be clicked; its tooltip says so.
- Click a crashed session: it resumes in a new tab.
- Click a project's header (`Switch to <project>`): the project comes to the front with the tab it last had
  in front.

**No agents running** shows when nothing runs.

## Sessions another app runs

An app that runs agents (Crew, for example) changes what you see of its own sessions:

- **Working for a group** — on top, a section per role, titled with the app's own word for several (for
  example "First mates"). A row has the app's icon, the group's name and how long ago it entered its state,
  then the state and how many of the sessions it started are working (`3 crewmates working`,
  `no crewmates working`). Click it to open the app's page for it; without one, its tab, or the session in
  Sessions of all projects, in the project in front. A line above **Limits** says when nothing opened.
- **Working on a task or in a project** — no row here, and not in the count or the badge, even when it
  Needs you: the app that runs it tells you. An unattended run keeps its row.

## Limits

Under the list, **Limits** shows what your Claude and Codex accounts have left of their subscriptions. Click the
title to fold or unfold the section (the app remembers this on this Mac). Beside it: when the limits were last
read, and a round-arrow button, **Read the limits now**. The app also reads them by itself every 5 minutes.

- A folded account says the share **left** and the time to its reset: `23% left · 3 d`. It is the longest limit,
  usually the week, unless a shorter one is nearly gone.
- Click an account to see each limit: its name (`5 h`, `Week`, `Fable`), a bar, the share **used** (`77% used`)
  and the time to its reset, or `not started`. The bar turns amber from 75% used and red from 90%. Hover a line
  for both shares, the exact reset time and, if at this pace you run out first, when.
- Instead of the plan, an unfolded account may say `last read …` or `could not read`. `unknown` means the
  numbers are more than 30 minutes old or were never read.

More on the same numbers: [Roster](roster.md#limits).

At the bottom, "Background: running" and the app's
version say the app's background part is up; "not answering" means the panel is waiting for it.
