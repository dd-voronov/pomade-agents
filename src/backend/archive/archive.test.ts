import { execFile } from "node:child_process";
import { appendFile, link, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir, stat, symlink, unlink, utimes, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { snapshotFolder } from "../../../harness/sandbox.ts";
import type { Session } from "../../shared/sessions.ts";
import { archivePath } from "../copies/copy-file.ts";
import { createBringBack } from "../copies/bring-back.ts";
import { builtinRoots } from "../stores/roots.ts";
import type { HeldCopy } from "../copies/copy-store.ts";
import { removeOriginals, type Disk, type Removal, type RemovalOptions } from "./removal.ts";
import { CODEX, DAY, HELPER, ID, NOW, OTHER, ago, doneRecord, openRig, projectOf, put, rollout, seedClaude, seedCodex, transcriptOf, type Rig, type RigOptions } from "./test-rig.ts";

const SOON = { timeout: 5000, interval: 10 };
const SRC = fileURLToPath(new URL("../../", import.meta.url));

let root: string;
let home: string;
let rig: Rig | null = null;

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), "pa-archive-"));
  home = join(root, "home");
  await seedClaude(root);
  await put(join(projectOf(root), "memory/notes.md"), "Nora likes short answers.\n");
});

afterEach(async () => {
  await rig?.stop();
  rig = null;
  await rm(root, { recursive: true, force: true });
});

const start = async (options: RigOptions = {}, says: Partial<Session> = {}): Promise<Rig> => {
  rig = await openRig(root, { ...options, on: false, says: new Map([[ID, says]]) });
  if (options.on !== false) rig.turn(true);
  return rig;
};
const archived = (r: Rig, count = 1): Promise<void> => vi.waitFor(() => expect(r.archive.state().archived).toBe(count), SOON);
/** Time enough for a round, a few times over. */
const rounds = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 150));
const leftWhy = (r: Rig, reason: string): Promise<void> => vi.waitFor(() => expect(r.archive.state().left.map((one) => one.reason)).toEqual([reason]), SOON);
const sameFiles = (before: Record<string, string>): Promise<void> => expect(snapshotFolder(home)).resolves.toEqual(before);
const isThere = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

