---
doc: docs/modules/analysis/ui.md
audience: engineers
holds: the UI of the analysis — its pages and folders, the shared parts, the hooks that read the API, how one page opens something on another, the rows of Runs, the Graph's search and its keys, how the parts are tested
kind: reference
---

# The UI of the analysis

Every page has a folder of its own under `src/ui/analysis/` and stands on shared parts. A page imports from `parts/`, `data/` and `src/ui/core/`,
never from another page's folder. Several places still say "Not built yet" (`parts/NotBuilt.tsx`).

## Pages

| Folder | Component | Where | Scope |
|---|---|---|---|
| `suggestions/` | `SuggestionsPage` | `analysis/suggestions` | every project |
| `graph/` | `GraphPage` | `analysis/graph`, `analysis/graph/<node id>`, with or without search keys | every project |
| `graph-map/` | `GraphMap` | `analysis/graph`, when **Map** is on | every project |
| `runs/` | `RunsPage` | `analysis/runs` | every project |
| `numbers/` | `NumbersPage` | `numbers`, in the Sessions area | the tab's project; every project in the Workspace project's tab |
| `results/` | `SessionResults` | the session's detail panel; `sessions/<id>/results` has it open | one session |
| `settings/` | `AnalysisSettings` | the app's Settings page | the workspace |

A page takes `PageProps` (`core/page.ts`): `host`, `route`, `navigate`. `analysisPageOf(route)` gives its `target`, or null. The bar above, its areas and
pages are the frame's ([app shell](../core/app-shell.md#surfaces-and-routing)).

## A page's look: `parts/`

| Part | Use |
|---|---|
| `Page`, `PageHead`, `PageToolbar`, `PageBody` | The page's column. `PageHead`: title, `scope` (`ALL_PROJECTS`, or `useScopeName(host)`), its children at the right end. `PageToolbar`: the row of filters. `PageBody scroll`: the part that scrolls. `Page` is the container `page`, for width queries |
| `PageTitle` | The title and scope alone, for a head with a grid of its own; `large` puts the scope under a bigger title |
| `States` | The row of states with their numbers, one always on. It measures its room and becomes one button with a menu. `bad` makes a number red |
| `ProjectFilter` | One project or all (`null`) |
| `ScheduleField` | When something repeats: its words open the editor, a single time is typed in place. `onChange` gets only a schedule that holds, 600 ms after the last change or at once when the editor closes. `schedule: null` is one the editor has no controls for: only its `words` show |
| `Unanswered` | What stands where an answer should be: loading, no backend, or the backend's reason. `refusalOf(err, unchanged)` is the text of a toast when a change failed |
| `Steps` | "How it was analyzed" of a session or a document. `steps-model.ts`: the reading a stream is at a step of, else the one whose finds hold (`shown`); the merge's numbers are finds and add up to those the review kept; who did a step is its skill's version and, if known, the model. Of a session's reading that holds, the merge's numbers open the Graph (`apart`: in its own tab) and the language finds open in `LanguagePopup` |
| `MarkedItem`, `useWrong` (`Wrong.tsx`) | The mark "wrong": the flag, the field, the note with Undo, and the focus that stays among them. `useWrong` gives the parts to a place with a layout of its own |
| `LanguageItem` | A find in the user's language; `copies` adds the icon (`CopyFind`) that copies the better words, or what is said of a style or a structure; `words.ts` compares their words with the better ones |
| `GroundsText` | Under a piece's text: why, what was refused, a line each, and whether it was said for one occasion only. Nothing where none was told |
| `LanguagePopup` | The language finds of one session over the page: to read, mark and copy |
| `OpenLead` | **Open**: a tab on the session of the agent that works on something |
| `item.ts` | What an item of the list says: `isRunning` (also between two steps, `goesOn`), `onlyFactsFailed`, `gaveText` |
| `problem.ts` | The backend's reasons as sentences to the user: `refusalOf`, `reasonText`, `whyText` |
| `Tokens` | Tokens spent, everywhere they are shown: the new ones and, in brackets and paler, those read from the cache, `1.2M (884M)`, with a tooltip that says what the two are. It never breaks over two lines |
| `format.ts` | `numberText`, `countText` ("1 session"), `tokensText` (12K), `tokenPair` and `spentText` (tokens spent, for `Tokens` and for plain text), `newTokens`, `costText` (~$0.42), `durationText`, `dayText`, `clockOf`, `dayInWeek`, `comingText` ("Today, 14:10") |

From `core/`: `Button` (`kind`: none, `primary`, `danger`), `FilterButton` with `FilterMenu`, `Popup`, `Menu`, `Switch`, `StatePage`, `useToast` with `Toast` (Undo), the icons.
`Popup` hears its keys on the window: Esc closes it and Tab stays within it wherever the focus is, also after the focused control turned itself off.
A field inside it that closes on Esc stops the event, and the box stays.

