// The app's own skills in the workspace's folder of skills (docs/modules/analysis/skills.md "In the workspace"): the ones an agent follows to
// do the app's work. Each folder `analysis-*` of the build's `skills/` is copied to `Knowledge/_skills/apps/pomade-agents/` when the backend
// starts, as real files: Knowledge may be a git repository of its own, synced to other Macs.
//
// - **A copy says of itself what was put there** (`NOTE_FILE`: the version and each file's hash), so any Mac can tell a copy that nobody
//   touched from one the user changed. Only the first is replaced, and never by an older version.
// - **What the user changed, or put there, stays,** and agents follow it. When the app has something newer, a note says so.
// - **Without a `Knowledge` folder nothing is made.** An agent then reads the skill in the installed app.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { readFrontmatter } from "pomade-kit/protocol";

const KNOWLEDGE = "Knowledge";
export const PLACED_FOLDER = `${KNOWLEDGE}/_skills/apps/pomade-agents`;
/** Which of the build's skills go there: a skill more is a folder more. */
const PLACED_RE = /^analysis-[a-z0-9-]+$/;
export const SKILL_FILE = "SKILL.md";
export const NOTE_FILE = ".placed.json";
const LITTER = new Set([".DS_Store"]);

type Hashes = Record<string, string>;
interface Note {
  version: string;
  files: Hashes;
}
interface Skill extends Note {
  texts: ReadonlyMap<string, Buffer>;
}

export interface PlacedSkills {
  /** The `SKILL.md` an agent is to follow, absolute; `null`: the app has no such skill. */
  pathOf(name: string): string | null;
  /** What the user should know: a skill of theirs that stays while the app has a newer one, a place that could not be written. */
  readonly notes: readonly string[];
}

export interface PlaceSkillsOptions {
  /** The skills of the installed app. */
  source: string;
  workspace: string | null;
  log: (line: string) => void;
}

const reason = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Every file under `folder` by its path in it. */
async function filesIn(folder: string): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  const walk = async (base: string): Promise<void> => {
    for (const entry of await readdir(join(folder, base), { withFileTypes: true })) {
      if (LITTER.has(entry.name)) continue;
      const path = base === "" ? entry.name : `${base}/${entry.name}`;
      if (entry.isDirectory()) await walk(path);
      else files.set(path, await readFile(join(folder, path)));
    }
  };
  await walk("");
  return files;
}

const hashesOf = (files: ReadonlyMap<string, Buffer>): Hashes => Object.fromEntries([...files].map(([path, data]): [string, string] => [path, createHash("sha256").update(data).digest("hex")]).sort(([a], [b]) => (a < b ? -1 : 1)));
const same = (a: Hashes, b: Hashes): boolean => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([path, hash]) => b[path] === hash);

/** The `version` in a skill's frontmatter; empty: it has none. */
export function versionOf(text: string): string {
  const read = readFrontmatter(text);
  const version = "frontmatter" in read ? read.frontmatter?.version : undefined;
  return typeof version === "string" || typeof version === "number" ? String(version) : "";
}

async function readSkill(folder: string): Promise<Skill> {
  const texts = await filesIn(folder);
  const main = texts.get(SKILL_FILE);
  if (main === undefined) throw new Error(`${join(folder, SKILL_FILE)} is missing`);
  return { version: versionOf(main.toString("utf8")), files: hashesOf(texts), texts };
}

function noteIn(data: Buffer | undefined): Note | null {
  try {
    const note = JSON.parse(data?.toString("utf8") ?? "null") as Partial<Note> | null;
    return typeof note?.version === "string" && typeof note.files === "object" ? { version: note.version, files: note.files } : null;
  } catch {
    return null;
  }
}

/** Whole numbers are compared; any other version is no older and no newer. */
const isNewer = (one: string, other: string): boolean => /^\d+$/.test(one) && /^\d+$/.test(other) && Number(one) > Number(other);

/** Put `skill` at `folder` whole, in place of what the app put there before: a kill in between leaves the old one, the new one or none, and
 *  the next start puts it right. */
