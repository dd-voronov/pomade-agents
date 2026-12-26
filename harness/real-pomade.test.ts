import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { outsideSandbox, pomadeEnv } from "./real-pomade.ts";
import { createSandbox, type Sandbox } from "./sandbox.ts";

describe("a real Pomade on a sandbox", () => {
  let sandbox: Sandbox;
  /** Stands in for the user's home. */
  let home: string;

  beforeEach(async () => {
    sandbox = await createSandbox("pomade-agents");
    home = await realpath(await mkdtemp(join(tmpdir(), "pa-home-")));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await sandbox.cleanup();
    await rm(home, { recursive: true, force: true });
  });

  it("gets nothing of the caller's environment", async () => {
    for (const name of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "ZDOTDIR", "POMADE_HOME", "POMADE_MAIN_HOME", "ANTHROPIC_API_KEY"]) vi.stubEnv(name, join(home, name));
    const env = await pomadeEnv(sandbox);
    expect(Object.values(env).filter((value) => value.includes(home))).toEqual([]);
    expect(env).toMatchObject({ HOME: sandbox.home, POMADE_MAIN_USER_DATA: sandbox.userData, NODE_ENV: "test" });
    expect(await outsideSandbox(sandbox.root, env)).toBeNull();
  });

  it.each(["HOME", "CFFIXED_USER_HOME", "TMPDIR", "POMADE_MAIN_USER_DATA", "POMADE_MAIN_WORKSPACE", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "ZDOTDIR", "POMADE_MAIN_HOME", "POMADE_MAIN_LAUNCH_AGENTS"])(
    "is refused with %s in the user's home, by a symlink too",
    async (name) => {
      const env = await pomadeEnv(sandbox);
      expect(await outsideSandbox(sandbox.root, { ...env, [name]: home })).toContain(`${name} is ${home}, outside the sandbox`);
      const link = join(sandbox.root, "link");
      await symlink(home, link);
      expect(await outsideSandbox(sandbox.root, { ...env, [name]: link })).toContain(`${name} is ${home}, outside the sandbox`);
    },
  );

  it("is refused with a place missing, unset or not a test run", async () => {
    const env = await pomadeEnv(sandbox);
    const { HOME: _, ...homeless } = env;
    expect(await outsideSandbox(sandbox.root, homeless)).toBe("HOME is not set");
    expect(await outsideSandbox(sandbox.root, { ...env, CODEX_HOME: join(sandbox.root, "gone") })).toContain("is not there");
    expect(await outsideSandbox(sandbox.root, { ...env, NODE_ENV: "production" })).toContain("NODE_ENV");
  });

  it("is refused on a sandbox that is the home folder, holds it or lies in it", async () => {
    const env = await pomadeEnv(sandbox);
    await mkdir(join(sandbox.root, "me"));
    expect(await outsideSandbox(sandbox.root, env, join(sandbox.root, "me"))).toContain("not apart");
    expect(await outsideSandbox(sandbox.root, env, sandbox.root)).toContain("not apart");
    expect(await outsideSandbox(tmpdir(), env, home)).toContain("not a folder of its own");
  });
});