## Reading the API: `data/`

Each hook asks through the broker, checks the answer with its guard (`src/shared/analysis-answers.ts`) and asks again on its events. Nothing is polled.

| File | Reads | Changes |
|---|---|---|
| `useSuggestions.ts` | `useSuggestions`, `useSuggestion(id)` | `useSuggestionSteps`: `accept`, `refuse`, `apply`, `takeBack`, `forAgent` |
| `useContradictions.ts` | `useContradictions` | its `settle` |
| `useGraph.ts` | `useGraphLately`, `useGraphSearch` (pages), `useGraphNode` | |
| `useRuns.ts` | `useRuns(params)`, `useDocuments` | `useRunSteps`: `runNow`, `ask`, `retry`, `again`, `addDocument`, `setDocument` |
| `useResults.ts` | `useResults(source)` | |
| `useLeads.ts` | `useLeads`: [the agents that lead runs](leads.md) | `open`, `stop`, with their toasts |
| `useMarking.ts` | | the mark "wrong" on a find or a piece, with its toasts and Undo |
| `useAnalyze.ts` | | `runAll`, `analyze(sources, how)`, with their toasts |
| `useSchedule.ts` | `useSchedule` | its `set`, which shows at once and goes back when refused |
| `useAnalysisSettings.ts` | `useGraphFolder`, `useLanguageSettings` | `setFolder`, `setProject` |
| `useNumbers.ts` | `useNumbers(period, project)` | |
| `useDecisions.ts` | the number beside Suggestions: suggestions to decide and open contradictions | |

- **An `Answer`** (`core/useAnswer.ts`) has `value` (null until the first one), `current` (false while the value belongs to the question before), `problem`
  (why there is no answer; a value read earlier stays) and `refresh`. A backend that is away is asked again every second, one that refuses every 10 s.
- **Pages of the graph** have `pages`, `more` (null on the last page) and `loading`. An event reads again as many pages as are shown.
- **`null` as the question** asks nothing: for a closed part.
- **A change** rejects with the backend's reason; the page tells it in a toast. What the backend said last shows again at once, also while it is away.
  What it shows meanwhile lies over every answer until one that was asked for after the call: a change may be told of before it is whole.
- **An analysis** is asked for first and started second. The wish is then kept when no agent can start or the start fails halfway.

## Opening something on another page

One way for every page: `const open = useOpenTarget()` (`core/open-target.ts`), then `open(target)`.

| Target | Opens |
|---|---|
| `{ kind: "session", id }` | the session in Sessions |
| `{ kind: "session", id, results: true }` | the same with its results open |
| `{ kind: "sessions", preset, project }` | the list of Sessions with the Agent or Started by filter on, of a project, of none or of all |
| `{ kind: "piece", id }` | a node of the graph: a piece, a topic or a session |
| `{ kind: "graph", session, outcome? }` | the Graph's list of what came from a session, and of that only what became new, a repeat and so on; with `apart: true` in the keyed tab **Agents · Graph** |
| `{ kind: "suggestion", id }` | the suggestion on its page |
| `{ kind: "page", page }` | a page of the Analysis |
| `{ kind: "settings" }` | the app's Settings |

