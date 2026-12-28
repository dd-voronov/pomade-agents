---
doc: docs/contracts/knowledge-graph.md
audience: engineers
holds: the graph's folder and its setting, `graph.*` — what was added lately, search, one node — and the graph as a map
kind: reference
---

# The knowledge graph

Served by the backend; every method with its params and its answer, in one table: [published API](published-api.md).

## The knowledge graph's folder

Where the knowledge graph is (`src/shared/graph-settings.ts`). The graph's files and what is written into them: [the knowledge graph](../KNOWLEDGE-GRAPH.md).

```ts
type GraphSettings = {
  off: string | null;                          // why the folder cannot be changed now
  folder: { path: string; shown: string } | null;   // absolute; workspace-relative, from ~, or absolute. null: settings.yaml names none that can be used
  usual: boolean;                              // none is named: Knowledge/02-Graphs/Test
  state: "ready" | "new" | "refused";          // new: no graph yet, the first thing written starts it
  problem: string | null;                      // why it is refused
  signals: number; entities: number; links: number;  // 0 when refused; entities: sessions included
};
type SetGraphFolderResult = { ok: true; settings: GraphSettings } | { ok: false; reason: string };
```

- **`settings.graph`** — reads the graph's files again when they changed. Nothing in the folder is changed, unless a write of the app's own was cut short there: that one is finished.
- **`settings.setGraphFolder`** — `folder` is absolute, from `~`, or workspace-relative; `null` takes the key out of the file. The folder is checked first ("Which folder is a graph"
  there); a refusal writes nothing. No graph is moved or copied, and no folder is made.
- `invalid-params` for a malformed call, `not-ready` with `off`'s words, `io-error` when the file cannot be written.
- **Change notice:** `graph.changed` ("Looking through the knowledge graph" below), also when the settings name another folder.

## Looking through the knowledge graph

What was added lately, what is known of something, and one node with its neighbours (`src/shared/graph-page.ts`, which has every shape). Nothing in the folder is
changed by it, but for a write of the app's own that was cut short there.

```ts
type GraphSeen = {                             // in every answer: the graph it is about
  folder: { path: string; shown: string } | null; state: "ready" | "new" | "refused"; problem: string | null;
  signals: number; entities: number; links: number;
};
type SignalRow = {
  id: string; type: string; text: string; status: string;   // active, superseded (replaced), disputed (marked as wrong)
  quote: string | null;
  why: string | null; refused: string[]; once: boolean;     // the reason; what was turned down; said for one occasion only
  date: string | null; dateFrom: "said" | "session" | null; // its own, else the day its session began
  projects: { id: string; name: string; inGraph: boolean }[] | null;  // []: everywhere; null: not known; not in the graph: the name Pomade shows, else the id
  projectsFrom: "signal" | "session" | "about" | null;      // about: a project or an app it is about
  session: { id: string; name: string; date: string | null; agent: string | null; inApp: boolean } | null;  // the first; inApp: it can be opened
  sessionCount: number;
  topics: { id: string; name: string; type: string }[];     // what it is about, then what else takes part
  contradicts: boolean;                                     // a contradiction with another signal is open
};
```

| Method | Params → answer, beside `GraphSeen` |
|---|---|
| `graph.lately` | `{ by?, group?, orphans?, after?, limit? }` → `{ by, total, topics, topicsTotal, next, startedOver, databaseProblem }` and, as `by` says, one of the three below |
| … without `by` | `by: null, pieces`: one list of the signals added or changed last. `limit` 50, at most 200. `group`: only those of one group of `by: "project"`. Each is a `SignalRow` with `outcome` and `change` |
| … `by: "project"` | `projects`: of each `project` (`{ id, name }`, `"everywhere"`, or `null`: not known), `group` (what the parameter `group` takes), its newest 20 `pieces`, as above, and `more`. `limit` 10 groups, at most 50 |
| … `by: "session"` | `sessions`: of each `session`, `addedAt`, at most 100 `signals` in the order they came in, each a `SignalRow` with `outcome`, and `more`. `limit` 10, at most 50 |
| `graph.search` | `{ text?, topic?, session?, sessionName?, outcome?, project?, types?, from?, to?, undated?, replaced?, disputed?, orphans?, order?, by?, after?, limit? }` → `{ topic, topics, topicsTotal, sessions, sessionsTotal, items, total, groups, leftOut, choices, databaseProblem, next, startedOver }`. `limit` 50, at most 200. An item is a `SignalRow` with `outcome`, `change`, `matches` (ranges in `text` and `quote`) and `group` |
| `graph.node` | `{ id, limit? }` → `{ node, neighbours, databaseProblem }`. `limit` 12 of each group, at most 50 |

