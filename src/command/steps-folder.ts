// The one folder in which the steps of an analysis keep their files. `analysis work --out` and `analysis hand-in --file` take no other, so that a
// user can allow both commands ahead of time and no agent can write or read elsewhere through them.

import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

export const STEPS_FOLDER = "/tmp/pomade-analysis";

/** `path` without symbolic links, also when it, or folders above it, are not there yet; `null`: it goes through a link that leads nowhere, or
 *  cannot be followed. */
function realPath(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    if (lstatSync(path, { throwIfNoEntry: false }) !== undefined || dirname(path) === path) return null;
    const above = realPath(dirname(path));
    return above === null ? null : join(above, basename(path));
  }
}

/** The whole path of `path` when it is inside `folder` and no symbolic link leads out of it, else `null`. `folder` may be missing, but not be a link
 *  itself; what is above it may be one, as `/tmp` is on a Mac. */
export function pathInside(folder: string, path: string): string | null {
  try {
    const real = realPath(resolve(path));
    const above = realPath(dirname(folder));
    return real !== null && above !== null && real.startsWith(join(above, basename(folder)) + sep) ? real : null;
  } catch {
    return null;
  }
}
