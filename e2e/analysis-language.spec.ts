// The language stream over the built backend (T-084): a stand-in agent takes a session that is Done, and a document put into the app's folder,
// to the finds others read, through `pomade-agents analysis` alone. An agent's words are refused, and a project can be switched off.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { BUILT_COMMAND } from "../harness/app.ts";
import { runCommand, shimEnv, shimHome, type CommandRun } from "../harness/command-process.ts";
import type { Asked, HandInAnswer, NextAnswer, RunStarted, WorkAnswer } from "../src/shared/analysis-runs.ts";
import { SETTINGS_SET_LANGUAGE_METHOD, type AddDocumentResult, type DocumentsTold, type LanguageFinds } from "../src/shared/language.ts";
import { SESSIONS_GET_METHOD, SESSIONS_SET_STATUS_METHOD } from "../src/shared/sessions.ts";
import { apiServed, expect, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const TALK = "0c080000-0000-4000-8000-0000000000e1";
const AGENT = "0c080000-0000-4000-8000-0000000000e2";
const SAID = "I am agree with the plan, but every question should be read aloud, because Nora learn by ear and not by eye.";
const LETTER = "Dear Nora,\n\nI write you because the quiz is ready, and it depend from you when we begin.\n";
const AGREE = { type: "mistake", language: "en", quote: "I am agree with the plan", line: 1, finding: "I agree with the plan", habit: "to be with a verb" };
const DEPEND = { type: "mistake", language: "en", quote: "it depend from you", line: 3, finding: "it depends on you", habit: "preposition after a verb" };

test.use({
  seed: {
    async into(sandbox) {
      const cwd = projectFolder(sandbox, "alpha");
      const turn = { model: "claude-opus-5-6", input: 10, at: "2026-11-12T10:05:00.000Z", cwd };
      await claudeSession(sandbox, TALK, prompt(SAID, "2026-11-12T10:00:00.000Z", cwd) + answer({ ...turn, text: "The app reads each question aloud now." }));
      await claudeSession(sandbox, AGENT, prompt("Analyse what is due", "2026-11-12T10:00:00.000Z", cwd) + answer(turn));
      await mkdir(join(sandbox.workspace, "Knowledge"), { recursive: true });
    },
  },
});

test("a session and a document go to the finds through the command, only with words of the user's, and a project can be switched off", async ({ backend, pomade, sandbox, manifest }) => {
  const command = async (args: readonly string[], stdin?: string): Promise<CommandRun> => runCommand(BUILT_COMMAND, ["analysis", ...args], { ...shimEnv(sandbox, manifest.id, await shimHome(sandbox), null), CLAUDE_CODE_SESSION_ID: AGENT }, stdin);
  const told = async <T>(...args: readonly string[]): Promise<T> => {
    const run = await command(args);
    expect(run, args.join(" ")).toMatchObject({ code: 0, stderr: "" });
    return JSON.parse(run.stdout) as T;
  };
  await apiServed(pomade, () => backend.output());
  await expect.poll(() => pomade.fake.callApi(SESSIONS_GET_METHOD, { id: TALK }).then((found) => (found as { session: { record: { status: string } | null } }).session.record?.status, () => null), { message: backend.output() }).toBe("finished");
  await pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [TALK], status: "done" });

  // The document comes from outside, with one of its two answers; a file nobody can read is told of.
  const outside = join(sandbox.root, "tmp", "letter.md");
  await mkdir(join(sandbox.root, "tmp"), { recursive: true });
  await writeFile(outside, LETTER);
  expect(await told<AddDocumentResult>("add-document", "--file", outside, "--for", "Nora, a friend")).toMatchObject({ ok: true, document: { name: "letter.md", state: "waiting", for: "Nora, a friend" } });
  expect(await command(["add-document", "--file", join(sandbox.root, "tmp", "scan.png")])).toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining("not readable yet") });
  await told("about-document", "--document", "letter.md", "--situation", "an invitation to a quiz");
  const folder = join(sandbox.workspace, "Apps/pomade-agents/documents");
  expect(await readFile(join(folder, "letter.md"), "utf8")).toBe(LETTER);
  expect(await readFile(join(folder, "letter.md.about.yaml"), "utf8")).toBe("for: Nora, a friend\nsituation: an invitation to a quiz\n");

  // While its project is switched off the session is not due, and says why.
  await pomade.fake.callApi(SETTINGS_SET_LANGUAGE_METHOD, { project: "alpha", on: false });
  expect(await told<Asked>("ask", "--session", TALK, "--stream", "language")).toMatchObject({ sources: [{ asked: [], why: expect.stringContaining("switched off for the project alpha") }] });
  await pomade.fake.callApi(SETTINGS_SET_LANGUAGE_METHOD, { project: "alpha", on: true });

  const { run, waiting } = await told<RunStarted>("start", "--stream", "language");
  expect(waiting).toBe(2);
  const seen: string[] = [];
  for (let next = await told<NextAnswer>("next", "--run", String(run)); next.assignment !== null; next = await told<NextAnswer>("next", "--run", String(run))) {
    const { work, source, step, skill } = next.assignment;
    expect([step, skill]).toEqual(["language", "analysis-language"]);
    seen.push(source.kind);
    const { material, files } = await told<WorkAnswer>("work", "--id", String(work));
    const isSession = source.kind === "session";
    expect(files["text.txt"]).toContain(isSession ? `L1 10:00 USER: ${SAID}` : "L3 I write you because");
    expect(material).toMatchObject(isSession ? { session: { project: "alpha" } } : { document: "letter.md", for: "Nora, a friend", situation: "an invitation to a quiz" });
    if (isSession) {
      const wrong = await command(["hand-in", "--work", String(work)], JSON.stringify({ finds: [AGREE, { ...AGREE, quote: "The app reads each question aloud now" }] }));
      expect(wrong).toMatchObject({ code: 8, stdout: "" });
      expect(wrong.stderr).toContain("finds[1] quotes an agent");
    }
    const result = join(sandbox.root, "tmp", `result-${work}.json`);
    await writeFile(result, JSON.stringify({ finds: [isSession ? AGREE : DEPEND] }));
    expect(await told<HandInAnswer>("hand-in", "--work", String(work), "--file", result, "--skill", "1")).toEqual({ ok: true, told: { finds: 1 } });
  }
  expect(seen.sort()).toEqual(["document", "session"]);
  await told("end", "--run", String(run));

  const all = await told<LanguageFinds>("language");
  expect(all).toMatchObject({ total: { finds: 2, times: 2 }, words: { all: SAID.split(" ").length + LETTER.trim().split(/\s+/).length } });
  expect((await told<LanguageFinds>("language", "--situation", "invitation")).finds).toMatchObject([{ quote: DEPEND.quote, source: { kind: "document", id: "letter.md" }, project: null }]);
  const [find] = (await told<LanguageFinds>("language", "--project", "alpha", "--type", "mistake", "--from", "2026-11-12", "--to", "2026-11-12")).finds;
  expect(find).toMatchObject({ quote: AGREE.quote, line: 1, source: { kind: "session", id: TALK } });
  await told("mark", "--language-find", String(find?.id));
  expect((await told<LanguageFinds>("language")).total.finds).toBe(1);
  expect((await told<LanguageFinds>("language", "--wrong")).total.finds).toBe(2);
  expect((await told<DocumentsTold>("documents")).documents).toMatchObject([{ name: "letter.md", state: "analysed" }]);
  expect(await command(["start", "--stream", "language", "--document", "letter.md"])).toMatchObject({ code: 1, stderr: expect.stringContaining("nothing is new in it") });
});