async function put(folder: string, { version, files, texts }: Skill): Promise<void> {
  const [fresh, old] = ["new", "old"].map((what) => join(dirname(folder), `.${folder.slice(dirname(folder).length + 1)}.${what}`)) as [string, string];
  for (const left of [fresh, old]) await rm(left, { recursive: true, force: true });
  for (const [path, data] of texts) {
    await mkdir(dirname(join(fresh, path)), { recursive: true });
    await writeFile(join(fresh, path), data);
  }
  const note: Note = { version, files };
  await writeFile(join(fresh, NOTE_FILE), `${JSON.stringify(note, null, 2)}\n`);
  if (existsSync(folder)) await rename(folder, old);
  await rename(fresh, folder);
  await rm(old, { recursive: true, force: true });
}

interface Placing {
  /** Agents follow what is there; `false`: the installed one. */
  use: boolean;
  /** For the log; `null`: nothing was done. */
  did: string | null;
  note: string | null;
}

async function placeOne(folder: string, shown: string, source: string): Promise<Placing> {
  const skill = await readSkill(source);
  const there = await lstat(folder).catch(() => null);
  const held = there?.isDirectory() === true ? await filesIn(folder) : new Map<string, Buffer>();
  if (there === null || (there.isDirectory() && held.size === 0)) {
    await put(folder, skill);
    return { use: true, did: `put into ${shown}, version ${skill.version}`, note: null };
  }
  const placed = noteIn(held.get(NOTE_FILE));
  held.delete(NOTE_FILE);
  const hashes = hashesOf(held);
  if (same(hashes, skill.files)) return { use: true, did: null, note: null };
  if (placed !== null && same(hashes, placed.files)) {
    if (isNewer(placed.version, skill.version)) return { use: false, did: null, note: `${shown} is of a newer version of the app (${placed.version}; this one has ${skill.version}). It stays, and agents started here follow the one in this app.` };
    await put(folder, skill);
    return { use: true, did: `replaced in ${shown}: version ${placed.version} by ${skill.version}`, note: null };
  }
  const use = existsSync(join(folder, SKILL_FILE));
  // The user knows of their change; what they may not know is that the app's own went on.
  if (use && placed !== null && same(placed.files, skill.files)) return { use, did: null, note: null };
  return {
    use,
    did: null,
    note: `${shown} ${placed === null ? "was not put there by the app" : "was changed by hand"} and stays as it is${use ? "; agents follow it" : ""}. The app has version ${skill.version}, in ${source}. To have that one, move yours away and start the app again.`,
  };
}

export async function placeSkills({ source, workspace, log }: PlaceSkillsOptions): Promise<PlacedSkills> {
  const notes: string[] = [];
  const placed = new Map<string, string>();
  const tell = (note: string): void => {
    notes.push(note);
    log(`skills: ${note}`);
  };
  const names = await readdir(source, { withFileTypes: true }).then(
    (entries) => entries.filter((entry) => entry.isDirectory() && PLACED_RE.test(entry.name)).map(({ name }) => name).sort(),
    (err: unknown) => {
      tell(`The app's skills cannot be read: ${reason(err)}`);
      return [];
    },
  );
  const hasKnowledge = workspace !== null && (await stat(join(workspace, KNOWLEDGE)).then((found) => found.isDirectory(), () => false));
  if (names.length > 0 && workspace !== null && !hasKnowledge) tell(`The workspace has no folder ${KNOWLEDGE}, so the app's skills were not put into it. Agents read them in the app: ${source}`);
  if (hasKnowledge) {
    for (const name of names) {
      const shown = `${PLACED_FOLDER}/${name}`;
      const folder = join(workspace, shown);
      try {
        const { use, did, note } = await placeOne(folder, shown, join(source, name));
        if (use) placed.set(name, join(folder, SKILL_FILE));
        if (did !== null) log(`skills: ${name} ${did}`);
        if (note !== null) tell(note);
      } catch (err) {
        tell(`${name} could not be put into ${shown}: ${reason(err)}. Agents read it in the app: ${join(source, name)}`);
      }
    }
  }
  return {
    notes,
    pathOf(name) {
      const [own, installed] = [placed.get(name), join(source, name, SKILL_FILE)];
      if (own !== undefined && existsSync(own)) return own;
      return PLACED_RE.test(name) && existsSync(installed) ? installed : null;
    },
  };
}
