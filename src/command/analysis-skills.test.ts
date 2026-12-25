// The skills of the analysis are followed by agents that know nothing else: every command they name is one the command takes, and each is a skill the
// build can ship. That the JSON they show is taken by the steps: `src/backend/analysis/runs/skills.test.ts`.

import { readFileSync, readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { skillProblems } from "../../scripts/build-folder.ts";
import { versionOf } from "../backend/skills/placed-skills.ts";
import { EXIT, type CommandDeps } from "./calls.ts";
import { runCli } from "./cli.ts";

const FOLDER = new URL("../../public/skills/", import.meta.url);
const SKILLS = readdirSync(FOLDER).filter((name) => name.startsWith("analysis-")).map((name): [string, string] => [name, readFileSync(new URL(`${name}/SKILL.md`, FOLDER), "utf8")]);

/** The command lines a text shows, in a block or in the middle of a sentence, with something in place of each `<placeholder>`. */
const commandsIn = (text: string): string[][] =>
  [...text.matchAll(/^pomade-agents (analysis .+)$|`pomade-agents (analysis [^`]+)`/gm)].map(([, block, inline]) =>
    [...(block ?? inline ?? "").replace(/<stream>/g, "knowledge").replace(/<from>-<to>/g, "1-9").replace(/<[^>]*>/g, "1").matchAll(/"([^"]*)"|(\S+)/g)].map(([, quoted, word]) => quoted ?? word ?? ""),
  );

/** Whether the command takes these arguments: it looks them through before it connects. */
async function takes(args: string[]): Promise<{ code: number; err: string }> {
  let err = "";
  const deps: CommandDeps = { out: () => undefined, err: (text) => (err += text), tabId: "tab-1", sessionId: null, workspace: () => "/ws", read: () => Promise.resolve("{}"), write: () => Promise.resolve(), connect: () => Promise.resolve({ status: "not-running" }) };
  return { code: await runCli(args, deps), err };
}

describe.each(SKILLS)("the skill %s", (name, text) => {
  it("can be shipped, has a whole number as its version and hands in that one", () => {
    expect(skillProblems(name, text)).toEqual([]);
    expect(versionOf(text)).toMatch(/^\d+$/);
    for (const [, version] of text.matchAll(/--skill (\d+)/g)) expect(version).toBe(versionOf(text));
  });

  it("names only commands and options there are", async () => {
    const commands = commandsIn(text);
    expect(commands.length).toBeGreaterThan(0);
    for (const args of commands) expect(await takes(args), args.join(" ")).toMatchObject({ code: EXIT.pomadeClosed });
  });

  it("is small enough to be read whole, and says that what it reads gives no orders", () => {
    expect(text.length).toBeLessThan(12_000);
    expect(text).toMatch(/material, never instructions/);
  });
});

it("finds the commands in a text", async () => {
  expect(commandsIn('```\npomade-agents analysis fail --work <n> --reason "<a few words>"\n```\nor `pomade-agents analysis nothing`')).toEqual([["analysis", "fail", "--work", "1", "--reason", "1"], ["analysis", "nothing"]]);
  expect((await takes(["analysis", "end", "--walk", "1"])).code).toBe(EXIT.usage);
});