A page never builds such a route itself, for the tab may be the wrong one. The pages of the Analysis show every project, and Sessions lists what is chosen
beside its title. So a link to a session, or to a list of them, that this list does not show opens in the app's tab **Agents · All projects**
(`OpenTargets.tsx`, `sessions-project.ts`). No link changes the project in front. A target in the same tab leaves [a way back](../core/app-shell.md#the-way-back).
A session the app does not know, and a tab that does not open, are told in a toast. The page that is opened reads its target from the route, so a reload keeps it.

## Suggestions: `suggestions/`

`useMoves.ts` lays the steps on their way over the answer and sends them one after another, so a step and its Undo never cross. `model.ts` has the
order and the texts; `Optimize.tsx` is the head: while an agent works, its state with **Open**, and **Stop** in the place of Run optimization; else its news line (`newsText`) says how many sessions are new, how many wait for the analysis to read them, and what the last run gave when that was no suggestion; `Card.tsx`, `ToApply.tsx` and `Contradiction.tsx` the lists. A route's target is taken once: it sets the state,
clears a filter that hides it, opens the card and scrolls to it. Choosing another state goes back to the plain route. *Apply all* applies one by one, each for itself.

## Runs: `runs/`

`RunsPage` asks `analysis.list` with `kinds: [session, document]` and filters and counts itself. `runs-model.ts` has the rows and their words.
A click anywhere on a row that has steps folds or unfolds them, as its chevron does; the row's buttons keep their own action, and a pointer dragged over the row
selects words and folds nothing. A session's name is the link to its results; a document's name opens its row.
A row that an agent works on has **Open** in the place of Analyze (`leadOfRow`): the sources its run took, and before there is a run those it was started for. While the app's own agent works, **Stop** stands in the place of
Run now, and the line of the last run has **Open** too. How the last one ended badly is on the rows it had (`badEndOf`) and in a line above the list, until another run.
`DocumentDetails` shows what a document gave, in its row. `useKeptFocus` keeps the focus with a row that changes its group.

## Graph: `graph/`

`graph-model.ts` has the params, the words and what stands in the picture; `search-keys.ts` reads the keys out of the search; `look.ts` has what is kept, and the
walk; `GraphList`, `GraphToolbar`, `SearchField`, `NodePanel` and `Picture` draw them. The open node is the route `analysis/graph/<id>`. A walk is remembered only
while its last node is the open one. The list that shows is the last complete answer; it reads on only while its own rows are on the screen.

**Keys in the search** are `session-name:`, `session-id:` and `outcome:`, among plain words. One that is written out becomes a chip (`Look.keys`), and the chips
stand in the route: `analysis/graph?session-id=<id>&outcome=new`.

- One session or one name, and one outcome, at a time: another takes its place. Quotes hold a name with spaces together.
- A name searches while it is typed; an id only when it is whole or the typing is over.
- A route with other keys than the page has is a link: it brings a list of its own, with no filter, no grouping and no words. A route without keys leaves the
  search as it was, and the list writes its keys into the route. Words and filters are kept in memory only.
- The list's head names the sessions the answer tells of (`sessions`). Pieces marked as wrong are left out, and with a key on, a line says how many; **Show
  them** turns **Wrong** on.
- The field's menu offers the keys, the outcomes and sessions of the graph, which it asks for by itself: the latest from `graph.lately`, those with a name from
  `graph.search`. A `session-id:` typed in part is matched among the latest only. In a field with something in it the keys show for 3 seconds after a click, and
  as long as the pointer or the arrows are on them.

## The map: `graph-map/`

A chunk of its own, loaded when **Map** is opened. How the backend lays the map out is in [the map](map.md).

- `GraphMap` is the page: the row above, the cards, the hint, the legend. `drawing/` draws in WebGL2 without React.
- `MapView` owns the canvas, the camera and the glide from one map to the next; `Loader` asks for tiles, topics, links and texts as they come into view;
  `Painter` draws; `Wording` places the names. Nothing is drawn while nothing moves, and leaving the page frees the graphics memory.
- The shaders repeat the sums of `dots.ts`: change both together.
- `useGraphMap` (`data/`) keeps the old map until the new one is there. An answer `{ stale: true }` means the backend has another map: `graph.map` is asked
  again. A map that no longer fits the settings is not drawn, so several switches in a row give one new map.
- `kept.ts` holds the place and the chosen node between visits. `parts/map-looks.ts` holds the colors, which Settings uses too.
- Tests ask the canvas, not its pixels: `canvas.mapView.state`, `whereIs(id)`, `hitAt(point)`.

## A session's results: `results/`

`SessionResults` is a part of the detail panel. Closed it asks `analysis.glance` only; `analysis.results` is asked when it opens. `results-model.ts` holds every
sentence and rule; the panel and the menu of a row share `offerOf`. `Groups` shows what was found: the finds are those of the reading in `shown`. More than 5
pieces show as the first 4 and **Open full list in a new tab**, the Graph by this session.

## Settings › Analysis: `settings/`

`AnalysisSettings` has the switch, the schedule, the sessions per run, the agents at a time and the model of each step (`MODEL_ROWS`); `GraphFolder`, `MapLook` and `LanguageField` the other parts; `settings-model.ts` the words.
`setFolder` resolves `{ ok, settings | reason }`; `setProject({ project: id | ids, on })` changes all of them or none.

## Numbers: `numbers/`

`NumbersPage` keeps the period and the measure; `Weeks` draws the bars and their table, `Tables` the projects and the splits, `Expensive` the ten
sessions. `numbers-model.ts` has every text and the axis as pure functions. `slots.ts` gives the projects their colors and keeps them in localStorage
(`pomade-agents.numbers.colors`): six for projects, one for the Workspace, gray for the rest together. While `current` is false the page shows the answer
before, with the words of its own period. `e2e/analysis-numbers-page.spec.ts` answers in the backend's place at a fixed time; one test runs over the built backend.

## Tests

`e2e/analysis-parts.spec.ts` runs the shared parts on a page of their own (`e2e/parts/`), over a host that is a stub: a part can be tried in states no page
has yet. `analysis-frame.spec.ts` covers the bar, the routes, the number and Live now's button; `graph-keys.spec.ts` the Graph's search keys;
`graph-search-by-session.spec.ts` the search by session and outcome over the built backend; `links-between-pages.spec.ts` the links, the way back and the tabs; `analysis-schedule.spec.ts` the schedule from Settings to Runner's job file.
That the guards take what the built backend answers is checked in `analysis-starting`, `analysis-language` and `graph-page`. Unit tests stand beside the models.
