// The calls to `codex app-server` against the sandbox's stand-in in a throwaway home; the shell that finds
// it reads only that home.

import { chmod, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { codexLimit, codexLimits, codexModel, codexModels, fakeCodex, month, type FakeCodex } from "../../../harness/fake-codex.ts";
import { createCodexCli, parseCodexAccount, type CodexCli } from "./codex-cli.ts";
import { CliError, NoCliError } from "./user-cli.ts";

const STAND_IN = fileURLToPath(new URL("../../../harness/fixtures/home/bin/codex", import.meta.url));
const EMAIL = "me@example.com";

describe("the account", () => {
  it("is a ChatGPT login, none, or no subscription; anything else is not read", () => {
    const parse = (account: unknown, requiresOpenaiAuth: unknown = true) => parseCodexAccount({ account, requiresOpenaiAuth }, "/w/a");
    expect(parse({ type: "chatgpt", email: EMAIL, planType: "go" })).toEqual({ state: "signed-in", identity: { email: EMAIL, orgId: null, plan: "go" } });
    expect(parse({ type: "chatgpt", email: null, planType: "unknown" })).toEqual({ state: "signed-in", identity: { email: null, orgId: "agent:/w/a", plan: null } });
    expect(parse(null)).toEqual({ state: "signed-out" });
    expect(parse(null, false)).toEqual({ state: "no-subscription" });
    expect(parse({ type: "apiKey" })).toEqual({ state: "no-subscription" });
    expect(parse({ type: "amazonBedrock", usesCodexManagedCredentials: false })).toEqual({ state: "no-subscription" });
    for (const result of [parse({ type: "other" }), parse("x"), parse(null, "?"), parseCodexAccount({}, null), parseCodexAccount(null, null)]) expect(result).toBeNull();
  });
});

describe("calls", () => {
  let root: string;
  let home: string;
  let stop: AbortController;
  let codex: FakeCodex;
  const cli = (timeoutMs?: number): CodexCli =>
    createCodexCli({
      env: { HOME: home, PATH: "/usr/bin:/bin", SHELL: "/bin/zsh", CODEX_HOME: "/elsewhere", OPENAI_API_KEY: "k", POMADE_SOCKET: "s" },
      folder: join(root, "neutral"),
      version: "1.0.0",
      signal: stop.signal,
      now: () => new Date(),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    });
  const program = async (body: string): Promise<void> => {
    await writeFile(join(home, "bin", "codex"), `#!/bin/sh\n${body}\n`);
    await chmod(join(home, "bin", "codex"), 0o755);
  };
  const failure = async (call: Promise<unknown>): Promise<Error> => {
    const err = await call.then(
      () => null,
      (e: unknown) => e,
    );
    if (!(err instanceof CliError)) throw new Error(`it did not fail as it should: ${String(err)}`);
    return err;
  };
  const gone = async (pid: number): Promise<void> => {
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 5000 });
  };
  const pidOf = async (): Promise<number> => Number((await vi.waitFor(() => readFile(join(root, "pid"), "utf8"), { timeout: 5000 })).trim());

  beforeEach(async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), "pa-codex-"));
    home = join(root, "home");
    stop = new AbortController();
    await mkdir(join(home, "bin"), { recursive: true });
    await cp(STAND_IN, join(home, "bin", "codex"));
    // Last of the startup files: no `codex` installed on this Mac is on the PATH.
    await writeFile(join(home, ".zlogin"), `export PATH="$HOME/bin:/usr/bin:/bin"\n`);
    codex = await fakeCodex({ root });
  });
  afterEach(async () => {
    stop.abort();
    await rm(root, { recursive: true, force: true });
  });

  it("greet the server, ask one question and close, in the neutral folder with nothing of the backend's own", async () => {
    await codex.signedIn("built-in", EMAIL, codexLimits(codexLimit(month(7))));
    await codex.signedOut("a");
    const c = cli();
    expect(await c.signIn(null)).toMatchObject({ state: "signed-in", identity: { email: EMAIL } });
    expect(await c.usage(null)).toMatchObject({ windows: [{ seconds: 2_592_000, usedPercent: 7 }], extraUsage: null });
    expect(await c.signIn("/w/a")).toEqual({ state: "signed-out" });
    const said = (await codex.calls()).map((line) => line.replace(/ \d+/, ""));
    expect(said).toEqual(
      [["built-in", "account/read"], ["built-in", "account/rateLimits/read"], ["a", "account/read"]].flatMap(([agent = "", method = ""]) => [
        `start ${agent} [] ${join(root, "neutral")} app-server`,
        `ask ${agent} initialize`,
        `ask ${agent} initialized`,
        `ask ${agent} ${method}`,
        `end ${agent}`,
      ]),
    );
  });

  it("report no limits as none", async () => {
    await codex.signedIn("built-in", EMAIL, codexLimits(codexLimit(null)));
    expect(await cli().usage(null)).toBeNull();
  });

  it("ask for the models page by page, and for none past the tenth", async () => {
    await codex.signedIn("built-in", EMAIL, codexLimits(codexLimit(month(7))));
    await codex.answers("built-in", "models", codexModels([codexModel("a", "A")], "p2"));
    await codex.answers("built-in", "models.p2", codexModels([codexModel("b", "B", ["low", "max"])]));
    const c = cli();
    expect(await c.models(null)).toEqual([{ model: "a", name: "A", efforts: ["low", "medium", "high"] }, { model: "b", name: "B", efforts: ["low", "max"] }]);
    expect((await codex.calls()).filter((line) => line.endsWith("model/list"))).toHaveLength(2);
    await codex.answers("built-in", "models.p2", codexModels([codexModel("b", "B")], "p2"));
    expect((await failure(c.models(null))).message).toBe("codex gave more than 10 pages to model/list");
    expect((await codex.calls()).filter((line) => line.endsWith("model/list"))).toHaveLength(12);
    await codex.answers("built-in", "models", codexModels([]));
    expect((await failure(c.models(null))).message).toBe("codex listed its models in a form this version cannot read");
  });

  it("fail in words that name nobody", async () => {
    await codex.refuses("built-in", "account", `no token for ${EMAIL} on Example-Mac`);
    await codex.prints("built-in", "limits", `{"id":@ID@,"result":{"rateLimits":"${EMAIL}"}}\n`);
    const c = cli();
    expect((await failure(c.signIn(null))).message).toBe("codex refused account/read");
    expect((await failure(c.usage(null))).message).toBe("codex reported limits in a form this version cannot read");
    await codex.prints("built-in", "account", `not json, ${EMAIL}\n`);
    expect((await failure(cli(500).signIn(null))).message).toBe("no answer in 0.5 s");
    await codex.prints("built-in", "account", null);
    expect((await failure(c.signIn(null))).message).toBe("codex ended without an answer to account/read (exit status 1)");
  });

  it("say when there is no codex, and find it once there is", async () => {
    await rm(join(home, "bin", "codex"));
    const c = cli();
    expect(await failure(c.signIn(null))).toBeInstanceOf(NoCliError);
    await cp(STAND_IN, join(home, "bin", "codex"));
    await codex.signedOut("built-in");
    expect(await c.signIn(null)).toEqual({ state: "signed-out" });
  });

  it("leave no server behind: not after a timeout, not after a stop, not when it outstays a closed stdin", async () => {
    await program(`echo $$ > "$HOME/../pid"; exec sleep 60`);
    expect((await failure(cli(2000).signIn(null))).message).toBe("no answer in 2 s");
    await gone(await pidOf());

    await rm(join(root, "pid"));
    const call = failure(cli().signIn(null));
    const pid = await pidOf();
    stop.abort();
    expect((await call).message).toBe("stopped");
    await gone(pid);

    stop = new AbortController();
    await rm(join(root, "pid"));
    await program(`echo $$ > "$HOME/../pid"; echo '{"id":0,"result":{}}'; echo '{"id":1,"result":{"account":null,"requiresOpenaiAuth":true}}'; exec sleep 60`);
    expect(await cli().signIn(null)).toEqual({ state: "signed-out" });
    await gone(await pidOf());
  }, 30_000);
});
