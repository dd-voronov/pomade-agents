// What another app is told it can start in a project (T-055): `roster.options` with every agent of the
// project, its models, efforts, account and limits, and `models.choose` with that project saying the same of
// each. The accounts are the stand-in `claude`'s and `codex`'s (`harness/fake-claude.ts`, `fake-codex.ts`).

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { BackendProcess } from "../harness/backend-process.ts";
import { BUILT_IN, claudeLimits, fakeClaude, inMs } from "../harness/fake-claude.ts";
import { codexLimit, codexLimits, codexModel, codexModels, fakeCodex, month } from "../harness/fake-codex.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { LIMITS_LIST_METHOD, LIMITS_REFRESH_METHOD, isLimitsAnswer } from "../src/shared/limits.ts";
import { LEVEL_MODELS, MODELS_CHOOSE_METHOD, isModelChoice, type ChooseParams, type ModelChoice } from "../src/shared/model-choice.ts";
import { ROSTER_OPTIONS_METHOD, isStartOptions, type StartOptions, type StartOptionsParams } from "../src/shared/start-options.ts";
import { expect, test } from "./fixtures.ts";
import { ROSTER_PROJECTS, seedRoster } from "./roster-fixtures.ts";

const CREW = { from: "pomade-crew" };
const ME = "me@example.com";
const WORK = "me@work.example";
const EVERY = ["low", "medium", "high", "xhigh", "max"];
const HOUR = 60 * 60_000;
const sessionBack = inMs(2 * HOUR);

/** The project `pomade` offers claude, claude-coder, claude-pm and codex, and not claude-personal. */
const PROJECT = "pomade";

async function options(pomade: FakePomade, params: StartOptionsParams): Promise<StartOptions> {
  const answer = await pomade.fake.callApi(ROSTER_OPTIONS_METHOD, params, CREW);
  if (!isStartOptions(answer)) throw new Error(`not a roster.options answer: ${JSON.stringify(answer)}`);
  expect(JSON.stringify(answer)).not.toContain("@");
  return answer;
}

async function choose(pomade: FakePomade, params: ChooseParams): Promise<ModelChoice> {
  const answer = await pomade.fake.callApi(MODELS_CHOOSE_METHOD, params, CREW);
  if (!isModelChoice(answer)) throw new Error(`not a models.choose answer: ${JSON.stringify(answer)}`);
  expect(JSON.stringify(answer)).not.toContain("@");
  return answer;
}

async function settled(pomade: FakePomade, backend: BackendProcess): Promise<void> {
  await expect
    .poll(
      async () => {
        const last = await pomade.fake.callApi(LIMITS_LIST_METHOD).catch((err: unknown) => String(err));
        return isLimitsAnswer(last) && !last.reading && last.checkedAt !== null;
      },
      { message: backend.output(), timeout: 15_000 },
    )
    .toBe(true);
}

test.use({
  pomadeSeed: { projects: ROSTER_PROJECTS, activeProject: PROJECT },
  seed: {
    async into(sandbox: Sandbox) {
      await seedRoster(sandbox, { sessions: false });
      const codexProfile = join(sandbox.workspace, "Apps", "pomade-agents", "agents", "codex", "agent.yaml");
      await writeFile(codexProfile, (await readFile(codexProfile, "utf8")).replace("hidden: true", "hidden: false"));
      const claude = await fakeClaude(sandbox);
      await claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(40, 41, 100));
      await claude.signedIn("claude-personal", { email: ME }, claudeLimits(40, 41, 100));
      await claude.signedOut("claude-coder");
      await claude.signedIn("claude-pm", { email: WORK, plan: "team" }, claudeLimits({ used: 100, resets: sessionBack }, 12, 0));
      const codex = await fakeCodex(sandbox);
      await codex.answers(BUILT_IN, "models", codexModels([codexModel("gpt-example", "GPT Example", EVERY), codexModel("gpt-secret", "Secret", ["low"], { hidden: true })], "p2"));
      await codex.answers(BUILT_IN, "models.p2", codexModels([codexModel("gpt-example-mini", "GPT Example Mini", ["low"])]));
      await codex.signedIn(BUILT_IN, ME, codexLimits(codexLimit(month(3))));
    },
  },
});