describe("the archive", () => {
  it("removes exactly the session's files once its copy holds them, and its empty folders, and tells what it freed", async () => {
    await seedClaude(root, OTHER);
    const before = await snapshotFolder(home);
    const own = Object.keys(before).filter((path) => path.includes(ID));
    expect(own).toHaveLength(4);
    const bytes = (await Promise.all(own.map((path) => stat(join(home, path))))).reduce((sum, { size }) => sum + size, 0);
    rig = await openRig(root, { on: false });
    rig.says.set(OTHER, { kind: "yours" });
    expect(rig.archive.state()).toEqual({ on: false, afterDays: 3, oldEnough: 1, archived: 0, freedBytes: 0, left: [], waiting: null });
    rig.turn(true);
    await archived(rig);
    expect(rig.archive.state()).toEqual({ on: true, afterDays: 3, oldEnough: 0, archived: 1, freedBytes: bytes, left: [], waiting: null });
    await sameFiles(Object.fromEntries(Object.entries(before).filter(([path]) => !own.includes(path))));
    expect((await readdir(projectOf(root))).sort()).toEqual([OTHER, `${OTHER}.jsonl`, "memory"]);
    // Logged once it is written down, a moment after the numbers have it.
    await vi.waitFor(() => expect(rig?.logged.filter((text) => text.startsWith("archive:"))).toEqual([`archive: ${ID} archived: 4 files, ${bytes} bytes removed from its agent's folder`]), SOON);

    // It is still there for the app, and Resume puts back what was there.
    await vi.waitFor(() => expect(rig?.store.answer().summaries.find(({ id }) => id === ID)).toMatchObject({ fromCopy: true, firstMessage: { text: "Review the night's PRs" } }), SOON);
    await rig.archive.spare(ID);
    await createBringBack(rig.copies, () => undefined, () => undefined)(ID);
    await sameFiles(before);
    await vi.waitFor(() => expect(rig?.archive.state()).toMatchObject({ archived: 0, freedBytes: 0 }), SOON);
  });

  it("removes a Codex session with its sub-agent's rollout, and leaves Codex's folders", async () => {
    await seedCodex(root);
    rig = await openRig(root, { on: false });
    rig.says.set(ID, { kind: "yours" });
    rig.turn(true);
    await archived(rig);
    await vi.waitFor(() => expect(rig?.logged.join("\n")).toContain(`${CODEX} archived: 2 files`), SOON);
    expect(await readdir(join(rollout(root, HELPER), ".."))).toEqual([]);
    expect(await isThere(transcriptOf(root))).toBe(true);
  });

  it("does nothing while it is off, but says how many are old enough", async () => {
    const before = await snapshotFolder(home);
    const r = await start({ on: false });
    await rounds();
    await sameFiles(before);
    expect(r.archive.state()).toMatchObject({ on: false, oldEnough: 1, archived: 0 });
  });

  it.each<[string, Partial<Session>]>([
    ["is Yours", { kind: "yours", kindFound: "yours" }],
    ["was found to be Yours and set to Job", { kind: "job", kindFound: "yours", kindByHand: true }],
    ["was found to be a Job and set to Yours", { kind: "yours", kindByHand: true }],
    ["is Crew", { kind: "crew", kindFound: "crew" }],
    ["was found to be Crew and set to Job", { kindFound: "crew", kindByHand: true }],
    ["was found to be a Job and set to Crew", { kind: "crew", kindByHand: true }],
    ["is a Test", { kind: "test", kindFound: "test" }],
    ["is an agent provider's", { startedByApp: "harbor" }],
    ["is Active", { record: doneRecord(ID, { status: "active", moved: { to: "active", at: ago(9) } }) }],
    ["is Finished", { record: doneRecord(ID, { status: "finished", moved: { to: "finished", at: ago(9) } }) }],
    ["is On hold", { record: doneRecord(ID, { status: "on-hold", moved: { to: "on-hold", at: ago(9) } }) }],
    ["has no record", { record: null }],
    ["has a record that cannot be used", { recordProblem: "it is not valid YAML" }],
    ["is Done for less than three days", { record: doneRecord(ID, { moved: { to: "done", at: ago(2.99) } }) }],
    ["is Done since a time to come", { record: doneRecord(ID, { moved: { to: "done", at: ago(-1) } }) }],
    ["has a record that dates another status", { record: doneRecord(ID, { moved: { to: "finished", at: ago(9) } }) }],
    ["has a date that is none", { record: doneRecord(ID, { moved: { to: "done", at: "last week" } }) }],
  ])("leaves a session that %s", async (_what, says) => {
    const before = await snapshotFolder(home);
    const r = await start({}, says);
    await rounds();
    await sameFiles(before);
    expect(r.archive.state()).toMatchObject({ on: true, oldEnough: 0, archived: 0, left: [] });
  });

  it("leaves a session that is not watched, although it has a whole copy, until it is watched again", async () => {
    const before = await snapshotFolder(home);
    const r = await start({ on: false });
    r.unwatched.add(ID);
    expect(["copied", "unchanged"]).toContain(await r.copying.copyNow(ID));
    r.turn(true);
    await rounds();
    await sameFiles(before);
    expect(r.archive.state()).toMatchObject({ on: true, oldEnough: 0, archived: 0, left: [] });
    r.unwatched.clear();
    r.turn(true);
    await archived(r);
  });

  it("takes Done–skip/Failed and Background too, and counts from a later activity", async () => {
    const r = await start({}, { kind: "background", kindFound: "background", record: doneRecord(ID, { status: "done-skip", moved: { to: "done-skip", at: ago(3.01) } }) });
    await archived(r);
    await r.stop();
    rig = null;
    await rm(root, { recursive: true, force: true });
    await seedClaude(root);
    await appendFile(transcriptOf(root), `${JSON.stringify({ type: "user", message: { role: "user", content: "More" }, timestamp: ago(2) })}\n`);
    await utimes(transcriptOf(root), new Date(ago(2)), new Date(ago(2)));
    const again = await start();
    await rounds();
    expect(again.archive.state()).toMatchObject({ oldEnough: 0, archived: 0 });
  });

  it("counts a done session whose record names no date from when it first saw it so, across restarts", async () => {
    const undated = { record: { id: ID, provider: "claude-code", agent: "claude", status: "done" } } satisfies Partial<Session>;
    let r = await start({}, undated);
    await vi.waitFor(async () => expect(JSON.parse(await readFile(join(root, "state/archive.json"), "utf8"))).toMatchObject({ witnessed: { [ID]: { status: "done", since: ago(0) } } }), SOON);
    r.clock.at = NOW + 2.9 * DAY;
    await rounds();
    expect(r.archive.state()).toMatchObject({ oldEnough: 0, archived: 0 });
    await r.stop();
    r = await start({ on: false }, undated);
    r.clock.at = NOW + 3 * DAY;
    r.turn(true);
    await archived(r);
  });

  it.each<[string, string, (r: Rig) => void | Promise<void>]>([
    ["a tab, a run or a provider has it, or may", "in-use", (r) => void (r.held.is = true)],
    ["Pomade's tabs are not known", "in-use", (r) => void (r.held.is = null)],
    ["its agent crashed and nobody saw to it", "in-use", (r) => void r.says.set(ID, { crashedAt: ago(4) })],
    ["a file of it was written in the last day", "recent", () => utimes(join(projectOf(root), ID, "tool-results/listing.txt"), new Date(ago(0.9)), new Date(ago(0.9)))],
    ["it was just resumed", "recent", (r) => r.archive.spare(ID)],
    ["a transcript of it is in another folder too", "two-places", async (r) => {
      await put(join(home, ".claude/projects/-work-other", `${ID}.jsonl`), await readFile(transcriptOf(root), "utf8"));
      await vi.waitFor(() => expect(r.store.answer().summaries).toHaveLength(2), SOON);
    }],
    ["its copy cannot be made", "not-copied", (r) => {
      r.copying.copyNow = () => Promise.reject(new Error("no space left on device"));
    }],
  ])("leaves a session whole while %s, and says so", async (_what, reason, make) => {
    rig = await openRig(root, { on: false });
    await make(rig);
    const before = await snapshotFolder(home);
    rig.turn(true);
    await leftWhy(rig, reason);
    await sameFiles(before);
    expect(rig.archive.state()).toMatchObject({ oldEnough: 1, archived: 0 });
  });

  it("does nothing without Pomade, nor until it had time to tell what runs", async () => {
    const before = await snapshotFolder(home);
    const r = await start({ connected: false, settleMs: 60_000 });
    await rounds();
    expect(r.archive.state().waiting).toContain("not connected");
    r.archive.connected(true);
    r.clock.at += 59_000;
    await rounds();
    expect(r.archive.state().waiting).toContain("just connected");
    await sameFiles(before);
    r.clock.at += 1000;
    await archived(r);
    expect(r.archive.state().waiting).toBeNull();
  });

  it("never touches a session in a folder the user added", async () => {
    const added = join(root, "old-laptop");
    await put(join(added, "-work-quizlab", `${OTHER}.jsonl`), (await readFile(transcriptOf(root), "utf8")).replaceAll(ID, OTHER));
    const before = await snapshotFolder(added);
    rig = await openRig(root, { added: { folders: () => [{ path: added, provider: "claude-code" }], onChange: () => () => undefined } });
    await archived(rig);
    await rounds();
    expect(await snapshotFolder(added)).toEqual(before);
    expect(rig.archive.state()).toMatchObject({ oldEnough: 0, left: [] });
  });

  it("copies what changed since the last copy before it removes anything", async () => {
    const r = await start({ on: false });
    await r.copying.copyNow(ID);
    await put(join(projectOf(root), ID, "tool-results/late.txt"), "late\n");
    r.turn(true);
    await archived(r);
    expect((await r.copies.get(ID))?.files.map(({ path }) => path)).toContain(`-work-quizlab/${ID}/tool-results/late.txt`);
  });

  it("puts back what it removed when the session is held, resumed or changed in the middle", async () => {
    const before = await snapshotFolder(home);
    let calls = 0;
    let middle = (): void => undefined;
    const disk: Disk = {
      rmdir,
      unlink: async (path) => {
        await unlink(path);
        if (++calls === 2) middle();
      },
    };
    const r = await start({ on: false, disk });
    middle = () => void (r.held.is = true);
    r.turn(true);
    await leftWhy(r, "in-use");
    expect(calls).toBe(2);
    await sameFiles(before);
    // Its files are new again, so it stays for a day.
    r.held.is = false;
    r.turn(true);
    await leftWhy(r, "recent");

    // A resume waits until the session is whole.
    for (const path of Object.keys(before)) await utimes(join(home, path), new Date(ago(5)), new Date(ago(5)));
    calls = 0;
    let whole: Promise<unknown> = Promise.resolve();
    middle = () => {
      whole = r.archive.spare(ID).then(() => sameFiles(before));
    };
    r.turn(true);
    await vi.waitFor(() => expect(calls).toBe(2), SOON);
    await whole;
    await leftWhy(r, "recent");
    expect(r.archive.state().archived).toBe(0);
  });
});

