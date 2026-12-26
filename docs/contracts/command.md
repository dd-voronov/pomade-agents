---
doc: docs/contracts/command.md
audience: engineers
holds: the `pomade-agents` command — its calls, options, output and exit statuses — and the skill that comes with it
kind: reference
---

# Command

`pomade-agents` (manifest `commands`; ARCHITECTURE §7), source `src/command/` — `main.ts` (the entry:
the kit's `connectSocket` as role `command`, `resolveWorkspace`), `cli.ts` (arguments, sub-commands,
failures), `session-text.ts` (the text form); built by `vite.command.config.ts` into
`dist/cli/pomade-agents.mjs`, one self-contained module. Pomade's shim runs it (HOST-API §2
"Commands"). It reads no file of the app's: every answer is the backend's, through the broker (`apps.call` to
the app itself).

```
pomade-agents show [--session <id>] [--json]
pomade-agents analysis facts --session <id> [--json]
pomade-agents analysis text --session <id> [--stream <stream>] [--from <line>] [--piece <n>] [--lines <a>-<b>] [--json]
pomade-agents analysis start [--limit <n>|all] [--stream <s>]… [--session <id>]… [--document <name>]… [--project <id>]… [--set <k>=<v>]… [--model <model>|<step>=<model>]… [--agents <n>]
pomade-agents analysis next --run <n> [--wait <seconds>] · end --run <n>
pomade-agents analysis work --id <n> [--out <folder>]                                   folder and path: inside /tmp/pomade-analysis/ only
pomade-agents analysis hand-in --work <n> [--file <path>] [--skill <version>] · fail --work <n>… --reason <text>
pomade-agents analysis list [--state <state>]… [--limit <n>] · results --session|--document|--project <id>
pomade-agents analysis run [--for sessions|work] [--session <id>]… [--limit <n>|all] [--again] [--aim <aim>] [--agent <id>] · leads · stop --lead <id>
pomade-agents analysis schedule [--for sessions|work] [--on|--off] [--limit <n>|all] [--aim <aim>] [--model <model>|<step>=<model>]… [--agents <n>]
    [--every <n>m|<n>h[@<from>-<to>] | --daily <times> | --weekly <days>@<times> | --monthly <days>@<times>] [--only weekdays|weekends]
pomade-agents analysis ask|again|retry --session <id>… [--stream <s>]…
pomade-agents analysis mark --find <n>|--language-find <n>|--signal <id> [--note <text>] [--undo]
pomade-agents analysis language [--type <type>]… [--from <day>] [--to <day>] [--project <id>] [--situation <words>] [--habit <h>] [--language <l>] [--kind <k>] [--session <id>|--document <name>] [--reading <n>] [--wrong] [--limit <n>]
pomade-agents analysis documents · add-document --file <path> · about-document --document <name>  (both: [--for <text>] [--situation <text>])
pomade-agents analysis contradictions · settle --holds <signal> --gives <signal> · settle --both <signal> --both <signal> [--undo] · job [--write]
pomade-agents analysis suggestions [--state <state>]… [--project <id> | --everywhere] [--session <id>] [--limit <n>] · suggestion --id <n>
pomade-agents analysis notes [--state <state>]… [--project <id> | --everywhere] [--limit <n>]
pomade-agents analysis accept --id <n> [--text <text>] · refuse --id <n> [--reason <text>] [--in-docs] · apply --id <n> · take-back --id <n>
pomade-agents analysis to-apply --project <id> | --everywhere
pomade-agents graph lately [--by session|project | --group <group>] [--orphans] [--limit <n>] [--after <mark>] · show <id> [--limit <n>]
pomade-agents graph search [<words>] [--topic <id>] [--session <id>] [--session-name <part>] [--outcome new|repeat|replaces|contradicts] [--project <id>] [--type <type>]… [--from <day>] [--to <day>] [--replaced] [--disputed] [--orphans] [--limit <n>] [--after <mark>]
pomade-agents --help · pomade-agents <command> --help
```

- **Target:** `--session <id>` (or `--session=<id>`) → `sessions.get`; otherwise the tab in
  `POMADE_TAB_ID` → `sessions.ofTab`. Without either, it fails before connecting.
