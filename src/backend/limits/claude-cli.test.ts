// The calls to `claude` against a stand-in program in a throwaway home; the shell that finds it reads only that home.

import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { callEnv, createClaudeCli, parseSignIn, parseUsageStream, type ClaudeCli } from "./claude-cli.ts";
import { CliError, NoCliError } from "./user-cli.ts";

const EMAIL = "me@example.com";
const RATE_LIMITS = { limits: [{ kind: "session", group: "session", percent: 15, resets_at: null, scope: null }] };

describe("a call's environment", () => {
  it("carries nothing of the backend's own but what a program needs", () => {
    const env = { HOME: "/h", USER: "me", LC_ALL: "C", https_proxy: "p", PATH: "/usr/bin", CLAUDE_CONFIG_DIR: "/other", CLAUDECODE: "1", ANTHROPIC_API_KEY: "k", POMADE_SOCKET: "s", X: undefined };
    const common = { HOME: "/h", USER: "me", LC_ALL: "C", https_proxy: "p", PATH: "/shell/bin", DISABLE_AUTOUPDATER: "1" };
    expect(callEnv(env, "/shell/bin", null)).toEqual(common);
    expect(callEnv(env, "/shell/bin", "/w/a")).toEqual({ ...common, CLAUDE_CONFIG_DIR: "/w/a" });
  });
});

describe("the sign-in", () => {
  it("is an account, none, or no subscription; anything else is not read", () => {
    const parse = (status: unknown) => parseSignIn(JSON.stringify(status));
    expect(parse({ loggedIn: true, authMethod: "claude.ai", email: EMAIL, orgId: "o1", subscriptionType: "max" })).toEqual({ state: "signed-in", identity: { email: EMAIL, orgId: "o1", plan: "max" } });
    expect(parse({ loggedIn: false, authMethod: "none" })).toEqual({ state: "signed-out" });
    expect(parse({ loggedIn: true, authMethod: "api_key" })).toEqual({ state: "no-subscription" });
    for (const status of [{ loggedIn: true, authMethod: "claude.ai" }, { loggedIn: "yes" }, [], null]) expect(parse(status), JSON.stringify(status)).toBeNull();
    expect(parseSignIn("Not logged in")).toBeNull();
  });
});

describe("the usage command's stream", () => {
  const line = (message: unknown): string => JSON.stringify(message);

  it("carries the report on the assistant message, or inside it", () => {
    const init = line({ type: "system", subtype: "init" });
    for (const message of [{ type: "assistant", usage_report: { rate_limits: RATE_LIMITS } }, { type: "assistant", message: { usage_report: { rate_limits: RATE_LIMITS } } }])
      expect(parseUsageStream([init, line(message), ""].join("\n"))).toMatchObject({ windows: [{ id: "session", usedPercent: 15 }] });
  });

  it("tells no limits from limits it cannot read", () => {
    expect(parseUsageStream(line({ type: "assistant", message: { content: [] } }))).toBe("none");
    expect(parseUsageStream(line({ type: "assistant", usage_report: { rate_limits: null } }))).toBe("none");
    expect(parseUsageStream('{"type":"assistant","usage_report":{"rate_limits":')).toBe("none");
    expect(parseUsageStream(line({ type: "assistant", usage_report: { rate_limits: { limits: "?" } } }))).toBeNull();
  });
});

describe("calls", () => {
  let dir: string;
  let stop: AbortController;
  const bin = (): string => join(dir, "bin", "claude");
  const cli = (extra: Partial<Parameters<typeof createClaudeCli>[0]> = {}): ClaudeCli =>
    createClaudeCli({ env: { HOME: dir, PATH: "/usr/bin:/bin", SHELL: "/bin/zsh" }, folder: join(dir, "neutral"), signal: stop.signal, ...extra });
  const program = async (body: string): Promise<void> => {
    await mkdir(join(dir, "bin"), { recursive: true });
    await writeFile(bin(), `#!/bin/sh\n${body}\n`);
    await chmod(bin(), 0o755);
  };
  const failure = async (call: Promise<unknown>): Promise<Error> => {
    const err = await call.then(
      () => null,
      (e: unknown) => e,
    );
    if (!(err instanceof Error)) throw new Error("it did not fail");
    return err;
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(await realpath(tmpdir()), "pa-claude-"));
    stop = new AbortController();
    // Last of the startup files: no `claude` installed on this Mac is on the PATH.
    await writeFile(join(dir, ".zlogin"), `export PATH="$HOME/bin:/usr/bin:/bin"\n`);
  });
  afterEach(async () => {
    stop.abort();
    await rm(dir, { recursive: true, force: true });
  });

  it("run in the neutral folder and believe the text, not the exit status", async () => {
    await program(`pwd > "$HOME/pwd"; echo '{"loggedIn":false,"authMethod":"none"}'; exit 1`);
    expect(await cli().signIn(null)).toEqual({ state: "signed-out" });
    expect((await readFile(join(dir, "pwd"), "utf8")).trim()).toBe(join(dir, "neutral"));
  });

  it("say what went wrong without a word of what was printed", async () => {
    await program(`echo "no such org for ${EMAIL}"; echo "${EMAIL}" >&2; exit 3`);
    for (const call of [() => cli().signIn(null), () => cli().usage("/w/a")]) {
      const err = await failure(call());
      expect(err).toBeInstanceOf(CliError);
      expect(err.message).toContain("exit status 3");
      expect(err.message).not.toContain("example.com");
    }
  });

  it("end at their time limit, with whatever they started", async () => {
    await program(`sleep 60 & echo $! > "$HOME/child"; wait`);
    expect((await failure(cli({ authTimeoutMs: 1500 }).signIn(null))).message).toBe("no answer in 1.5 s");
    const child = Number(await readFile(join(dir, "child"), "utf8"));
    await expect.poll(() => { try { process.kill(child, 0); return true; } catch { return false; } }).toBe(false);
  });

  it("find a program installed after the first try", async () => {
    const claude = cli();
    expect(await failure(claude.signIn(null))).toBeInstanceOf(NoCliError);
    await program(`echo '{"loggedIn":false}'`);
    expect(await claude.signIn(null)).toEqual({ state: "signed-out" });
  });
});