test("another app reads a project's roster, and the choice for that project agrees with it on every agent and model", async ({ pomade, backend }) => {
  await settled(pomade, backend);
  await expect.poll(async () => (await options(pomade, { project: PROJECT })).agents.find(({ provider }) => provider === "codex")?.models?.length, { message: backend.output() }).toBe(2);
  const work = (await options(pomade, { project: PROJECT })).agents.find(({ agent }) => agent === "claude-pm")?.account ?? "";
  expect((await options(pomade, { project: PROJECT })).agents.find(({ agent }) => agent === "claude-pm")?.blocked?.code).toBe("none-automatic");
  await pomade.fake.callApi("settings.setAccount", { account: work, name: "Work", automatic: true });
  await expect.poll(async () => (await options(pomade, { project: PROJECT })).accounts.map(({ name, automatic }) => [name, automatic])).toEqual([[null, true], ["Work", true], [null, null]]);

  const offered = await options(pomade, { project: PROJECT });
  expect(offered).toMatchObject({ project: PROJECT, reading: false, checkedAt: expect.any(String) as unknown });
  expect(offered.agents.map(({ agent, blocked }) => [agent, blocked?.code ?? null, blocked?.resetsAt ?? null])).toEqual([
    ["claude", null, null],
    ["codex", "codex-unsupported", null],
    ["claude-coder", "not-signed-in", null],
    ["claude-pm", "used-up", sessionBack],
  ]);
  const [builtIn, codex, coder] = offered.agents;
  expect(builtIn?.models?.map(({ model, name, efforts, blocked }) => [model, name, efforts, blocked?.code ?? null])).toEqual([
    ["haiku", "Haiku", EVERY, null],
    ["sonnet", "Sonnet", EVERY, null],
    ["opus", "Opus", EVERY, null],
    ["fable", "Fable", EVERY, "used-up"],
  ]);
  expect(codex?.models?.map(({ model, name, efforts }) => [model, name, efforts])).toEqual([["gpt-example", "GPT Example", EVERY], ["gpt-example-mini", "GPT Example Mini", ["low"]]]);
  expect(coder).toMatchObject({ account: null, blocked: { reason: "claude-coder is not signed in." } });
  expect(offered.accounts.map(({ id, provider, known }) => [id, provider, known])).toEqual([[builtIn?.account, "claude", true], [work, "claude", true], [codex?.account, "codex", true]]);

  for (const { agent, blocked, models } of offered.agents.filter(({ provider }) => provider === "claude")) {
    for (const model of LEVEL_MODELS) {
      const choice = await choose(pomade, { project: PROJECT, agents: [agent], model });
      const option = models?.find((m) => m.model === model);
      expect(option?.blocked?.code ?? null, `${agent} on ${model}`).toBe(choice.chosen ? null : choice.code);
      expect(option?.blocked?.resetsAt ?? null).toBe(choice.chosen ? null : choice.resetsAt);
      expect(option?.leftPercent).toBe(choice.chosen ? choice.leftPercent : null);
    }
    expect(blocked === null).toBe(agent === "claude");
  }
  expect(await choose(pomade, { project: PROJECT, agents: ["codex"] })).toMatchObject({ code: "codex-unsupported" });

  // An agent the project does not offer is in neither, and any other project's start is not touched by this one's.
  expect(await choose(pomade, { project: PROJECT, agents: ["claude-personal"], model: "opus" })).toEqual({ chosen: false, code: "not-in-project", resetsAt: null, reason: "The project does not offer claude-personal." });
  expect(await choose(pomade, { agents: ["claude-personal"], model: "opus" })).toMatchObject({ chosen: true, agent: "claude-personal" });
  expect(await choose(pomade, { project: PROJECT, model: "opus" })).toMatchObject({ chosen: true, agent: "claude", model: "opus" });
});

test("without a project, and for the Workspace project, the project roster is the roster's list; a project that is not there is an error", async ({ pomade, backend }) => {
  await settled(pomade, backend);
  const listed = ((await pomade.fake.callApi("roster.list", {})) as unknown as { agents: { id: string }[] }).agents.map(({ id }) => id);
  expect(listed).toContain("claude-personal");
  for (const params of [{}, { project: "__workspace__" }]) expect((await options(pomade, params)).agents.map(({ agent }) => agent)).toEqual(listed);
  for (const method of [ROSTER_OPTIONS_METHOD, MODELS_CHOOSE_METHOD]) await expect(pomade.fake.callApi(method, { project: "nowhere" }, CREW)).rejects.toMatchObject({ code: "not-found" });
});

test("both answer from what was read last while a read is under way, and models that cannot be read are unknown with the limits untouched", async ({ pomade, sandbox, backend }) => {
  await settled(pomade, backend);
  const claude = await fakeClaude(sandbox);
  const codex = await fakeCodex(sandbox);
  await claude.slow(BUILT_IN, "usage", 3);
  // Another account, whose models have never been read.
  await codex.refuses(BUILT_IN, "models", "no models");
  await codex.signedIn(BUILT_IN, WORK, codexLimits(codexLimit(month(9))));
  await pomade.fake.callApi(LIMITS_REFRESH_METHOD);
  const during = await options(pomade, { project: PROJECT });
  expect(during.reading).toBe(true);
  expect(during.agents[0]).toMatchObject({ agent: "claude", blocked: null });
  expect(await choose(pomade, { project: PROJECT, model: "opus" })).toMatchObject({ chosen: true, agent: "claude" });
  await settled(pomade, backend);
  await expect.poll(() => backend.output()).toContain("could not read the models of the account of codex: codex refused model/list");
  const after = await options(pomade, { project: PROJECT });
  expect(after.agents[1]).toMatchObject({ agent: "codex", models: null });
  expect(after.accounts.find(({ provider }) => provider === "codex")).toMatchObject({ state: "ok", windows: [{ usedPercent: 9 }] });
});
