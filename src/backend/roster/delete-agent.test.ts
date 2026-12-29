// Deleting a folder agent, in a throwaway workspace with a roster of its own: its sessions are copied before its
// folder moves, whatever stands in the way leaves everything as it was, and what is left over is said.

import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { AgentProfile, RosterEntry } from "../../shared/roster.ts";
import { testSummary } from "../../shared/test-sessions.ts";
import { TRASH_ENV, createAgentDeletion, trashOf, type DeletionOptions } from "./delete-agent.ts";

describe("deleting an agent", () => {
  let dir: string;
  let workspace: string;
  let steps: string[];
  let agents: Record<string, AgentProfile>;

  const profile = (id: string, over: Partial<AgentProfile> = {}): AgentProfile => ({ id, provider: "claude", kind: "folder", configDir: `Agents/${id}`, command: id, role: "Works.", tags: [], hidden: false, modes: {}, ...over });
  const folder = (id: string): string => join(workspace, "Agents", id);
  const session = (id: string, agent: string) => testSummary({ id, agent, transcript: join(folder(agent), "projects", "-e2e", `${id}.jsonl`) });
  const deletion = (over: Partial<DeletionOptions> = {}) =>
    createAgentDeletion({
      workspace,
      home: join(dir, "home"),
      roster: {
        refresh: () => Promise.resolve(),
        agent: (id) => (agents[id] === undefined ? undefined : { profile: agents[id], orphan: false }),
        answer: () => ({ epoch: "e", revision: 1, profilesOff: null, agents: Object.values(agents).map((p) => ({ id: p.id, profile: p, configDir: join(workspace, p.configDir) }) as RosterEntry) }),
        removeOrphan: (id) => {
          steps.push(`profile ${id}`);
          return Promise.resolve(agents[id] ?? profile(id));
        },
      },
      running: () => [],
      sessions: () => Promise.resolve([session("s1", "tax"), session("s2", "tax"), session("s3", "tax-2")]),
      copy: (id) => {
        steps.push(`copy ${id}`);
        return Promise.resolve();
      },
      trash: async (path) => {
        await trashOf({ [TRASH_ENV]: join(dir, "trash") })(path);
        steps.push("trash");
      },
      removeLeftovers: () => {
        steps.push("leftovers");
        return Promise.resolve(["The alias: no"]);
      },
      log: () => undefined,
      ...over,
    });

  beforeEach(async () => {
    dir = await mkdtemp(join(await realpath(tmpdir()), "pa-delete-"));
    workspace = join(dir, "ws");
    agents = { tax: profile("tax"), "tax-2": profile("tax-2"), claude: profile("claude", { kind: "builtin", configDir: "~/.claude" }) };
    steps = [];
    for (const id of ["tax", "tax-2"]) {
      await mkdir(folder(id), { recursive: true });
      await writeFile(join(folder(id), "CLAUDE.md"), "# Agent\n");
    }
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("copies its own sessions first, then its folder goes to the Trash whole, then its profile and the rest", async () => {
    expect(await deletion()("tax")).toEqual(["The alias: no"]);
    expect(steps).toEqual(["copy s1", "copy s2", "trash", "profile tax", "leftovers"]);
    expect(await readdir(join(workspace, "Agents"))).toEqual(["tax-2"]);
    expect(await readdir(join(dir, "trash", "tax"))).toEqual(["CLAUDE.md"]);
  });

  it("deletes nothing when a session cannot be copied, or the folder cannot be moved", async () => {
    await expect(deletion({ copy: () => Promise.reject(new Error("the disk is full")) })("tax")).rejects.toMatchObject({ code: "io-error", message: "Its session s1 could not be copied, so nothing was deleted: the disk is full" });
    await expect(deletion({ trash: () => Promise.reject(new Error("no Trash")) })("tax")).rejects.toMatchObject({ code: "io-error" });
    expect(steps).toEqual(["copy s1", "copy s2"]);
    expect(await readdir(join(workspace, "Agents"))).toEqual(["tax", "tax-2"]);
  });

  it("refuses an agent that runs, also one started while its sessions are copied", async () => {
    await expect(deletion({ running: () => ["tax"] })("tax")).rejects.toMatchObject({ code: "not-ready", message: "It has a session open. Close its tabs first." });
    expect(steps).toEqual([]);
    await expect(deletion({ running: () => (steps.length > 0 ? ["tax"] : []) })("tax")).rejects.toMatchObject({ code: "not-ready" });
    expect(await readdir(join(workspace, "Agents"))).toEqual(["tax", "tax-2"]);
  });

  it("refuses a built-in, an unknown one, one whose folder is elsewhere and one that shares its folder", async () => {
    agents.far = profile("far", { configDir: "Projects/far" });
    agents.twin = profile("twin", { configDir: "Agents/tax" });
    await expect(deletion()("claude")).rejects.toMatchObject({ code: "invalid-params" });
    await expect(deletion()("ghost")).rejects.toMatchObject({ code: "not-found" });
    await expect(deletion()("far")).rejects.toMatchObject({ code: "invalid-params" });
    await expect(deletion()("tax")).rejects.toMatchObject({ code: "invalid-params", message: "The agent twin uses the same folder." });
    expect(steps).toEqual([]);
  });
});
