---
doc: docs/KNOWLEDGE-GRAPH.md
audience: engineers, agents and users who bring a graph of their own or write into one
holds: the shape of a knowledge graph's files, what makes a folder one, what is handed in to be written and what is refused, and how the app writes
kind: reference
---

# The knowledge graph

What was learned in sessions, as pieces of knowledge (**signals**) linked to what they are about (**entities**) and to the sessions they come
from. It is a folder with two files, which a person, a script or the app may read. Code: `src/backend/analysis/graph/`.

The folder is `graphFolder` in the app's `settings.yaml`, else `Knowledge/02-Graphs/Test` in the workspace
([CONTRACTS "The knowledge graph's folder"](contracts/knowledge-graph.md#the-knowledge-graphs-folder)). To bring a graph of your own, make its files match this page and name its folder.

## The files

| File | Holds |
|---|---|
| `nodes.jsonl` | the signals and entities, one JSON object a line |
| `edges.jsonl` | the links between them, one JSON object a line |
| `graph.json` | `{"shape": 1}`: the version of this shape. The app writes it when it starts a graph. Without it the version is 1; a graph of a version the app does not know is refused |
| `.index/` | nothing of the graph: the lock (`merge.lock`) and, while a write goes on, its files (`pomade-write/`) |

Both `.jsonl` files are UTF-8. The app reads a blank line as nothing and any JSON spacing; it writes with a space after each comma and colon. Keys this page
does not name are taken and kept.

### Entities

```json
{"id": "quizlab", "class": "entity", "entity_type": "app", "name": "QuizLab", "aka": ["Quiz Laboratory"], "note": "a quiz app"}
{"id": "7b5c3451-0370-4bf9-b6fd-617d56545a78", "class": "entity", "entity_type": "session", "name": "Session 7b5c3451 (quizlab, 2026-12-20)", "agent": "claude", "source_pipeline": "pomade-agents", "date": "2026-12-20"}
```

| Key | |
|---|---|
| `id` | never changes; a new name changes `name`. No spaces. The app gives lower-case words joined by hyphens; a session's is the session's id |
| `entity_type` | a lower-case word. The app adds `persona`, `person`, `org`, `app`, `project`, `tool`, `concept`, `skill`, `place`, and `session` by itself |
| `name` | required |
| `aka`, `note` | optional: other names; one line on what it is |
| `agent`, `source_pipeline`, `date` | optional, on a session: who held it, what wrote it here, the day it began |

### Signals

```json
{"id": "sig-000123", "class": "signal", "signal_type": "decision", "value": "QuizLab reads every question aloud.", "confidence": "high", "recurrence": 2, "sources": ["7b5c3451-s01:s4", "0c073000-s02-002:s11"], "status": "active", "vault_ref": null, "said": "2026-12-20", "quote": "read them all aloud", "projects": ["quizlab"], "why": "Nora learns by ear.", "refused": ["a silent quiz: she would miss the questions"]}
```

| Key | |
|---|---|
| `id` | `sig-` and at least six digits, counted up |
| `signal_type` | a lower-case word. The app adds `preference`, `decision`, `correction`, `fact`, `insight`, `pattern`, `friction`, `idea`, `connection`, `technical`, `question`: what was still open when its session ended, and `remark`: what was said about how a session went |
| `value` | the knowledge, whole without its context |
| `confidence` | the app writes `high`, `med` or `low`; any text is taken |
| `recurrence` | how often it was found, from 1; a repeat adds one |
| `sources` | the finds it comes from, all of them: `<session>-s<piece>[-<run>]:<find>`. The session by the first 8 characters of its id, by 13 or all where 8 fit two sessions; the piece with two digits; the run, from the second, with three. Any text is taken |
| `status` | `active`; `superseded`: another signal replaced it; `disputed` |
| `vault_ref` | optional: a document that says it already |
| `note` | optional |
| `said` | optional: the day or time it was first said |
| `quote` | optional: the words it was first taken from |
| `projects` | optional: the entities (projects, apps) it holds for. An empty list: everywhere. Absent: not told |
| `why` | optional: the reason, as it was told |
| `refused` | optional: a list of what was turned down or replaced, each with its reason if one was told |
| `once` | optional: `true` when it was said for one occasion only. A rule that stands has no such key |

The app writes `why`, `refused` and `once` only where there is something to say; `null`, an empty list and `false` are read as absent.

### Links

```json
{"from": "sig-000123", "to": "quizlab", "rel": "about", "evidence": null}
```

| `rel` | From → to | |
|---|---|---|
| `about` | signal → entity | what it is about; every signal has at least one |
| `involves` | signal → entity | who or what else takes part |
| `extracted_from` | signal → session | where it comes from |
| `supersedes` | signal → signal | it replaces the other, whose `status` is then `superseded` |
| `contradicts`, `supports` | signal → signal | on `contradicts`, `"settled": "both_hold"`: the user looked at the two and said that both hold |
| any other, lower-case words joined by `_` | entity → entity | `uses`, `part_of`, `built_by`…; `evidence` is the id of the signal that tells of it |

- Both ends are nodes. No link leads from an entity to a signal.
- Every signal comes from somewhere: it has an `extracted_from`, or a `supersedes` when it was put together of others, whose sessions are then its own.
- `evidence` may name a signal that is gone, and a link may be there twice: neither is refused. The app adds neither.

**Nothing is taken out.** Knowledge that no longer holds is replaced by a new signal and stays as `superseded`. What the user marked as wrong stays as `disputed`; `active` is all the rest.

## Which folder is a graph

- **Empty or missing:** a new graph, made by the first thing written into it. Files whose names begin with a dot do not count. Outside the workspace, the folder around
  a missing one must be there.
- **Both files, matching this page:** that graph, as it is.
- **Anything else is refused** with the first thing wrong and how many more there are (`nodes.jsonl line 12: sig-000012 has no value. (and 3 more)`), and nothing in it is changed. So is a
  folder with other files and no graph, one with only one of the files, and one inside the app's own data.

The files are read again whenever they change. One that no longer matches after an edit by hand is refused until it is mended.

## What is handed in

A **hand-in** is one JSON object: what an agent found in sessions, and the verdicts on it.

```json
{
  "pieces": [{
    "session": {"id": "7b5c3451-0370-4bf9-b6fd-617d56545a78", "agent": "claude", "date": "2026-12-20", "project": "quizlab"},
    "piece": 1,
    "finds": [
      {"id": "s1", "type": "decision", "text": "QuizLab reads every question aloud.", "confidence": "high", "about": ["quizlab"], "involves": ["nora"],
       "said": "2026-12-20", "quote": "read them all aloud", "projects": ["quizlab"],
       "why": "Nora learns by ear.", "refused": ["a silent quiz: she would miss the questions"]},
      {"id": "s2", "type": "remark", "text": "Nora liked how short the session was.", "confidence": "high", "about": ["nora"]}
    ],
    "entities": [{"id": "nora", "name": "Nora", "type": "persona"}]
  }],
  "verdicts": [{"find": "7b5c3451-s01:s1", "verdict": "replaces", "target": "sig-000040"}],
  "entities": [],
  "links": [{"from": "nora", "to": "quizlab", "rel": "uses", "evidence": "7b5c3451-s01:s1"}]
}
```

| Part | Keys |
|---|---|
| `pieces[]` | `session` (`id`, `agent`, `date`, `project`?), `piece` from 1, `run`? from 1 (a later run over the same piece), `finds`, `entities`?. At most 500 finds in all |
| `finds[]` | `id` (`s1`), `type`, `text`, `confidence` (`high`, `med` or `medium`, `low`), `about` (at least one), `involves`?, `said`?, `quote`?, `projects`?, `why`?, `refused`?, `once`? (`true`, or left out), `vaultRef`?, `resembles`? (a signal or find another reader took it for). `text`, `quote`, `why` and each text of `refused` take 2000 characters |
| `verdicts[]` | `find`, `verdict`, `target`?, `reason`?, `about`? and `involves`? (in place of the find's), `supports`? (signals or finds it bears out) |
| `entities[]` | `id`, `name`, `type`, `note`?, `aka`?. One that nothing names is not added |
| `links[]` | `from`, `to`, `rel`, `evidence`: the find that tells of it |

A find is **named** as `sources` has it: `7b5c3451-s01:s1`. A target is the id of a signal or the name of another find handed in.

| Verdict | What becomes of the find |
|---|---|
| `new` | a signal of its own |
| `repeat` + `target` | one more source of the target: `recurrence`, `sources`, the link to the session; its `projects` join the target's where those were told. Its `why` and its `refused` are filled in, each where the target has none, and never take the place of one. A target said for one occasion (`once`) loses that mark when the find has none; a target without the mark gets none. The find's other words are not kept |
| `replaces` + `target` | a signal of its own; the target becomes `superseded` |
| `contradicts` + `target` | a signal of its own; both stay `active` |

- **No verdict means new,** and only what is not new needs one. But a find that is much like something known must be answered: the very same text, a likeness of 0.35 or more to a
  signal or to an earlier find handed in, or a `resembles`. `new` takes a `reason` then.
- **Wrong input is refused whole,** every problem at once, each with its place and what would mend it: an unknown key or entity (with the nearest there are), a new entity that is there
  already, a target that does not exist or is replaced already, verdicts that lead round in a ring.
- **An entity a piece brings** (`pieces[].entities`) may be in the graph by now, for another piece was handed in since. Then the graph's is taken, whatever name it was offered under: the one with its id, else the one of its type with its name, and the finds
  are linked to that. Only one in the hand-in's own `entities` is refused.
- **Handed in again, it changes nothing:** a find is known by its name among `sources`.

## What is like a find

`similar(pieces)` gives, for each find, up to 12 signals of the graph with a likeness from 0 to 1 and the entities both name; the signal with the very same text apart (`exact`);
finds of the same hand-in much like it; why it must be answered (`mustAnswer`); and the entities the finds name that nobody knows.

A signal that is `disputed` is in neither list. When it is like the find it is told apart, under `disputed`, and much like it makes the find one that must be answered: what the user
found wrong does not come in again unnoticed.

The search goes by the stems of the words of `text` and `value` (SQLite FTS5, BM25), raised by shared entities; `why` and `refused` do not count, so two decisions with one reason are not taken for one. It uses no embeddings. Its index is `graph-index.sqlite` in the app's machine-local state: made from the
graph, made again when it is of another one, damaged or gone.

## The user

The user is an entity like any other, of the type `persona`. [The skills](modules/analysis/skills.md) call them the Owner and give a new graph the entity `owner`; where a graph has another persona for the user, it stays the one that finds name.

## What the user says of it

- **Contradictions:** the pairs linked by `contradicts`, in either direction, of which both are `active`, but for those said both to hold. Settling one adds a `supersedes` from the signal that holds, and the other becomes `superseded`.
- **Both hold:** every `contradicts` between the two gets `"settled": "both_hold"`, and the pair is not listed any more; taken back, the key is gone. Neither signal changes. The link stays, so no later
  hand-in adds it anew, and a tool that does not know the key reads the graph as before.
- **Disputed:** an `active` signal becomes `disputed`, and `active` again when the mark is taken back. Nothing else of it changes.

## What the user sees of it

The app shows what was added or changed lately, as one list, by project or by session, searches by words and by topic, and shows one node with its neighbours
([CONTRACTS "Looking through the knowledge graph"](contracts/knowledge-graph.md#looking-through-the-knowledge-graph)). A key that is missing is shown as missing. The graph has no times: for what another tool wrote, the app goes by the session's day. The words' index for that is in memory only.
Beside the signals linked to one, those that share a topic with it and are alike by their words, those of the reason and of what was refused too, count as its neighbours: in most graphs few signals are linked to each other.

## How the app writes

- **One writer.** It holds a `flock` on `.index/merge.lock`, as other tools that write such a graph must, waits up to 15 seconds for another holder and then gives up, saying who holds it. macOS only.
- **Both files or neither.** The new files are made aside, a note says what is coming, and both are put in place. A write that was killed in between is finished by the next read of the app.
  Another reader may meanwhile see new signals without their links, never a link without its node.
- **Every line it does not touch stays byte for byte.** New lines are added at the end; a line changes only when its signal is repeated, replaced or disputed, and a link's only when the user says that both sides of a contradiction hold, or takes that back.
- **An edit made meanwhile by hand is not written over:** the write starts from the new files.

**What the app does not keep up.** Any other file in the folder is left as it is. So with the app's writes these fall behind:

- a list of the entities beside the graph (`entity-registry.md`): the entities are in `nodes.jsonl`;
- views made from the graph (`graph-view.html`) and other tools' indexes and notes in `.index/`;
- ledgers of corrections (`fold-ledger.jsonl`, `alias-map.jsonl`, `pair-decisions.jsonl`): the app neither writes nor reads them;
- backups (`*.bak`): it makes none.