describe("a removal cut short by a kill", () => {
  const FILES = 4;
  const FOLDERS = 3;
  it.each(Array.from({ length: FILES + FOLDERS + 1 }, (_, step) => step))("leaves the session whole after %i of its files and folders went, and is finished later", async (step) => {
    const before = await snapshotFolder(home);
    const kill = await promisify(execFile)(process.execPath, [join(SRC, "backend/archive/killed-archive.ts"), root, String(step)], { timeout: 15_000 }).then(
      () => null,
      (err: unknown) => (err as { signal: string }).signal,
    );
    expect(kill).toBe("SIGKILL");
    const own = Object.keys(before).filter((path) => path.includes(ID));
    const now = await snapshotFolder(home);
    expect(own.filter((path) => path in now)).toHaveLength(Math.max(0, FILES - step));
    // The transcript went first.
    expect(await isThere(transcriptOf(root))).toBe(step === 0);

    // The app shows it, whole in its copy, and a resume brings all of it back.
    rig = await openRig(root, { on: false });
    const r = rig;
    expect(Object.fromEntries((await r.copies.get(ID))?.files.map(({ path, sha256 }) => [`.claude/projects/${path}`, sha256]) ?? [])).toEqual(Object.fromEntries(own.map((path) => [path, before[path]])));
    expect(r.store.answer().summaries.find(({ id }) => id === ID)).toMatchObject({ firstMessage: { text: "Review the night's PRs" }, fromCopy: step > 0 });
    if (step % 2 === 1) {
      await createBringBack(r.copies, (id) => r.store.answer().summaries.find((summary) => summary.id === id), () => undefined)(ID);
      await sameFiles(before);
      return;
    }
    r.turn(true);
    await archived(r);
    const after = await snapshotFolder(home);
    expect(own.filter((path) => path in after)).toEqual([]);
    expect(r.archive.state().freedBytes).toBeGreaterThan(0);
  }, 20_000);
});

