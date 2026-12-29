// What a removed agent leaves behind, in a throwaway workspace and home: its alias line and its project
// connections go, everything else stays, and what cannot be taken away is said.

import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { AgentProfile } from "../../shared/roster.ts";
import { removeLeftovers, type LeftoverOptions } from "./remove-agent.ts";
import { aliasLine } from "./shell.ts";

describe("what a removed agent leaves", () => {
  let dir: string;
  let workspace: string;
  let rc: string;
  let visible: Record<string, string[]>;
  let writes: string[];

  const profile = (configDir = "Agents/claude-tax"): AgentProfile => ({ id: "claude-tax", provider: "claude", kind: "folder", configDir, command: "claude-tax", role: "Files the taxes.", tags: [], hidden: false, modes: {} });
  const alias = (name: string, folder = name): string => aliasLine(name, join(workspace, "Agents", folder)) ?? "";
  const options = (over: Partial<LeftoverOptions> = {}): LeftoverOptions => ({
    workspace,
    home: join(dir, "home"),
    rcFile: rc,
    projects: () => ({
      projects: () => Promise.resolve(Object.keys(visible)),
      visibleAgents: (id) => Promise.resolve(visible[id] ?? []),
      setVisibleAgents: (id, agents) => {
        writes.push(id);
        visible[id] = agents;
        return Promise.resolve();
      },
    }),
    log: () => undefined,
    ...over,
  });

  beforeEach(async () => {
    dir = await mkdtemp(join(await realpath(tmpdir()), "pa-remove-"));
    workspace = join(dir, "ws");
    rc = join(dir, "home", ".zshrc");
    await mkdir(join(workspace, "Agents"), { recursive: true });
    await mkdir(join(dir, "home"));
    visible = { alpha: ["claude", "claude-tax"], beta: ["claude"], gamma: ["*"] };
    writes = [];
  });
  afterEach(async () => {
    await chmod(join(dir, "home"), 0o755);
    await rm(dir, { recursive: true, force: true });
  });

  it("goes: the alias line and the connections, and nothing else", async () => {
    await writeFile(rc, `export X=1\n${alias("claude-tax")}\n${alias("claude-libra")}\n`);
    expect(await removeLeftovers(profile(), options())).toEqual([]);
    expect(await readFile(rc, "utf8")).toBe(`export X=1\n${alias("claude-libra")}\n`);
    expect(visible).toEqual({ alpha: ["claude"], beta: ["claude"], gamma: ["*"] });
    expect(writes).toEqual(["alpha"]);
  });

  it("goes for a re-linked agent too, whichever of its folders the alias names", async () => {
    await writeFile(rc, `${alias("claude-tax")}\n${alias("claude-tax", "claude-tax-2")}\n`);
    expect(await removeLeftovers(profile("Agents/claude-tax-2"), options())).toEqual([]);
    expect(await readFile(rc, "utf8")).toBe("");
  });

  it("keeps an alias the user wrote, and one whose folder is there", async () => {
    const own = "alias claude-tax='echo mine'\n";
    await writeFile(rc, own);
    await removeLeftovers(profile(), options());
    expect(await readFile(rc, "utf8")).toBe(own);
    await writeFile(rc, `${alias("claude-tax")}\n`);
    await mkdir(join(workspace, "Agents", "claude-tax"));
    await removeLeftovers(profile(), options());
    expect(await readFile(rc, "utf8")).toBe(`${alias("claude-tax")}\n`);
  });

  it("is said when it cannot be taken away, and the rest still goes", async () => {
    await writeFile(rc, `${alias("claude-tax")}\n`);
    await chmod(join(dir, "home"), 0o555);
    const left = await removeLeftovers(profile(), options());
    expect(left).toEqual([expect.stringMatching(/^The alias in .*\.zshrc: EACCES/)]);
    expect(visible.alpha).toEqual(["claude"]);
    await chmod(join(dir, "home"), 0o755);
    expect(await removeLeftovers(profile(), options({ projects: () => null }))).toEqual(["The project connections: Pomade is not connected"]);
    expect(await readFile(rc, "utf8")).toBe("");
  });
});