- **`--json`:** the `Session` (["Sessions"](sessions.md#sessions)) — exactly what `sessions.get` answers in
  `session` — as one JSON document (2-space indent, a trailing newline) on stdout.
- **Text:** the name (`Unnamed session` when none), then `label  value` lines — status and note,
  whether it is a work session, live state and since when, agent · provider · model effort, project(s) by name and id (from
  `project.list`; the Workspace when none), start folder, branch, start and last activity, first and
  last message and last answer (one line, at most 100 characters), tokens, ~$ cost, context, Runner
  job, transcript (and that it is gone, when only the app's copy is left), id. Times in UTC; no colour or escape sequence. A line whose value is unknown is
  left out. For people: its layout is not a contract.
- **`analysis`:** `--json` prints the answer of `analysis.facts` or `analysis.text` (["Analysis"](analysis.md#analysis)), with only the piece `--piece` names and only the entries that begin on the transcript's lines `--lines` names. Without it, the facts as
  `label  value` lines (not a contract), or the text: `# session …`, then per piece `### piece <n> of <m> · lines <a>–<b> · about <t> tokens[ · read before]`
  and its text. The backend has 60 s.
- **`graph`:** each prints the method's answer (["Looking through the knowledge graph"](knowledge-graph.md#looking-through-the-knowledge-graph)) as one JSON document.
- **`analysis`, the runs:** each prints the method's answer (["Analysis runs"](analysis.md#analysis-runs) to ["Suggestions"](analysis.md#suggestions)) as one JSON document; only `job` prints the job, or where it was written, and `to-apply` the text of `analysis.forAgent`. `work --out` writes `work.json`
  and the texts into the folder and prints their names. `hand-in` reads the result from the file or standard input. `start` names the agent's session (`CLAUDE_CODE_SESSION_ID`,
  `CODEX_THREAD_ID`), else its tab. `schedule` without a change prints `analysis.schedule`, else it sets, `sessions` unless `--for` says otherwise. `next` prints what a leader needs, on one line: `{ then, assignments?: { works: <number>[], step, model, task }[], out?: { works, step, minutes }[] }`. It asks again by itself on `again`, and on `wait` until `--wait` seconds are over (100 unless given, 570 at most). `add-document` that is refused exits 1 with the reason.
- **Failures:** one line on stderr, `pomade-agents: <what happened> — <what to do>`, nothing on
  stdout, and an exit status per case (`EXIT` in `cli.ts`):

| Exit | Case |
|---|---|
| 0 | printed (also `--help`) |
| 1 | Pomade refused the hello (`unauthorized`, a version); no app identity in the environment (not started by the shim); any other refusal of the call; an answer that fails its guard |
| 2 | usage: no command, an unknown command (`set-status` among them) or option, `--session` twice or without an id, an argument `show` does not take |
| 3 | Pomade not running (`connectSocket` → `not-running`); the line names `<workspace>/Apps/pomade-agents/sessions/` (the workspace from `resolveWorkspace`) and the skill |
| 4 | the backend not answering: the broker's `app-absent` or `app-not-responding` (5 s) |
| 5 | no `--session`, and no `POMADE_TAB_ID` |
| 6 | the tab has no session: `agentTab: false`, or an agent tab with `session: null` |
| 7 | `--session` names no session `sessions.get` knows (`not-found`) |
| 8 | `analysis hand-in`: the result is not right; every problem on a line of its own, and nothing was kept |
| 9 | `analysis hand-in`: the work is not this agent's any more; nothing was kept |

- **Sub-commands** are a table in `cli.ts` (`SUB_COMMANDS`); each parses its own options and
  resolves its target with `targetOf` / `sessionOf`.
- **The format skill** — `public/skills/pomade-agents-sessions/SKILL.md`, shipped at
  `skills/pomade-agents-sessions/` in the build (manifest `skills`): the record files (ARCHITECTURE §4,
  every key of `SESSION_RECORD_KEYS`), status semantics, work sessions and their rule, this command
  and its exit statuses, and a worked example (Done sessions with their names, from the files alone).
  `src/command/skill.test.ts` fails when its key, status or exit-status tables, or the work-session
  rule it states, drift from the code.
  Pomade links the skill nowhere; `host.info`'s `skills` gives its installed folder.
