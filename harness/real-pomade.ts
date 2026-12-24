// A real, built Pomade started so that it touches nothing of the user's: which checkout it is, the environment it
// gets, and the check that every place in that environment is the sandbox's. The checkout is only read: its built
// `out/` and its Electron. Used by the specs of `e2e/pomade/` and by `npm run try:pomade`.

import { existsSync } from "node:fs";
import { mkdir, realpath } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import type { Sandbox } from "./sandbox.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The Pomade checkout: `POMADE_REPO`, else the sibling repo. */
const POMADE_REPO = resolve(ROOT, process.env.POMADE_REPO ?? "../Pomade");
export const POMADE_MAIN = resolve(POMADE_REPO, "out/main/index.js");
export const POMADE_ELECTRON = resolve(POMADE_REPO, "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
export const POMADE_BIN = resolve(POMADE_REPO, "bin/pomade");

export function requireBuiltPomade(): void {
  for (const path of [POMADE_MAIN, POMADE_ELECTRON, POMADE_BIN]) {
    if (!existsSync(path)) throw new Error(`${path} is missing — point POMADE_REPO at a built Pomade checkout`);
  }
}

/** The whole environment of a Pomade on the sandbox: nothing of the caller's is in it, so no `CLAUDE_CONFIG_DIR`,
 *  `CODEX_HOME`, `ZDOTDIR` or `POMADE_…` of the terminal it is started from leads to the user's own files.
 *  `NODE_ENV=test` makes Pomade itself refuse the user's places, and keeps its command folder and its login items off.
 *  `CFFIXED_USER_HOME` is the home folder macOS's own libraries go by, as `HOME` is Node's and the shells'. */
export async function pomadeEnv(sandbox: Sandbox, extra: Readonly<Record<string, string>> = {}): Promise<Record<string, string>> {
  const tmp = resolve(sandbox.root, "tmp");
  await mkdir(tmp, { recursive: true });
  return {
    HOME: sandbox.home,
    CFFIXED_USER_HOME: sandbox.home,
    TMPDIR: tmp,
    USER: "sandbox",
    LOGNAME: "sandbox",
    SHELL: "/bin/zsh",
    LANG: "en_US.UTF-8",
    PATH: [dirname(process.execPath), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
    NODE_ENV: "test",
    POMADE_MAIN_USER_DATA: sandbox.userData,
    POMADE_MAIN_WORKSPACE: sandbox.workspace,
    POMADE_USER_DATA: sandbox.userData,
    POMADE_WORKSPACE: sandbox.workspace,
    ...extra,
  };
}

/** The variables that say where Pomade, its terminals and its backends read and write. */
const PLACES = ["HOME", "CFFIXED_USER_HOME", "TMPDIR", "POMADE_MAIN_USER_DATA", "POMADE_MAIN_WORKSPACE", "POMADE_USER_DATA", "POMADE_WORKSPACE"];
/** Those that may be left out, and are the sandbox's when set. */
const OTHER_PLACES = ["POMADE_MAIN_HOME", "POMADE_HOME", "POMADE_MAIN_SHELL_RC", "POMADE_MAIN_LAUNCH_AGENTS", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "ZDOTDIR"];

const inside = (path: string, folder: string): boolean => path === folder || path.startsWith(folder + sep);

/** Why a Pomade must not start with `env` on the sandbox at `root`; `null`: every place is the sandbox's, and the
 *  sandbox a folder of its own among the Mac's temporary ones. Symlinks are resolved. The user's home folder is the
 *  one the system knows for them, whatever `HOME` says. */
export async function outsideSandbox(root: string, env: Readonly<Record<string, string>>, realHome = userInfo().homedir): Promise<string | null> {
  const [folder, home, temporary] = await Promise.all([realpath(root), realpath(realHome), realpath(tmpdir())]);
  if (folder === temporary || !inside(folder, temporary)) return `the sandbox ${folder} is not a folder of its own under ${temporary}`;
  if (inside(folder, home) || inside(home, folder)) return `the sandbox ${folder} and the home folder ${home} are not apart`;
  for (const name of PLACES) if (env[name] === undefined) return `${name} is not set`;
  for (const name of [...PLACES, ...OTHER_PLACES]) {
    const place = env[name];
    if (place === undefined) continue;
    const real = await realpath(place).catch(() => null);
    if (real === null) return `${name} names ${place}, which is not there`;
    if (!inside(real, folder)) return `${name} is ${real}, outside the sandbox ${folder}`;
  }
  return env.NODE_ENV === "test" ? null : "NODE_ENV is not test: Pomade would not refuse the user's own places";
}
