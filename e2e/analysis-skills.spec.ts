// The app's own skills in the workspace (T-083), through the built backend: put into Knowledge at the start, an older copy replaced, one the user
// changed left with a word about it, and nothing made where there is no Knowledge.

import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { BUILD_DIR } from "../harness/app.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { ANALYSIS_JOB_METHOD, ANALYSIS_LIST_METHOD, ANALYSIS_NEXT_METHOD, ANALYSIS_START_METHOD, type AnalysisList, type JobAnswer, type NextAnswer, type RunStarted } from "../src/shared/analysis-runs.ts";
import { apiServed, expect, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const TALK = "0c083000-0000-4000-8000-0000000000f1";
const AT = "2026-11-12T10:00:00.000Z";
const PLACED = "Knowledge/_skills/apps/pomade-agents";
const OLDER = "---\nname: analysis-extract\ndescription: Extract.\nversion: 0\n---\n\nThe older way.\n";

/** A copy an older version of the app put there; `text`: what the user made of it since. */
async function older(sandbox: Sandbox, name: string, text = OLDER): Promise<void> {
  const folder = join(sandbox.workspace, PLACED, name);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "SKILL.md"), text);
  await writeFile(join(folder, ".placed.json"), JSON.stringify({ version: "0", files: { "SKILL.md": createHash("sha256").update(OLDER).digest("hex") } }));
}
const talk = async (sandbox: Sandbox): Promise<void> => {
  const cwd = projectFolder(sandbox, "alpha");
  await claudeSession(sandbox, TALK, prompt("Every question should be read aloud.", AT, cwd) + answer({ model: "claude-opus-5-6", input: 10, at: AT, cwd }));
};
const shipped = (name: string): Promise<string> => readFile(join(BUILD_DIR, "skills", name, "SKILL.md"), "utf8");

test.describe("with a Knowledge folder", () => {
  test.use({
    seed: {
      async into(sandbox) {
        await talk(sandbox);
        await older(sandbox, "analysis-extract");
        await older(sandbox, "analysis-review", "The user's way.");
      },
    },
  });

  test("they are there after the start, and a step names the file its agent reads", async ({ backend, pomade, sandbox }) => {
    await apiServed(pomade, () => backend.output());
    const all = (await readdir(join(BUILD_DIR, "skills"))).filter((name) => name.startsWith("analysis-"));
    expect(all).toEqual(expect.arrayContaining(["analysis-extract", "analysis-merge", "analysis-review", "analysis-run"]));
    expect(await readdir(join(sandbox.workspace, PLACED))).toEqual(all);
    for (const name of all.filter((one) => one !== "analysis-review")) expect(await readFile(join(sandbox.workspace, PLACED, name, "SKILL.md"), "utf8")).toBe(await shipped(name));
    expect(await readFile(join(sandbox.workspace, PLACED, "analysis-review/SKILL.md"), "utf8")).toBe("The user's way.");

    const { skillNotes } = (await pomade.fake.callApi(ANALYSIS_LIST_METHOD, {})) as AnalysisList;
    expect(skillNotes).toEqual([expect.stringContaining(`${PLACED}/analysis-review was changed by hand and stays as it is; agents follow it.`)]);
    const run = (await pomade.fake.callApi(ANALYSIS_START_METHOD, { sources: [{ kind: "session", id: TALK }] })) as RunStarted;
    expect(run.skillNotes).toEqual(skillNotes);
    expect((await pomade.fake.callApi(ANALYSIS_NEXT_METHOD, { run: run.run })) as NextAnswer).toMatchObject({ assignments: expect.arrayContaining([expect.objectContaining({ skill: "analysis-extract", skillPath: join(sandbox.workspace, PLACED, "analysis-extract/SKILL.md") })]) as unknown });
    expect(((await pomade.fake.callApi(ANALYSIS_JOB_METHOD, {})) as JobAnswer).text).toContain(`read \`${PLACED}/analysis-run/SKILL.md\``);
  });
});

test.describe("without one", () => {
  test.use({ seed: { into: talk } });

  test("nothing is made, the app says so, and an agent reads the skill in the app", async ({ backend, pomade, sandbox }) => {
    await apiServed(pomade, () => backend.output());
    expect(await readdir(sandbox.workspace)).not.toContain("Knowledge");
    const run = (await pomade.fake.callApi(ANALYSIS_START_METHOD, { sources: [{ kind: "session", id: TALK }] })) as RunStarted;
    expect(run.skillNotes).toEqual([expect.stringContaining("The workspace has no folder Knowledge")]);
    expect((await pomade.fake.callApi(ANALYSIS_NEXT_METHOD, { run: run.run })) as NextAnswer).toMatchObject({ assignments: expect.arrayContaining([expect.objectContaining({ skillPath: join(BUILD_DIR, "skills/analysis-extract/SKILL.md") })]) as unknown });
  });
});