- **Missing is `null`:** a quote, a reason, a date, a project; a node that is gone; the signal a link names (`evidence: { id, there: false }`). A graph that is new or refused gives empty lists.
- **A session's day** is its node's `date`, else when the app knows it began, else the day at the end of its name, `(quizlab, 2026-12-20)`.
- **`outcome`:** what became of the find: `{ verdict: "new" \| "repeat" \| "replaces" \| "contradicts", target }`, `null` when the app's database does not know it.
- **`change`:** the last thing known to have happened to a signal, `{ what, at, atFrom, session, by }`. `what`: `added`; `repeated`, another find added its proof; `replaced`, `by` another signal; `marked` as wrong by
  the user. `session`: whose find did it, `null` for a mark; it need not be the row's `session`, the first one. `outcome` is that of the same find.
- **When it was:** `atFrom: "app"`: `at` is the time the app wrote it. A graph holds no times, so of what the app did not write itself only the session's day is known: `atFrom: "session"`, a day, and the change was made
  then or later. Neither: both `null`. Not told as a change, for nobody knows when it was: the settling of a contradiction, and that both sides hold. A mark that was taken back leaves no trace.
- **Lately:** newest first by these times, a day before its hours; what has none comes last. Of the same time, what stands later in the file comes first. By project, a signal is in the group of each project it holds for, and
  the groups go by their newest one. By session, a session goes by when the app added its finds, else by its day.
- **`text`:** every word must match, in the text, the reason, what was refused, the quote or the names of the topics, by its stem; the last one also as the beginning of a word. No sign has a meaning. The id of a signal gives that signal,
  whatever its status and the filters below. The id, name or other name of a topic gives all its signals first and is told in `topic`; `topics` are up to 8 that may be meant, a person as any other, each with how many `signals` it has beside the disputed ones.
- **`topic`:** only what is linked to that entity; a session's id: what comes from it.
- **`session`, `sessionName`:** only what comes from the session of that id; from any session with that text in its name, the one rows show, case ignored. That is also what a session only repeated, added proof to, and what
  was put together of signals from it. With both, both hold. `sessions` names those meant: `{ id, name, date, agent, inApp, signals }`, the newest first, at most 20, `sessionsTotal` in all; `signals`: how many come from it,
  replaced ones too and disputed ones not, whatever else is asked for. None meant: an empty answer. A session is found when the graph has it, also when the app does not know it.
- **`outcome`** (`new`, `repeat`, `replaces`, `contradicts`): only signals of which a find had that verdict: with `session` or `sessionName` a find of those sessions, else of any. It need not be the row's `outcome`, which is
  that of the last change. These are the numbers of the Merge step of a session: finds, so several that repeat one signal are one row, and a signal replaced or disputed since is in `leftOut` until it is asked for. Without the app's database nothing is found.
- **A session read once more** gives what its last reading found, the one `analysis.results` tells as `shown`; what only an earlier one found is left out by `session`, `sessionName` and `outcome`, and still found by `topic`.
  A reading that wrote into another graph does not take the place of the one before it here.
- **All of them together:** each param narrows what the others leave, `text` too. The id of a signal in `text` finds it only within the sessions and the outcome asked for.
- **Filters:** `project` an id as rows and `choices` have it, `types`, `from` and `to` (days, both included), `undated`: only those without a date. Replaced and disputed signals only with `replaced` and `disputed`, and with `disputed: "only"` no others. One that was replaced and then marked as wrong counts as disputed here; `leftOut` counts those left out, and
  with a period those without a date.
- **`orphans`:** only what is linked to nothing: signals with no link but to sessions they come from (every signal of a graph is `about` something, so such a one is about its own session), and
  entities with no link at all, sessions left out. The entities are the `topics` of the answer, `topicsTotal` of them; they come first, over as many pages as it takes. A `text` is looked for in their names. An entity has no
  project, type or date, so with `project`, `types`, `from`, `to`, `undated`, `disputed: "only"`, `topic`, `session`, `sessionName`, `outcome` or `group` only signals are found.
- **Order of a search:** the topic the text names, then the best match, then the newest: by `date`, or with `order: "changed"` by `change`, as lately.
- **A search in groups:** with `by` (`project`, `session`) the items of a group stand together and the group with the first result comes first; the pages go through the items. `groups` tells those of this page:
  `{ group, session, project, items }`, `items` on all pages. By session, that is the row's `session`, the first one, which with `session` may be another than the one asked for. A signal that holds for several projects is in each; `total` counts it once.
