// The app's own skills in the workspace: put there, kept up to date, and never over what the user made of them.

import { chmod, cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

import { NOTE_FILE, PLACED_FOLDER, placeSkills, versionOf, type PlacedSkills } from "./placed-skills.ts";

const text = (version: number, body = "Do it."): string => `---\nname: analysis-look\ndescription: Look.\nversion: ${version}\n---\n\n${body}\n`;

let root: string;
let source: string;
let workspace: string;
let logged: string[];
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pa-skills-")));
  [source, workspace, logged] = [join(root, "app/skills"), join(root, "ws"), []];
  await write(join(source, "analysis-look/SKILL.md"), text(2));
  await write(join(source, "pomade-agents-sessions/SKILL.md"), "---\nname: pomade-agents-sessions\n---\n");
  await mkdir(join(workspace, "Knowledge"), { recursive: true });
});
afterEach(async () => {
  await chmod(join(workspace, "Knowledge"), 0o755).catch(() => undefined);
  await rm(root, { recursive: true, force: true });
});

async function write(path: string, data: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
}
const place = (): Promise<PlacedSkills> => placeSkills({ source, workspace, log: (line) => void logged.push(line) });
const copy = (path = "SKILL.md"): string => join(workspace, PLACED_FOLDER, "analysis-look", path);
const placedText = (path?: string): Promise<string> => readFile(copy(path), "utf8");
const installed = (): string => join(source, "analysis-look/SKILL.md");

it("puts every analysis skill of the build there, by its folder, and no other; a second start changes nothing", async () => {
  await write(join(source, "analysis-more/SKILL.md"), text(1));
  await write(join(source, "analysis-more/more/examples.md"), "Examples");
  const skills = await place();
  expect(await readdir(join(workspace, PLACED_FOLDER))).toEqual(["analysis-look", "analysis-more"]);
  expect(await readFile(join(workspace, PLACED_FOLDER, "analysis-more/more/examples.md"), "utf8")).toBe("Examples");
  expect([skills.pathOf("analysis-look"), skills.pathOf("analysis-none"), skills.pathOf("pomade-agents-sessions"), skills.notes]).toEqual([copy(), null, null, []]);
  expect(logged).toHaveLength(2);
  await place();
  expect(logged).toHaveLength(2);
});

it("replaces a copy nobody touched, whole, and says so in the log", async () => {
  await write(join(source, "analysis-look/old.md"), "Old");
  await place();
  await rm(join(source, "analysis-look/old.md"));
  await write(installed(), text(3));
  await write(copy(".DS_Store"), "Finder's");
  expect((await place()).notes).toEqual([]);
  expect(await placedText()).toBe(text(3));
  expect((await readdir(dirname(copy()))).sort()).toEqual([NOTE_FILE, "SKILL.md"]);
  expect(logged.at(-1)).toBe(`skills: analysis-look replaced in ${PLACED_FOLDER}/analysis-look: version 2 by 3`);
  expect(await readdir(dirname(dirname(copy())))).toEqual(["analysis-look"]);
});

it.each([
  ["changed", () => writeFile(copy(), text(2, "Do it my way."))],
  ["given another file", () => writeFile(copy("mine.md"), "Mine")],
])("leaves a copy the user has %s, and agents follow it; once the app has a newer one it says so", async (_what, change) => {
  await place();
  await change();
  const before = await placedText();
  expect((await place()).notes).toEqual([]);
  await write(installed(), text(3));
  const skills = await place();
  expect(await placedText()).toBe(before);
  expect(skills.pathOf("analysis-look")).toBe(copy());
  expect(skills.notes).toEqual([expect.stringMatching(/analysis-look was changed by hand and stays as it is; agents follow it\. The app has version 3, in .*move yours away/)]);
  expect(logged.at(-1)).toBe(`skills: ${String(skills.notes[0])}`);
  // Moved away, as the note says: the app's own comes back.
  await rm(dirname(copy()), { recursive: true });
  expect((await place()).notes).toEqual([]);
  expect(await placedText()).toBe(text(3));
});

it("leaves what somebody else put there, a link to a folder of the user's too", async () => {
  await write(copy(), text(9, "Mine."));
  expect((await place()).notes).toEqual([expect.stringContaining("was not put there by the app and stays as it is; agents follow it")]);
  await rm(dirname(copy()), { recursive: true });
  await write(join(root, "mine/SKILL.md"), text(9, "Mine."));
  await symlink(join(root, "mine"), dirname(copy()));
  expect((await place()).pathOf("analysis-look")).toBe(copy());
  expect(await placedText()).toBe(text(9, "Mine."));
  await rm(dirname(copy()));
  await write(copy("letter.txt"), "Dear Nora");
  expect((await place()).pathOf("analysis-look")).toBe(installed());
});

it("does not put an older version over a newer one, as of an app that is newer on another Mac, and follows its own", async () => {
  await place();
  await cp(source, join(root, "newer"), { recursive: true });
  await writeFile(join(root, "newer/analysis-look/SKILL.md"), text(10));
  await placeSkills({ source: join(root, "newer"), workspace, log: () => undefined });
  const skills = await place();
  expect(await placedText()).toBe(text(10));
  expect(skills.pathOf("analysis-look")).toBe(installed());
  expect(skills.notes).toEqual([expect.stringContaining("is of a newer version of the app (10; this one has 2)")]);
});

it("makes nothing without a Knowledge folder or where it may not write, says so, and agents read the app's", async () => {
  await rm(join(workspace, "Knowledge"), { recursive: true });
  const without = await place();
  expect(await readdir(workspace)).toEqual([]);
  expect(without.notes).toEqual([expect.stringContaining("The workspace has no folder Knowledge")]);
  expect(without.pathOf("analysis-look")).toBe(installed());
  await mkdir(join(workspace, "Knowledge"), { mode: 0o555 });
  const closed = await place();
  expect(closed.notes).toEqual([expect.stringMatching(/analysis-look could not be put into .*EACCES/)]);
  expect(closed.pathOf("analysis-look")).toBe(installed());
  expect((await placeSkills({ source, workspace: null, log: () => undefined })).notes).toEqual([]);
  expect((await placeSkills({ source: join(root, "none"), workspace, log: () => undefined })).notes).toEqual([expect.stringContaining("The app's skills cannot be read")]);
});

it("goes on after a kill in the middle, and an agent gets the app's when the copy went away since the start", async () => {
  await write(join(workspace, PLACED_FOLDER, ".analysis-look.new/half.md"), "Half");
  await write(join(workspace, PLACED_FOLDER, ".analysis-look.old/SKILL.md"), text(1));
  const skills = await place();
  expect(await readdir(join(workspace, PLACED_FOLDER))).toEqual(["analysis-look"]);
  await rm(dirname(copy()), { recursive: true });
  expect(skills.pathOf("analysis-look")).toBe(installed());
});

it("reads the version from the frontmatter", () => {
  expect([versionOf(text(4)), versionOf("---\nname: x\nversion: 4-mine\n---\n"), versionOf("# No frontmatter\n")]).toEqual(["4", "4-mine", ""]);
});
