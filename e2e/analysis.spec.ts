// `pomade-agents analysis` over the built backend (T-080): the facts and the prepared text of a session are made from the app's copy of
// it, also when the original is gone, and the facts are kept in the app's database, which stays out of git.

import { readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { BUILT_COMMAND } from "../harness/app.ts";
import { runCommand, shimEnv, shimHome, type CommandRun } from "../harness/command-process.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { openCopyStore } from "../src/backend/copies/copy-store.ts";
import { isPreparedText, isSessionFacts } from "../src/shared/analysis.ts";
import { expect, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const ID = "0c080000-0000-4000-8000-0000000000e1";
/** The seeded Codex session. */
const CODEX = "019a7c3e-5b2d-7f10-8c4e-1d2f3a4b5c6d";
const AT = "2026-11-12T10:00:00.000Z";
const LATER = "2026-11-12T10:05:00.000Z";

const data = (sandbox: Sandbox): string => join(sandbox.workspace, "Apps", "pomade-agents");
const command = async (sandbox: Sandbox, appId: string, ...args: string[]): Promise<CommandRun> => runCommand(BUILT_COMMAND, ["analysis", ...args], shimEnv(sandbox, appId, await shimHome(sandbox), null));

test.use({
  seed: {
    async into(sandbox) {
      const cwd = projectFolder(sandbox, "alpha");
      await claudeSession(sandbox, ID, prompt("Build the quiz import", AT, cwd) + answer({ model: "claude-opus-5-6", input: 10, output: 50_000, at: LATER, cwd, text: "The import works." }));
    },
  },
});

test("prints a session's facts and text from its copy, the original gone, and keeps the facts", async ({ backend, sandbox, manifest }) => {
  const copies = openCopyStore({ folder: join(data(sandbox), "sessions"), now: () => new Date(), log: () => {} });
  await expect.poll(async () => (await copies.list()).map(({ id }) => id), { message: backend.output(), timeout: 15_000 }).toEqual(expect.arrayContaining([ID, CODEX]));
  await rm(join(sandbox.home, ".claude", "projects", "-e2e"), { recursive: true });

  const text = await command(sandbox, manifest.id, "text", "--session", ID);
  expect(text, backend.output()).toMatchObject({ code: 0, stderr: "" });
  expect(text.stdout).toContain("### piece 1 of 1 · lines 1–2 · ");
  expect(text.stdout).toContain("\n== 2026-11-12 (UTC) ==\nL1 10:00 USER: Build the quiz import\nL2 10:05 AGENT: The import works.\n");
  const more = await command(sandbox, manifest.id, "text", "--session", ID, "--stream", "work", "--from", "1", "--json");
  const prepared: unknown = JSON.parse(more.stdout);
  expect(isPreparedText(prepared) && prepared.pieces.map((piece) => piece.read)).toEqual([true, false]);

  const facts = await command(sandbox, manifest.id, "facts", "--session", ID, "--json");
  expect(facts, backend.output()).toMatchObject({ code: 0, stderr: "" });
  const counted: unknown = JSON.parse(facts.stdout);
  expect(isSessionFacts(counted)).toBe(true);
  expect(counted).toMatchObject({ id: ID, tokens: { output: 50_000 }, costUsd: expect.closeTo(1, 2) as unknown, user: { messages: 1, words: 4 }, time: { workedMs: 300_000 } });
  const codex = await command(sandbox, manifest.id, "facts", "--session", CODEX);
  expect(codex, backend.output()).toMatchObject({ code: 0, stderr: "" });
  expect(codex.stdout).toContain(`session       ${CODEX} · codex\n`);

  const path = join(data(sandbox), "analysis.sqlite");
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect(await readFile(join(data(sandbox), ".gitignore"), "utf8")).toContain("/analysis.sqlite*\n");
  const db = new DatabaseSync(path, { readOnly: true });
  expect(db.prepare("SELECT session, user_words FROM session_facts WHERE session = ?").get(ID)).toEqual({ session: ID, user_words: 4 });
  db.close();
});

test("says which session it does not know, and what went wrong in the call", async ({ backend, sandbox, manifest }) => {
  const ghost = await command(sandbox, manifest.id, "facts", "--session", "ghost");
  expect(ghost, backend.output()).toEqual({ code: 7, stdout: "", stderr: 'pomade-agents: no session "ghost" — the app knows no transcript with this id.\n' });
  const usage = await command(sandbox, manifest.id, "text");
  expect(usage).toEqual({ code: 2, stdout: "", stderr: 'pomade-agents: analysis needs --session <id>. Run "pomade-agents analysis --help" for usage.\n' });
});
