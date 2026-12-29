# pomade-agents

**Agents** — the Pomade app for the agent roster (profiles, modes, launch specs, skills, creating
agents) and session data (sessions per project, names, statuses, notes, attribution, messages,
stats). A web UI Pomade hosts in a side panel and a tab, plus a Node backend that runs while
Pomade runs. Both are built on `pomade-kit`.

Part of the Pomade family — the platform and its rules live in the sibling repo `Pomade`
(`docs/PLATFORM.md`, `docs/HOST-API.md`). Architecture: `docs/ARCHITECTURE.md`.
The app's own interfaces: `docs/CONTRACTS.md`, the index of the docs in `docs/contracts/`.

## Scripts

Node 22.18 or newer.

| Script | What it does |
|---|---|
| `npm run build` | builds the app folder `dist/`: the UI (`index.html`, `assets/`), `manifest.json`, the strip icon, the backend bundled into one file, `backend/main.mjs`, and the keeper, `backend/keeper.mjs`, with the packages it loads |
| `npm run install-app` | builds, then `pomade apps install dist` — into the dev Pomade (HOST-API §2 "Which Pomade"). First it asks the Pomade that runs for its version: one older than `engines.pomade` in `package.json`, 0.6.0, is refused |
| `npm run dev` | builds, dev-links `dist/` into Pomade (`pomade apps link dist`) and rebuilds on every change; `pomade apps unlink pomade-agents` removes the link |
| `npm run dev:fake` | the app without Pomade: a fake Pomade hosts the UI (Vite dev server) and the backend (from source, restarted on change) in a throwaway sandbox |
| `npm run try:pomade` | a real Pomade on made-up sessions, to click around in: a throwaway home and workspace and a stand-in agent. It prints what is in it and how to stop. Needs a built Pomade checkout, as `e2e:pomade` does |
| `npm run lint` · `npm run typecheck` | ESLint (type-aware) · `tsc` over the UI, Node and e2e programs |
| `npm run test:unit` | vitest |
| `npm run e2e` | Playwright against the fake Pomade, with the built backend |
| `npm run e2e:pomade` | the specs inside a real Pomade. Needs a built Pomade checkout: the sibling `../Pomade`, or `POMADE_REPO=<path>`. With `RUNNER_DIST=<path>`, a built Runner's `dist/`, also those with the real Runner app |

`node scripts/take-in-harvester.ts <Harvester store> <sessions folder> <session id>...` takes the named sessions from a
Harvester store into the app's copies in `<workspace>/Apps/pomade-agents/sessions`, each into its agent's folder, and prints what each copy holds. It only reads that store.

The `pomade` command is found on `PATH` (Pomade's own terminals have it), else at
`../Pomade/bin/pomade`; `POMADE_BIN` overrides both.

The gate: `npm run lint && npm run typecheck && npm run build && npm run test:unit && npm run e2e`.

`AGENTS_E2E_PORT_BASE` (default 4337) moves the e2e's web server to that port, so
two checkouts run their e2e at the same time.

## Layout

| Folder | Holds |
|---|---|
| `public/` | `manifest.json` — the single source of the app's id, version and API list —, the strip icon and the third-party notices |
| `src/shared/` | what the UI and the backend share: the API's method names and shapes |
| `src/ui/core/` | the app shell: handshake, routes and surfaces, the tab's areas and pages, empty and unavailable states, shared UI pieces |
| `src/ui/sessions/` · `src/ui/roster/` | the Live now panel and the Sessions view · the Roster view |
| `src/ui/analysis/` | the pages of the analysis: suggestions, graph, runs, numbers |
| `src/ui/limits/` · `src/backend/limits/` | the accounts' usage limits: shown · read through the user's own `claude` and `codex`; the choice of a model by them |
| `src/backend/core/` | the backend process: locations, run record, connection to Pomade |
| `src/keeper/` · `src/backend/analysis/leads/` | the keeper that holds the agents which lead the analysis · how they are started, followed and ended |
| `src/backend/stores/` | the agents' session stores: transcript parsers, the price table, the parse index, watching |
| `src/backend/copies/` | the app's own copies of the transcripts: made every hour, put back, taken in from a Harvester store |
| `src/backend/archive/` | the archive: removes the originals of old sessions once their copies hold them |
| `src/backend/settings/` · `src/ui/settings/` | the app's settings in `settings.yaml` · the Settings page |
| `src/backend/roster/` | the agents: `agent.yaml`, launch specs, creating agents, skill links |
| `src/backend/records/` | the app's data files: session records, agent profiles, agent providers' reports and `settings.yaml` — read, written, watched |
| `src/backend/sessions/` | sessions joined: summaries + records + projects; first-run adoption, record rules, project attribution, status moves, kinds, crashes, live state, what agent providers report |
| `src/backend/interfaces/` | the API the backend serves through Pomade's broker, and what it follows of Pomade (projects, agent tabs) |
| `src/command/` | the `pomade-agents` command |
| `harness/` | development and test tooling: the sandbox, the fake Pomade (pomade-kit's fake host, its socket side and its frame relay), fixtures (synthetic transcripts in `fixtures/transcripts/`) |
| `e2e/` | Playwright specs against the fake Pomade; `e2e/pomade/` — the smoke spec in a real Pomade |
| `scripts/` | `dev`, `dev:fake`, `try:pomade`, the `pomade` command runner, `take-in-harvester.ts`, and `measure-map.ts` (how long the map of a made-up graph of 50,000 nodes takes) |

## Test isolation

Every test and `dev:fake` run in a sandbox (`harness/sandbox.ts`): a temp folder with a HOME
holding copies of the fixture stores (`~/.claude`, `~/.codex`, `~/.zshrc`, with synthetic
transcripts) and a stand-in `claude` and `codex`, a copy of the fixture workspace, and Pomade user data. The backend gets only the environment Pomade gives a backend,
pointed at that folder. Nothing reads or writes the real stores or the real `Apps/`. The one addition is `POMADE_AGENTS_TRASH`, a folder
of the sandbox that stands in for the Trash when an agent is deleted.
