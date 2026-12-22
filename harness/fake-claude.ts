// What the sandbox's stand-in `claude` (`fixtures/home/bin/claude`) answers, agent by agent: who it is
// signed in as and what its account has used, in the shapes Claude Code prints; or a failure, a
// slow answer, a malformed one. Every name and address is made up. The stand-in keeps a log of its calls.

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Sandbox } from "./sandbox.ts";

/** The key of the built-in agent, which has no config folder set. */
export const BUILT_IN = "built-in";

export interface FakeSignIn {
  email: string;
  orgId?: string;
  /** `null`: a login with no subscription. */
  plan?: string | null;
}

/** One entry of the usage report's `limits`, as Claude Code gives it. */
export interface FakeLimit {
  kind: string;
  group: string;
  percent: number;
  resets_at: string | null;
  scope: { model: { display_name: string } | null; surface: string | null } | null;
  severity: string;
  is_active: boolean;
}

export interface FakeWindow {
  used: number;
  /** ISO 8601; `null`: not started. */
  resets: string | null;
}

export const inMs = (ms: number): string => new Date(Date.now() + ms).toISOString();
const HOUR = 60 * 60_000;

/** The three limits a Claude subscription has: 5 hours, the week, and one model's week. */
export function claudeLimits(session: number | FakeWindow, week: number | FakeWindow, model?: number | FakeWindow): FakeLimit[] {
  const windowOf = (w: number | FakeWindow, ms: number): FakeWindow => (typeof w === "number" ? { used: w, resets: inMs(ms) } : w);
  const limit = (kind: string, group: string, w: FakeWindow, name?: string): FakeLimit => ({
    kind,
    group,
    percent: w.used,
    resets_at: w.resets,
    scope: name === undefined ? null : { model: { display_name: name }, surface: null },
    severity: "normal",
    is_active: true,
  });
  return [
    limit("session", "session", windowOf(session, 2 * HOUR + 20 * 60_000)),
    limit("weekly_all", "weekly", windowOf(week, 6 * 24 * HOUR + 22 * HOUR)),
    ...(model === undefined ? [] : [limit("weekly_scoped", "weekly", windowOf(model, 6 * 24 * HOUR + 22 * HOUR), "Fable")]),
  ];
}

const jsonLines = (...lines: unknown[]): string => lines.map((line) => `${JSON.stringify(line)}\n`).join("");

/** The usage command's output around `rateLimits`; without it, that of an agent with nothing to report. */
export function usageOutput(rateLimits?: unknown): string {
  return jsonLines(
    { type: "system", subtype: "init", cwd: "/", tools: [], mcp_servers: [] },
    {
      type: "assistant",
      message: { role: "assistant", content: [{ type: "text", text: "Usage" }] },
      ...(rateLimits === undefined ? {} : { usage_report: { rate_limits: rateLimits } }),
    },
    { type: "result", subtype: "success", is_error: false, num_turns: 0, result: "Usage" },
  );
}

export interface FakeClaude {
  /** Signed in, with these limits. */
  signedIn(agent: string, signIn: FakeSignIn, limits: FakeLimit[]): Promise<void>;
  signedOut(agent: string): Promise<void>;
  /** Exactly what a call prints and exits with. */
  prints(agent: string, call: "auth" | "usage", stdout: string, exit?: number): Promise<void>;
  /** The call takes this many seconds before it answers; 0 clears it. */
  slow(agent: string, call: "auth" | "usage", seconds: number): Promise<void>;
  /** Every call so far, as logged: `start <call> <agent> <pid> [<leaked variables>] <folder> <arguments>`, `end <call> <agent> <pid>`. */
  calls(): Promise<string[]>;
}

export async function fakeClaude(sandbox: Pick<Sandbox, "root">): Promise<FakeClaude> {
  const folder = join(sandbox.root, "claude");
  await mkdir(folder, { recursive: true });
  const put = async (name: string, text: string): Promise<void> => {
    // Renamed into place: a call under way never reads half an answer.
    await writeFile(join(folder, `${name}.tmp`), text);
    await rename(join(folder, `${name}.tmp`), join(folder, name));
  };
  const prints = async (agent: string, call: "auth" | "usage", stdout: string, exit = 0): Promise<void> => {
    await put(`${agent}.${call}.exit`, String(exit));
    await put(`${agent}.${call}`, stdout);
  };
  return {
    prints,
    async signedIn(agent, { email, orgId = `org-of-${email}`, plan = "max" }, limits) {
      await prints(agent, "auth", JSON.stringify({ loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", email, orgId, orgName: "Example", subscriptionType: plan }, null, 2));
      await prints(agent, "usage", usageOutput({ limits, extra_usage: { is_enabled: false } }));
    },
    async signedOut(agent) {
      await prints(agent, "auth", JSON.stringify({ loggedIn: false, authMethod: "none", apiProvider: "firstParty" }, null, 2), 1);
      await prints(agent, "usage", usageOutput());
    },
    async slow(agent, call, seconds) {
      if (seconds === 0) await rm(join(folder, `${agent}.${call}.delay`), { force: true });
      else await put(`${agent}.${call}.delay`, String(seconds));
    },
    async calls() {
      const text = await readFile(join(folder, "calls.log"), "utf8").catch(() => "");
      return text.split("\n").filter((line) => line !== "");
    },
  };
}
