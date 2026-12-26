// The knowledge graph searched by session and by outcome (T-104), over the built backend: a stand-in agent takes two sessions to the graph, the one
// again later, and the search finds as many pieces of each as the Merge step of its run says.

import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { BUILT_COMMAND } from "../harness/app.ts";
import { runCommand, shimEnv, shimHome, type CommandRun } from "../harness/command-process.ts";
import { isGraphFound } from "../src/shared/analysis-answers.ts";
import type { AnalysisResults, HandInAnswer, NextAnswer, RunStarted } from "../src/shared/analysis-runs.ts";
import { GRAPH_SEARCH_METHOD, type GraphFound, type GraphSearchParams } from "../src/shared/graph-page.ts";
import { SESSIONS_GET_METHOD } from "../src/shared/sessions.ts";
import { mergeText } from "../src/ui/analysis/parts/steps-model.ts";
import { apiServed, expect, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const PLAN = "0c104000-0000-4000-8000-0000000000f1";
const LAMP = "0d104000-0000-4000-8000-0000000000f2";
const AGENT = "0e104000-0000-4000-8000-0000000000f3";
const SAID: Record<string, string> = {
  [PLAN]: "Grilling the plan. Every question is read aloud. The release goes out on Fridays. Nora learns by ear.",
  [LAMP]: "Grilling the lamp. The lamp in the hall turns green. Every question is read aloud. The release goes out on Mondays now.",
};

const find = (id: string, text: string, quote = text): object => ({ id, type: "fact", text, confidence: "high", about: ["quizlab"], quote });
const ENTITIES = [{ id: "quizlab", name: "QuizLab", type: "app" }];
type Told = { finds: object[]; verdicts: (signalOf: (text: string) => string) => object[] };
/** What each reading finds, and what becomes of it. */
const READINGS: Told[] = [
  { finds: [find("s1", "Every question is read aloud."), find("s2", "The release goes out on Fridays."), find("s3", "Nora learns by ear.")], verdicts: () => [] },
  {
    // The first two say one thing in two ways, so one piece is repeated twice.
    finds: [find("s1", "Every question is read aloud."), find("s2", "Questions are spoken by the app.", "question is read aloud"), find("s3", "The release goes out on Mondays.", "The release goes out on Mondays now"), find("s4", "The lamp in the hall turns green.")],
    verdicts: (signalOf) => [
      ...["s1", "s2"].map((id) => ({ find: id, verdict: "repeat", target: signalOf("Every question is read aloud.") })),
      { find: "s3", verdict: "replaces", target: signalOf("The release goes out on Fridays.") },
      { find: "s4", verdict: "new", reason: "Nothing is known of the lamp" },
    ],
  },
  { finds: [find("s1", "Every question is read aloud.")], verdicts: (signalOf) => [{ find: "s1", verdict: "repeat", target: signalOf("Every question is read aloud.") }] },
];

test.use({
  seed: {
    async into(sandbox) {
      const cwd = projectFolder(sandbox, "alpha");
      for (const [i, id] of [PLAN, LAMP].entries()) {
        const at = `2026-11-1${i + 2}T10:00:00.000Z`;
        await claudeSession(sandbox, id, prompt(SAID[id] ?? "", at, cwd) + answer({ model: "claude-opus-5-6", input: 10, at, cwd, text: "Noted." }));
      }
      await claudeSession(sandbox, AGENT, prompt("Analyse what is due", "2026-11-14T10:00:00.000Z", cwd));
      // The folder the graph goes into by default is inside this one.
      await mkdir(join(sandbox.workspace, "Knowledge"), { recursive: true });
    },
  },
});

test("what a session gave is found by the session, by its name and by what became of it, as its run tells it", async ({ backend, pomade, sandbox, manifest }) => {
  const env = { ...shimEnv(sandbox, manifest.id, await shimHome(sandbox), null), CLAUDE_CODE_SESSION_ID: AGENT };
  const command = (args: string[], stdin?: string): Promise<CommandRun> => runCommand(BUILT_COMMAND, args, env, stdin);
  const as = async <T>(args: string[], stdin?: string): Promise<T> => {
    const run = await command(args, stdin);
    expect(run, args.join(" ")).toMatchObject({ code: 0, stderr: "" });
    return JSON.parse(run.stdout) as T;
  };
  const search = async (params: GraphSearchParams): Promise<GraphFound> => (await pomade.fake.callApi(GRAPH_SEARCH_METHOD, params)) as unknown as GraphFound;
  const texts = ({ items }: GraphFound): string[] => items.map(({ text }) => text).sort();
  await apiServed(pomade, () => backend.output());
  for (const id of [PLAN, LAMP, AGENT]) await expect.poll(() => pomade.fake.callApi(SESSIONS_GET_METHOD, { id }).then(() => true, () => false), { message: backend.output(), timeout: 15_000 }).toBe(true);

  /** Take one session through all the steps. */
  const read = async (session: string, { finds, verdicts }: Told): Promise<void> => {
    const { run } = await as<RunStarted>(["analysis", "start", "--session", session, "--stream", "knowledge"]);
    const known = await search({ replaced: true });
    const signalOf = (text: string): string => known.items.find((one) => one.text === text)?.id ?? "";
    const results: Record<string, object> = {
      extract: { finds, entities: ENTITIES },
      review: { decisions: finds.map((one) => ({ find: (one as { id: string }).id, decision: "keep" })) },
      merge: { verdicts: verdicts(signalOf) },
    };
    for (const step of ["extract", "review", "merge"]) {
      const { assignment } = await as<NextAnswer>(["analysis", "next", "--run", String(run)]);
      expect(assignment).toMatchObject({ step, source: { id: session } });
      expect(await as<HandInAnswer>(["analysis", "hand-in", "--work", String(assignment?.work)], JSON.stringify(results[step]))).toMatchObject({ ok: true });
    }
    await as(["analysis", "end", "--run", String(run)]);
  };
  /** The Merge step of a session as its results tell it. */
  const merged = async (session: string): Promise<string> => {
    const { knowledge, shown } = await as<AnalysisResults>(["analysis", "results", "--session", session]);
    return mergeText(knowledge.filter(({ reading }) => reading === shown.knowledge));
  };

  const [plan, lamp, planAgain] = READINGS as [Told, Told, Told];
  await read(PLAN, plan);
  expect(await merged(PLAN)).toBe("3 new");
  expect(await search({ session: PLAN, outcome: "new" })).toMatchObject({ total: 3, sessions: [{ id: PLAN, signals: 3, inApp: true }], sessionsTotal: 1 });

  await read(LAMP, lamp);
  expect(await merged(LAMP)).toBe("1 new · 2 repeats, added as proof · 1 replaced an older one");
  const all = await search({ session: LAMP });
  expect(isGraphFound(all)).toBe(true);
  expect(texts(all)).toEqual(["Every question is read aloud.", "The lamp in the hall turns green.", "The release goes out on Mondays."]);
  expect(texts(await search({ session: LAMP, outcome: "new" }))).toEqual(["The lamp in the hall turns green."]);
  expect(texts(await search({ session: LAMP, outcome: "repeat" }))).toEqual(["Every question is read aloud."]);
  expect(texts(await search({ session: LAMP, outcome: "replaces" }))).toEqual(["The release goes out on Mondays."]);
  expect(texts(await search({ session: LAMP, text: "lamp" }))).toEqual(["The lamp in the hall turns green."]);
  // What was new in the first is new there still; of these one was replaced since.
  expect(await search({ session: PLAN, outcome: "new" })).toMatchObject({ total: 2, leftOut: { replaced: 1 } });
  expect(await search({ sessionName: "GRILLING THE" })).toMatchObject({ total: 4, sessions: [{ id: LAMP, date: "2026-11-13", signals: 3 }, { id: PLAN, date: "2026-11-12", signals: 3 }], sessionsTotal: 2 });
  expect(await search({ sessionName: "nobody" })).toMatchObject({ total: 0, items: [], sessions: [], sessionsTotal: 0 });

  // Read once more, only the last reading counts.
  await as(["analysis", "again", "--session", PLAN, "--stream", "knowledge"]);
  await read(PLAN, planAgain);
  expect(await merged(PLAN)).toBe("1 repeat, added as proof");
  expect(texts(await search({ session: PLAN, replaced: true }))).toEqual(["Every question is read aloud."]);
  expect(await search({ session: PLAN, outcome: "new", replaced: true })).toMatchObject({ total: 0 });

  const byCommand = await as<GraphFound>(["graph", "search", "--session-name", "the lamp", "--outcome", "repeat"]);
  expect([texts(byCommand), byCommand.sessions.map(({ id }) => id)]).toEqual([["Every question is read aloud."], [LAMP]]);
  expect(await command(["graph", "search", "--outcome", "added"])).toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining("one of new, repeat, replaces, contradicts") });
});
