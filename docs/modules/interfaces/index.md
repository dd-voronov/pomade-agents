---
doc: docs/modules/interfaces/index.md
audience: engineers, product
holds: the app's surface towards Pomade, other apps and agents — the published API, the events it publishes and subscribes to, the shared types, the `pomade-agents` command, the format skill and the build check; and the pages that detail each
kind: reference
---

# interfaces

The app's surface towards the platform, other apps, its own UI frames and agents: 93 API methods
served through Pomade's broker, 13 published and 20 subscribed events, one command and one skill.
Shapes, params, errors and semantics are in [CONTRACTS](../../CONTRACTS.md); these pages say where
each lives in code, who reads it and the rules that are easy to break. The manifest
(`public/manifest.json`) is the single source of the method and event lists. It also names the
capabilities the app asks for: `project.read`, `agentTabs.read`, `agentTabs.write`, `tabs.open`,
`files.read` and `project.write` ([Manifest](../../contracts/manifest-and-surfaces.md#manifest)).

Code: `src/backend/interfaces/` (`api.ts` the handlers, `platform.ts` what the backend learns from
Pomade), `src/shared/` (names, shapes, guards, events), `src/command/`, `public/` (manifest, icon,
`skills/`), and the wiring in `src/backend/core/backend.ts`. The behaviour behind the methods is
described in [roster](../roster/index.md), [sessions](../sessions/index.md) and
[limits and model choice](../core/limits.md) and [analysis](../analysis/index.md). Agent providers — apps that run agents and report their
agent and sessions to this one: [ARCHITECTURE §2.10](../../ARCHITECTURE.md#210-agent-providers),
[CONTRACTS "Agent providers"](../../contracts/agent-providers.md#agent-providers).

| Page | What it covers |
|---|---|
| [api](api.md) | Every method with who reads it; the API layer: the three lists that must agree, the sources `createApi` reads, validation and error codes, the callers (no method is reserved to its caller; a provider's report is the caller's own); the three agent-provider methods; the session-of-a-tab read; what Pomade itself reads; the shared types in `src/shared/`; tests |
| [events](events.md) | The ten change notices, `roster.creating`, `provider.ready` and events A, B and C the app publishes (for its own frames, for agent providers, for other apps), the events it subscribes to from Pomade, Runner and itself, who subscribes to which, the timing of B and C, the capabilities behind them |
| [command](command.md) | The `pomade-agents` command: `show` and `analysis` (target, output, exit statuses, no write path), the `pomade-agents-sessions` format skill and the tests that hold it to the code, the build check that makes `dist/` installable |

## Rules that hold across the pages

- **One list.** The manifest's `api`, `API_METHODS` and the handlers `createApi` returns are the same
  methods in the same order; the manifest's `events` name the events the code publishes and
  subscribes to. `src/shared/manifest.test.ts` fails when the method lists differ and pins the
  manifest's events and capabilities.
- **No caller check.** Pomade's broker decides who may reach the app (the caller's `calls`), and the
  table in [api](api.md#the-methods) names who reads each method today: the app's frames, the
  command, Pomade, Runner, git, agent providers. Only `provider.reportAgent` and
  `provider.reportSessions` look at the caller: it is the provider the report belongs to.
- **Pomade's reads are checked by the kit.** `roster.list`, `sessions.forRepo` and `sessions.liveIn`
  answer what `pomade-kit/protocol`'s checks accept, unchanged; their shapes are the platform's,
  not this app's.
- **Notices carry no data.** `sessions.changed`, `roster.changed`, `liveNow.changed`,
  `skills.changed`, `limits.changed`, `models.changed`, `sessionSettings.changed`, `provider.changed`, `analysis.changed`, `graph.changed` and `graphMap.changed` carry
  `{ epoch, revision }`; a frame asks the read again.
- **The command and the skill answer from the backend and the code.** The command opens no file; the
  skill's tables equal the code's (`skill.test.ts`).

## Tests

By page: [api](api.md#tests), [command](command.md#tests); events B and C are tested in
`src/backend/sessions/session-events.test.ts` and `status-window.test.ts` (fake timers) and
`e2e/for-runner.spec.ts`, `e2e/runner-runs.spec.ts` (Runner's events through the fake Pomade);
`provider.ready`, `provider.changed` and the event C of a closed task in `e2e/provider-reports.spec.ts`.

Tickets: T-016, T-017, T-018, T-019, T-020, T-021, T-022, T-023, T-024, T-025, T-026, T-027, T-033, T-034, T-035, T-051, T-052, T-053, T-060, T-061, T-062, T-063, T-070, T-071, T-073, T-076.
