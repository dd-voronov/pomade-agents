/** Where the e2e serves the built app; the fake Pomade's windows take free ports of their own. Each
 *  app repo of the family has its own port (pomade-runner 4327, pomade-planner 4417), so their suites
 *  can run at the same time. `AGENTS_E2E_PORT_BASE` moves it, so two worktrees of this repo can run
 *  their suites at the same time too. */
const base = Number(process.env.AGENTS_E2E_PORT_BASE ?? 4337);
if (!Number.isInteger(base) || base < 1024 || base > 65535) throw new Error(`AGENTS_E2E_PORT_BASE must be a port number, got "${process.env.AGENTS_E2E_PORT_BASE}"`);

export const APP_PORT = base;

export const APP_URL = `http://localhost:${APP_PORT}/`;
