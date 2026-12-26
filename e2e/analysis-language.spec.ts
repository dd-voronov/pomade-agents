// The language stream over the built backend (T-084): a stand-in agent takes a session that is Done, and a document put into the app's folder,
// to the finds others read, through `pomade-agents analysis` alone. An agent's words are refused, and a project can be switched off.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { BUILT_COMMAND } from "../harness/app.ts";
import { runCommand, shimEnv, shimHome, type CommandRun } from "../harness/command-process.ts";
import { isAddDocumentResult, isAnalysisResults, isAsked, isDocumentTold, isDocumentsTold, isLanguageSettings } from "../src/shared/analysis-answers.ts";
import { ANALYSIS_ASK_METHOD, ANALYSIS_RESULTS_METHOD, type Asked, type HandInAnswer, type NextPrinted, type RunStarted, type WorkAnswer } from "../src/shared/analysis-runs.ts";
import { ANALYSIS_ADD_DOCUMENT_METHOD, ANALYSIS_DOCUMENTS_METHOD, ANALYSIS_SET_DOCUMENT_METHOD, SETTINGS_LANGUAGE_METHOD, SETTINGS_SET_LANGUAGE_METHOD, type AddDocumentResult, type DocumentsTold, type LanguageFinds } from "../src/shared/language.ts";
import { SESSIONS_GET_METHOD, SESSIONS_SET_STATUS_METHOD } from "../src/shared/sessions.ts";
import { apiServed, expect, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";
import { worksIn, type GivenWork } from "./given-works.ts";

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

test("a session and a document go to the finds through the command, only with words of the user's, and a project can be switched off", async ({ backend, pomade, sandbox, steps, manifest }) => {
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
  // One agent reads both, each a work of its own. The session was Done before the document came, so it is first.
  const printed = await told<NextPrinted>("next", "--run", String(run));
  const skillPath = join(sandbox.workspace, "Knowledge/_skills/apps/pomade-agents/analysis-language/SKILL.md");
  expect(printed).toMatchObject({ then: "do", assignments: [{ step: "language", model: "opus", task: expect.stringContaining(` Read the file ${skillPath} and follow it `) as unknown }] });
  // The skill is in the workspace, as the build has it.
  expect(await readFile(skillPath, "utf8")).toBe(await readFile(new URL("../public/skills/analysis-language/SKILL.md", import.meta.url), "utf8"));
  const read = async ({ work }: GivenWork): Promise<{ work: string } & WorkAnswer> => ({ work, ...(await told<WorkAnswer>("work", "--id", work)) });
  const works = worksIn(printed);
  expect(works).toHaveLength(2);
  const [talk, letter] = (await Promise.all(works.map(read))) as [Awaited<ReturnType<typeof read>>, Awaited<ReturnType<typeof read>>];
  const handIn = async (work: string, find: unknown): Promise<void> => {
    const result = join(steps, `result-${work}.json`);
    await writeFile(result, JSON.stringify({ finds: [find] }));
    expect(await told<HandInAnswer>("hand-in", "--work", work, "--file", result, "--skill", "1")).toEqual({ ok: true, told: { finds: 1 } });
  };

  expect(talk.material).toMatchObject({ session: { project: "alpha" } });
  expect(talk.files["text.txt"]).toContain(`L1 10:00 USER: ${SAID}`);
  const wrong = await command(["hand-in", "--work", talk.work], JSON.stringify({ finds: [AGREE, { ...AGREE, quote: "The app reads each question aloud now" }] }));
  expect(wrong).toMatchObject({ code: 8, stdout: "" });
  expect(wrong.stderr).toContain("finds[1] quotes an agent");
  await handIn(talk.work, AGREE);

  expect(letter.material).toMatchObject({ document: "letter.md", for: "Nora, a friend", situation: "an invitation to a quiz" });
  expect(letter.files["text.txt"]).toContain("L3 I write you because");
  await handIn(letter.work, DEPEND);
  expect((await told<NextPrinted>("next", "--run", String(run))).then).toBe("end");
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

  // The guards of the pages take what they ask for, finds of both kinds of source among it.
  const ask = (method: string, params: object = {}): Promise<unknown> => pomade.fake.callApi(method, params as never);
  for (const source of [{ kind: "session", id: TALK }, { kind: "document", id: "letter.md" }]) {
    const results = await ask(ANALYSIS_RESULTS_METHOD, source);
    expect(isAnalysisResults(results) && results.language.length, source.kind).toBe(1);
  }
  expect(isDocumentsTold(await ask(ANALYSIS_DOCUMENTS_METHOD))).toBe(true);
  expect(isLanguageSettings(await ask(SETTINGS_LANGUAGE_METHOD))).toBe(true);
  expect(isAsked(await ask(ANALYSIS_ASK_METHOD, { sources: [{ kind: "session", id: TALK }] }))).toBe(true);
  expect(isAddDocumentResult(await ask(ANALYSIS_ADD_DOCUMENT_METHOD, { name: "poem.md", text: "A few words of mine." }))).toBe(true);
  expect(isDocumentTold(await ask(ANALYSIS_SET_DOCUMENT_METHOD, { name: "poem.md", for: "Nora" }))).toBe(true);
});
