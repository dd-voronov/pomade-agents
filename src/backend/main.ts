// The backend's entry (the manifest's `backend.entry`): a with-Pomade Node program.

import { existsSync } from "node:fs";
import { join } from "node:path";

import manifest from "../../public/manifest.json" with { type: "json" };
import { startBackend } from "./core/backend.ts";

const log = (line: string): void => console.log(`${new Date().toISOString()} ${line}`);

// Beside `backend/` in the build; run from the sources, they are in `public/`.
const skillsFolder = join(import.meta.dirname, "../skills");

const backend = await startBackend({
  appId: manifest.id,
  version: manifest.version,
  env: process.env,
  pid: process.pid,
  skillsFolder: existsSync(skillsFolder) ? skillsFolder : join(import.meta.dirname, "../../public/skills"),
  now: () => new Date(),
  log,
});

let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    void backend.stop();
  });
}
