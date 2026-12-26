// What the sessions cost and took by period (T-088), through the API over the built backend: each part of a session counts on the day it
// happened, with its sub-agents', whatever the session's kind and status; the facts are counted in the background from the app's copies.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { BUILT_BACKEND } from "../harness/app.ts";
import { spawnBackend } from "../harness/backend-process.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { SESSIONS_NUMBERS_METHOD, isNumbersAnswer, type NumbersAnswer, type NumbersParams } from "../src/shared/numbers.ts";
import { SESSIONS_SET_STATUS_METHOD } from "../src/shared/sessions.ts";
import { expect, test } from "./fixtures.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";

const LONG = "0c088000-0000-4000-8000-000000000001";
const TRIAL = "0c088000-0000-4000-8000-000000000002";
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

let now = 0;
const ago = (ms: number): string => new Date(now - ms).toISOString();

/** Opus 5.6: $20 per million output tokens; the 10 input tokens of a turn are next to nothing. */
const turn = (at: string, output: number, cwd: string, model = "claude-opus-5-6"): string => answer({ model, input: 10, output, at, cwd });

async function seed(sandbox: Sandbox): Promise<void> {
  now = Date.now();
  const cwd = projectFolder(sandbox, "alpha");
  // Begun 45 days ago, for $3 and 10 minutes; taken up two days ago, for $1 and 5 minutes, after which its sub-agent worked for 20 more, for $2.
  const transcript = await claudeSession(
    sandbox,
    LONG,
    prompt("Start the quiz import", ago(45 * DAY), cwd) + turn(ago(45 * DAY - 10 * MIN), 150_000, cwd) + prompt("Now finish it", ago(2 * DAY), cwd) + turn(ago(2 * DAY - 5 * MIN), 50_000, cwd),
  );
  const subAgents = join(transcript.slice(0, -".jsonl".length), "subagents");
  await mkdir(subAgents, { recursive: true });
  const side = (line: string): string => `${JSON.stringify({ ...(JSON.parse(line) as object), isSidechain: true })}\n`;
  await writeFile(join(subAgents, "agent-a1.jsonl"), side(prompt("Check the cards", ago(2 * DAY - 5 * MIN), cwd)) + side(turn(ago(2 * DAY - 25 * MIN), 100_000, cwd)));
  // In a temporary folder, so of the kind Test; on a model nobody knows the price of.
  await claudeSession(sandbox, TRIAL, prompt("Try it", ago(2 * DAY), "/private/tmp/trial") + turn(ago(2 * DAY - MIN), 1000, "/private/tmp/trial", "claude-of-tomorrow"));
}

async function numbers(pomade: FakePomade, params: Omit<NumbersParams, "timeZone">): Promise<NumbersAnswer> {
  const got: unknown = await pomade.fake.callApi(SESSIONS_NUMBERS_METHOD, { ...params, timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone });
  if (!isNumbersAnswer(got)) throw new Error(`malformed ${SESSIONS_NUMBERS_METHOD} answer: ${JSON.stringify(got)}`);
  return got;
}

test.use({ seed: { into: seed } });

test("counts what was spent, worked and written in the period, from copies the backend counts by itself", async ({ pomade, backend }) => {
  const ask = (params: Omit<NumbersParams, "timeZone">): Promise<NumbersAnswer> => numbers(pomade, params);
  // Test's session gets no copy: it is the one that stays uncounted.
  await expect.poll(() => ask({ period: "all" }).then(({ indexing, total, uncounted }) => [indexing, total.uncounted, uncounted], () => null), { message: backend.output(), timeout: 20_000 }).toEqual([false, 1, { waiting: 0, failed: 0, withoutCopy: 1, behind: 0 }]);

  const month = await ask({ period: "30-days", project: "alpha" });
  expect(month).toMatchObject({
    total: { costUsd: expect.closeTo(3, 2) as unknown, workMs: 25 * MIN, subAgentsMs: 20 * MIN, messages: 1, words: 3, sessions: 1, uncounted: 0 },
    before: { total: { costUsd: expect.closeTo(3, 2) as unknown, workMs: 10 * MIN, messages: 1, words: 4, sessions: 1 } },
    split: "kind",
    expensive: [{ id: LONG, whole: { costUsd: expect.closeTo(6, 2) as unknown }, standsOut: [] }],
  });
  expect(month.weeks).toHaveLength(12);
  // All of the last twelve weeks, so what is within the 30 days and the $3 of 45 days ago.
  const parts = month.weeks.flatMap((week) => week.parts);
  expect([new Set(parts.map(({ key }) => key)), parts.reduce((sum, { workMs }) => sum + workMs, 0)]).toEqual([new Set(["yours"]), 35 * MIN]);
  expect([month.weeks.at(-1)?.inPeriod, month.weeks[0]?.inPeriod]).toEqual(["whole", "none"]);

  const all = await ask({ period: "all" });
  expect(all.total.unpricedTokens).toEqual({ input: 10, output: 1000, cacheRead: 0, cacheWrite: 0 });
  expect(all.models.find(({ model }) => model === "claude-of-tomorrow")).toMatchObject({ costUsd: null, unpricedTokens: { input: 10, output: 1000 } });
  expect(all.projects.find(({ project }) => project === "alpha")).toMatchObject({ costUsd: expect.closeTo(6, 2) as unknown, workMs: 35 * MIN });
});

test("counts a session whatever its status", async ({ pomade, backend }) => {
  const cost = (): Promise<number | null> => numbers(pomade, { period: "all", project: "alpha" }).then(({ indexing, total }) => (indexing ? null : total.costUsd), () => null);
  await expect.poll(cost, { message: backend.output(), timeout: 10_000 }).toBeCloseTo(6, 2);
  await expect.poll(() => pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [LONG], status: "done-skip" }).then(() => true, () => false), { message: backend.output() }).toBe(true);
  expect(await cost()).toBeCloseTo(6, 2);
});

test("goes on after a restart with what it had counted", async ({ pomade, sandbox, backend }) => {
  const words = (): Promise<number> => numbers(pomade, { period: "30-days", project: "alpha" }).then(({ total }) => (total.uncounted === 0 ? total.words : -1), () => -1);
  await expect.poll(words, { message: backend.output(), timeout: 20_000 }).toBe(3);
  await expect.poll(() => numbers(pomade, { period: "all" }).then(({ uncounted }) => uncounted.waiting), { message: backend.output(), timeout: 20_000 }).toBe(0);
  expect(await backend.stop()).toMatchObject({ code: 0, killed: false });
  // A number no counting would give: whoever tells it read it here.
  const db = new DatabaseSync(join(sandbox.workspace, "Apps", "pomade-agents", "analysis.sqlite"));
  db.exec("UPDATE session_facts SET details = replace(details, '\"words\":3', '\"words\":333')");
  expect(db.prepare("SELECT count(*) AS counted FROM progress WHERE stream = 'facts' AND state = 'read' AND attempts = 0").get()).toEqual(db.prepare("SELECT count(*) AS counted FROM session_facts").get());
  db.close();
  const again = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade });
  try {
    await expect.poll(words, { message: again.output(), timeout: 20_000 }).toBe(333);
  } finally {
    await again.stop();
  }
});