- **Pages:** `next` is passed as `after`. When the list is another one by then, its first page comes again with `startedOver`.
- **A signal's neighbours:** `linked` (signals: `replaces`, `contradicts`, `replaced`, `supports`, `supported`; `bothHold`), `topics` (`rels`), and `alike`: signals that hold and share a topic, the most alike
  first, with `likeness` (0 to 1) and the topics `shared`. **An entity's:** `topics` and `latest`, its newest signals that hold; how many it has is `node.signals`, and `node.types` by type without the disputed ones. Each group says in `more` how many there was
  no room for. `links`: every link among them all, once.
- **The app's database** gives outcomes, `addedAt` and `mark` (the user's note). While it cannot be used they are `null`, and `databaseProblem` says why.
- **Change notice — `graph.changed`** `{ epoch, revision }`: the graph's files changed, by the app or any other program, or the settings name another folder. What the database gives changes with `analysis.changed`.
- **Errors:** `invalid-params`, also for an `after` that is no `next`.

## The map of the graph

The whole graph as areas, dots and links (`src/shared/graph-map.ts`, which has every shape, the columns of the rows and the guards; how places are found and
kept: [the map](../modules/analysis/map.md)). The backend holds the map, a page asks for what comes into view.

| Method | Params → answer |
|---|---|
| `graph.map` | → `GraphSeen` and `{ map, numbers, kinds, rels, areas, bounds, ties, user, orphans, tooLarge, hidden, hiddenKinds, pieces, settings }`. `map`: the mark; `null` when the graph has no pieces or is refused |
| `graph.mapTiles` | `{ map, level, tiles }`: `level` 0 to 6, at most 64 `[x, y]` → `{ tiles }`: the dots of each as rows, each with the dot of the level above it goes into |
| `graph.mapTopics` | `{ map, areas }`: at most 128 → `{ topics }`: of each area the things that stand in it, the most linked first |
| `graph.mapLinks` | `{ map, x0, y0, x1, y1 }` → `{ links, more, sessions }`: the links of the pieces near by, at most 5,000, and the sessions there |
| `graph.mapAround` | `{ map, id }` or `{ map, node }` → `{ around }`: what is linked to a node, and what is linked to that. A thing with 50 pieces or more is not gone through |
| `graph.mapNames` · `mapPlaces` | `{ map, nodes }`: at most 500 · 20,000 numbers → `{ names }` · `{ places }` |
| `graph.mapSpots` | `{ map, ids }`: at most 200, such as what `graph.search` found → `{ spots }`: the number, place and area of each, whether it is an orphan, and what hides it |
| `graph.mapCard` | `{ map, id }`, `{ map, node }` or `{ map, area }` → `{ card }`: of a thing, a piece or *General* |
| `graph.mapLink` | `{ map, link }` → `{ link }`: its two ends, the session and day it is from, which piece told it, why |
| `graph.mapTie` | `{ map, a, b }`: two areas, or `a: "user"` → `{ tie }`: how many pieces they share, and the newest |
| `settings.graphMap` | → `{ off, problem, look, hidden, hiddenKinds, user, orphans }` |
| `settings.setGraphMap` | `{ look?, hide?, show?, hideKinds?, showKinds?, user?, orphans? }` → the settings after |

- **`look`** is `auto` until one is picked, `night` or `ink`. It is what is set, not what is drawn: a page draws `auto` as night sky in a dark theme and as ink on paper in a light one.
- **The mark** stands for the graph, what is hidden and the day. Everything asked with another mark than that of the map held is answered `{ stale: true }`; then `graph.map` is asked again. The same mark is the same map to the last digit,
  also after a restart. An older map answers until a newer one was asked for.
- **Numbers:** rows name nodes by number. While `numbers` stays the same, so does the number of every node.
- **Rows** are one text: Float32, little-endian, base64 (`rowsIn`, `rowsText`).
- **Areas** are things with 30 pieces or more (0.2% of all if that is more), fewer when much is hidden, 8 at the least; never sessions or people. `linked` counts the pieces that belong to one, `standing` those that stand in it. What belongs to no
  area is in *General*, the last one, whose `node`, `id` and `kind` are `null`.
- **Hidden** are single nodes, by id, and whole kinds, for later things too. A node hidden by its kind is shown by showing the kind. The user's own node has a switch of its own (`user`); naming it in `hide` or `show` sets that.
- **`tooLarge`:** the largest thing that is linked to a third of the pieces or more, from 100 pieces on. The page may offer to hide it.
- **Change notice — `graphMap.changed`** `{ epoch, revision }`: these settings changed, through the app or by hand in the file. The map changes with `graph.changed` too.
- **Errors:** `invalid-params`; `not-ready` — the settings cannot be written now; `io-error`.