describe("the removal of one session", () => {
  const options = (patch: Partial<RemovalOptions> = {}): Omit<RemovalOptions, "copy"> => {
    const [claude] = builtinRoots(home);
    if (claude === undefined) throw new Error("no store");
    return { root: claude, transcript: transcriptOf(root), subAgents: [], rest: false, quietSince: NOW - DAY, held: () => null, begin: () => Promise.resolve(), ...patch };
  };
  const remove = async (r: Rig, patch: Partial<RemovalOptions> = {}): Promise<unknown> => {
    return removeWith(r, ID, (copy) => copy, options(patch));
  };
  const removeWith = (r: Rig, id: string, use: (copy: HeldCopy) => HeldCopy, rest: Omit<RemovalOptions, "copy">): Promise<Removal> =>
    r.copies.holding(id, (copy) => (copy === null ? Promise.reject(new Error("no copy")) : removeOriginals({ copy: use(copy), ...rest })));
  /** The sessions copied, the archive off, and no copy made any more. */
  const copied = async (...ids: string[]): Promise<Rig> => {
    rig = await openRig(root, { on: false });
    for (const id of [ID, ...ids]) expect(await rig.copying.copyNow(id)).toMatch(/copied|unchanged/);
    await rig.copying.stop();
    return rig;
  };
  const listing = (): string => join(projectOf(root), ID, "tool-results/listing.txt");

  it.each<[string, string, () => Promise<unknown>]>([
    ["a file on disk is not in the copy", "not-in-copy", () => put(join(projectOf(root), ID, "tool-results/new.txt"), "new")],
    ["a file differs from its copy, with the same size and time", "differs", () => put(listing(), "a\nc\n")],
    ["a file is a symlink", "unfamiliar", async () => {
      await rename(listing(), join(root, "elsewhere.txt"));
      await symlink(join(root, "elsewhere.txt"), listing());
    }],
    ["a folder of it is a symlink", "unfamiliar", async () => {
      await rename(join(projectOf(root), ID), join(root, "elsewhere"));
      await symlink(join(root, "elsewhere"), join(projectOf(root), ID));
    }],
    ["a file has a second name", "unfamiliar", () => link(listing(), join(root, "second.txt"))],
    ["its project's folder is a symlink to outside the agent's folder", "unfamiliar", async () => {
      await rename(projectOf(root), join(root, "outside"));
      await symlink(join(root, "outside"), projectOf(root));
    }],
    ["its transcript went away meanwhile", "changed", () => rm(transcriptOf(root))],
    ["a bit of its copy flipped on the disk", "copy-unreadable", async () => {
      const path = archivePath(join(root, "sessions", "claude"), ID);
      const bytes = await readFile(path);
      const middle = Math.floor(bytes.length / 2);
      bytes[middle] = (bytes[middle] ?? 0) ^ 0xff;
      await writeFile(path, bytes);
      // What is said beside the copy still fits it, so only reading it tells.
      const beside = path.replace(/\.tar\.gz$/, ".json");
      const { size, mtimeMs } = await stat(path);
      await writeFile(beside, JSON.stringify({ ...(JSON.parse(await readFile(beside, "utf8")) as object), archive: { size, mtimeMs } }));
    }],
  ])("does not happen when %s", async (_what, reason, make) => {
    const r = await copied();
    await make();
    const before = await snapshotFolder(root);
    const seen = await remove(r);
    expect(await snapshotFolder(root)).toEqual(before);
    expect(seen).toMatchObject({ removed: false, reason, detail: expect.stringMatching(/\.$/) as string });
  });

  it.each<[string, (path: string) => Promise<unknown>]>([
    ["written", async (path) => {
      await appendFile(path, "x");
      await utimes(path, new Date(ago(5)), new Date(ago(5)));
    }],
    ["replaced by the same content", async (path) => {
      const content = await readFile(path);
      await unlink(path);
      await writeFile(path, content);
    }],
    ["joined by another", (path) => put(join(path, "../new.txt"), "new")],
  ])("does not happen when a file is %s between the comparison and the removal", async (_what, change) => {
    const r = await copied();
    let before: Record<string, string> = {};
    // The comparison is over then.
    let settled = 0;
    const settle = async (): Promise<void> => {
      settled += 1;
      await change(listing());
      before = await snapshotFolder(home);
    };
    let calls = 0;
    const disk: Disk = {
      rmdir,
      unlink: (path) => {
        calls += 1;
        return unlink(path);
      },
    };
    const result = await removeWith(r, ID, (copy) => ({ ...copy, settle }), options({ disk }));
    expect([settled, calls]).toEqual([1, 0]);
    expect(result).toMatchObject({ removed: false, reason: "changed" });
    await sameFiles(before);
  });

  it("puts everything back when a file of the session is written while the last one goes", async () => {
    const r = await copied();
    const late = join(projectOf(root), ID, "subagents/late.jsonl");
    const before = await snapshotFolder(home);
    let calls = 0;
    const disk: Disk = {
      rmdir,
      unlink: async (path) => {
        await unlink(path);
        if (++calls === 4) await put(late, "late\n");
      },
    };
    expect(await remove(r, { disk })).toMatchObject({ removed: false, reason: "changed", detail: expect.stringContaining("late.jsonl") as string });
    const { [`.claude/projects/-work-quizlab/${ID}/subagents/late.jsonl`]: written, ...rest } = await snapshotFolder(home);
    expect(written).toBeDefined();
    expect(rest).toEqual(before);
  });

  it("puts everything back when the system refuses in the middle, and leaves the copy's word when that fails too", async () => {
    const r = await copied();
    const before = await snapshotFolder(home);
    let calls = 0;
    const disk: Disk = { rmdir, unlink: (path) => (++calls === 3 ? Promise.reject(new Error("operation not permitted")) : unlink(path)) };
    expect(await remove(r, { disk })).toEqual({ removed: false, reason: "not-removed", detail: "operation not permitted." });
    await sameFiles(before);
    calls = 0;
    await expect(removeWith(r, ID, (copy) => ({ ...copy, putBack: () => Promise.reject(new Error("disk full")) }), options({ disk, quietSince: Infinity }))).rejects.toThrow("its copy is whole");
    expect(Object.keys((await snapshotFolder(home)))).toHaveLength(Object.keys(before).length - 2);
  });

  it("refuses a copy made from another folder, and a folder that is not an agent's", async () => {
    const r = await copied();
    const before = await snapshotFolder(home);
    const [claude] = builtinRoots(join(root, "another-home"));
    if (claude === undefined) throw new Error("no store");
    expect(await remove(r, { root: claude })).toMatchObject({ removed: false, reason: "two-places" });
    const [own] = builtinRoots(home);
    if (own === undefined) throw new Error("no store");
    expect(await remove(r, { root: { ...own, added: true } })).toMatchObject({ removed: false, reason: "two-places" });
    await sameFiles(before);
  });

  it("reaches no file outside the session's own, whatever the copy says", async () => {
    await seedCodex(root);
    const outside = await put(join(root, "ws/thesis.md"), "Mine.\n");
    const r = await copied(CODEX);
    const [, codex] = builtinRoots(home);
    if (codex === undefined) throw new Error("no store");
    const before = await snapshotFolder(root);
    expect(await removeWith(r, CODEX, (copy) => copy, options({ root: codex, transcript: rollout(root, CODEX), subAgents: [outside] }))).toMatchObject({ removed: false, reason: "unfamiliar" });
    expect(await snapshotFolder(root)).toEqual(before);
  });
});

