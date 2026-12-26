// The keeper's part of the build folder. Its entry is one bundle, but four packages it loads with `require` at run time, which a bundle cannot
// carry: the build puts them into `dist/node_modules/`, where that `require` looks from `dist/backend/`. The keeper's version is a digest
// of the bundle and those packages, so it changes when a build ships another keeper and only then; the backend is built knowing it.

import { createHash } from "node:crypto";
import { chmod, cp, mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/** The keeper's entry in the build folder. */
export const KEEPER_ENTRY = "backend/keeper.mjs";

/** Each package and the parts of it the keeper needs. The binary of `node-pty` is N-API: it loads in any runtime of Pomade's as it is. */
export const KEEPER_PACKAGES: Readonly<Record<string, readonly string[]>> = {
  "node-pty": ["package.json", "LICENSE", "lib", "prebuilds/darwin-arm64", "prebuilds/darwin-x64"],
  "@xterm/headless": ["package.json", "lib-headless"],
  "@xterm/addon-serialize": ["package.json", "lib"],
  "@xterm/addon-unicode11": ["package.json", "LICENSE", "lib"],
};
/** What `node-pty` starts every program with. npm unpacks it without its executable bit. */
export const SPAWN_HELPERS: readonly string[] = ["darwin-arm64", "darwin-x64"].map((arch) => `node_modules/node-pty/prebuilds/${arch}/spawn-helper`);

/** Put the packages of the app at `root` into the build folder `dist`, in the versions pomade-kit itself resolves. */
export async function copyKeeperPackages(root: string, dist: string): Promise<void> {
  const fromKit = createRequire(createRequire(join(root, "package.json")).resolve("pomade-kit/package.json"));
  for (const [name, parts] of Object.entries(KEEPER_PACKAGES)) {
    const from = dirname(fromKit.resolve(`${name}/package.json`));
    const to = join(dist, "node_modules", name);
    await mkdir(to, { recursive: true });
    for (const part of parts) await cp(join(from, part), join(to, part), { recursive: true });
  }
  for (const helper of SPAWN_HELPERS) await chmod(join(dist, helper), 0o755);
}

/** The version of the keeper in the build folder `dist`: 12 hex digits. */
export async function keeperVersion(dist: string): Promise<string> {
  const hash = createHash("sha256").update(await readFile(join(dist, KEEPER_ENTRY)));
  for (const name of Object.keys(KEEPER_PACKAGES).sort()) {
    const { version } = JSON.parse(await readFile(join(dist, "node_modules", name, "package.json"), "utf8")) as { version: string };
    hash.update(`\n${name}@${version}`);
  }
  return hash.digest("hex").slice(0, 12);
}
