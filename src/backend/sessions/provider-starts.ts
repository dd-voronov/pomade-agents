// Which agent providers reported their agent in this launch of Pomade: those whose app is there. The
// app cannot list Pomade's apps and calls none, so a provider's report is the sign of it. Kept in
// `<stateDir>/providers.json`, machine-local because an app is installed per Mac, with the launch
// (`host.info`'s `startId`: new at every start of Pomade, the same over reconnects) it holds for: a
// backend started again within the launch still knows them, and another launch begins with none.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const PROVIDER_STARTS_FILE = "providers.json";

export interface ProviderStarts {
  /** The launch of Pomade the backend is connected to. */
  launched(startId: string): void;
  /** Whether the app `app` reported its agent in this launch. */
  present(app: string): boolean;
  /** The app `app` reported its agent; resolves once that is kept. */
  reported(app: string): Promise<void>;
  /** Called when `present` may answer otherwise; returns an unsubscribe function. */
  onChange(listener: () => void): () => void;
}

interface Kept {
  startId: string | null;
  apps: string[];
}

async function read(path: string): Promise<Kept> {
  try {
    const { startId, apps } = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    if (typeof startId === "string" && Array.isArray(apps)) return { startId, apps: apps.filter((app) => typeof app === "string") };
  } catch {
    // None kept yet, or unreadable: the providers report again.
  }
  return { startId: null, apps: [] };
}

export async function openProviderStarts(stateDir: string, log: (line: string) => void): Promise<ProviderStarts> {
  const path = join(stateDir, PROVIDER_STARTS_FILE);
  let kept = await read(path);
  /** The launch now; `null` before the first connection. */
  let current: string | null = null;
  let writing: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();
  const changed = (): void => {
    for (const listener of listeners) listener();
  };

  const present = (app: string): boolean => current !== null && kept.startId === current && kept.apps.includes(app);

  return {
    present,

    launched(startId) {
      if (current === startId) return;
      current = startId;
      if (kept.startId !== startId) kept = { startId, apps: [] };
      changed();
    },

    async reported(app) {
      if (current !== null && !present(app)) {
        kept = { startId: current, apps: [...kept.apps, app].sort() };
        const text = `${JSON.stringify(kept, null, 2)}\n`;
        writing = writing
          .then(async () => {
            await mkdir(stateDir, { recursive: true });
            await writeFile(`${path}.tmp`, text, "utf8");
            await rename(`${path}.tmp`, path);
          })
          .catch((err: unknown) => log(`providers: could not write ${path}: ${err instanceof Error ? err.message : String(err)}`));
        changed();
      }
      await writing;
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
