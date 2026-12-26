---
doc: docs/modules/core/index.md
audience: engineers, product
holds: the `core` module's summary — what the app shell, the limits and the test harness are, and the pages that describe them
kind: reference
---

# core — app shell and test harness

`core` is everything the other modules stand on: the manifest that makes the app a Pomade app, the one
UI bundle that serves the panel and the tab, the backend process and its life with Pomade, the
places the app keeps data, the shared UI pieces, the accounts' usage limits, and the tooling that runs the app and tests it without a
real Pomade. Sessions, the roster and the published API are the `sessions`,
`roster` and `interfaces` modules (see [the module map](../index.md)).

Code: `public/`, `src/ui/core/`, `src/ui/settings/`, `src/backend/core/`, `src/backend/settings/`, `src/ui/limits/`, `src/backend/limits/`, `src/backend/main.ts`, `harness/`, `scripts/`,
`e2e/` (fixtures, ports, the Pomade smoke).

## Pages

- [App shell](app-shell.md) — the manifest and its capabilities; the two surfaces (side panel =
  Live now, tab = Sessions, Roster, Analysis or Settings) and the route table that picks the view and what
  it shows; how the tab navigates itself;
  the backend process — what it starts, how Pomade starts and stops it, how it survives Pomade going
  away — and the folders it uses (`POMADE_APP_STATE`, `<workspace>/Apps/pomade-agents/`, `HOME`);
  the look from the kit's tokens and Pomade's theme; the shared UI pieces every surface uses (`Menu`,
  `Switch`, `LiveMark`, `StatePage`, icons, `ProviderIcon`, the hooks); the app's Settings — the skill folders in
  `settings.yaml`, their rules, and the page that edits them; the Accounts and Models by difficulty
  sections of that page.
- [Session settings](session-settings.md) — three settings: which sessions are watched, the transcript
  folders the user added, the archive's switch; how a folder is checked, what an unusable `settings.yaml` does, the numbers, and
  the sections of the Settings page that show them.
- [Limits and model choice](limits.md) — what each Claude and Codex account has used, read through
  the user's own `claude` and `codex` and shown with the share used (in short, the share left); Not
  signed in; choosing an agent and a model by difficulty (`models.choose`), the switch Use
  automatically and the levels.
- [Testing](testing.md) — the test pyramid and the gate command; unit tests; the fake Pomade
  (`harness/fake-pomade.ts` on the kit's `serveFakeHost`, with its window on the kit's `serveFrameRelay`)
  and the kit's test provider, which reports to the app as an agent provider does; the
  sandbox that keeps every run off the real home and `Apps/`; the Playwright fixtures and options
  (`seed`, `workspaceLink`, `pomadeSeed`, `AGENTS_E2E_PORT_BASE`); `dev:fake`; the smoke inside a real
  Pomade (`e2e/pomade/`, `POMADE_REPO`).

Interfaces this module realizes: [CONTRACTS "Manifest"](../../contracts/manifest-and-surfaces.md#manifest),
["Surfaces and routes"](../../contracts/manifest-and-surfaces.md#surfaces-and-routes), ["Backend"](../../contracts/backend.md#backend)
and ["Test harness"](../../contracts/test-harness.md#test-harness).

Tickets: T-002, T-029, T-031, T-032, T-035, T-060, T-061, T-062, T-073, T-074, T-076.