describe("what takes files away", () => {
  it("is the removal alone, besides the app's own files, temporary ones and skill links", async () => {
    const calling: string[] = [];
    for (const entry of await readdir(SRC, { recursive: true })) {
      if (!entry.endsWith(".ts") || entry.endsWith(".test.ts")) continue;
      if (/\b(unlink|rmdir|rm|rmSync|unlinkSync|rmdirSync|truncate)\b[^"'`]*?from "node:fs|\bimport \{[^}]*\b(unlink|rmdir|rm|rmSync|unlinkSync|truncate)\b[^}]*\} from "node:fs/.test(await readFile(join(SRC, entry), "utf8"))) calling.push(entry);
    }
    expect(calling.sort()).toMatchInlineSnapshot(`
      [
        "backend/analysis/documents/folder.ts",
        "backend/analysis/graph/folder.ts",
        "backend/analysis/graph/map/kept.ts",
        "backend/analysis/graph/similar.ts",
        "backend/analysis/starting/job-file.ts",
        "backend/archive/killed-archive.ts",
        "backend/archive/ledger.ts",
        "backend/archive/removal.ts",
        "backend/copies/copy-file.ts",
        "backend/copies/copy-store.ts",
        "backend/core/run-record.ts",
        "backend/records/record-store.ts",
        "backend/roster/create-agent.ts",
        "backend/roster/model-config.ts",
        "backend/roster/skill-links.ts",
        "backend/skills/placed-skills.ts",
      ]
    `);
    const uses = await Promise.all(calling.map(async (entry) => ((await readFile(join(SRC, entry), "utf8")).includes("removeOriginals") ? entry : null)));
    expect(uses.filter((entry) => entry !== null)).toEqual(["backend/archive/removal.ts"]);
  });

  it("runs in these tests on a throwaway folder, never on the user's home", () => {
    expect(root.startsWith(homedir())).toBe(false);
  });
});
