---
doc: docs/user-guide/numbers.md
audience: users
holds: the Numbers page — what sessions cost and took, by week, project, model, agent and tool
kind: reference
---

# Numbers

**Sessions › Numbers** shows what your sessions cost and took: this week, last week, 30 days or all, beside the time before. In a project's
tab it is about that project; in the Workspace's tab, about all of them.

- **Four totals:** cost, how long the agents worked, your effort (messages and words you typed), sessions. Click one to see it in the bars.
- **The bars,** a week each, are split by project, in a project's tab by [kind](sessions.md#kinds). Point at a week, or go along the weeks with the
  arrow keys, for its numbers. **Show as a table** has them all. The weeks outside the chosen time are paler.
- **The ten most expensive sessions** say what stands out in them: sub-agents, an expensive model, long tests, a context that was full often, more
  messages of yours than usual. A click opens the session.
- **By model, By agent, By tool** open on demand.

**Tokens** are two numbers, `1.2M (884M)`: first the new ones, what you and the agent added to the conversation, then in brackets those read from the cache.
The cache gives the agent the whole conversation again on each turn, at a small part of the price. Without brackets, nothing was read from it.

Cost is an estimate. Every session counts, so the sum is above that of the Table, which leaves out Done–skip/Failed; the last line of the page says by how
much. "N sessions not counted yet": their cost is in already, their work time and your messages follow. A session that still runs can be up
to an hour behind in these two.
