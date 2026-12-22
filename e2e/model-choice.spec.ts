// Choosing a model by difficulty and remaining limits (ARCHITECTURE §3.10, T-053): what another app gets
// from `models.choose`, and Settings › Accounts and › Models by difficulty — names, switches, the map
// and the preview, kept in `settings.yaml` with no e-mail. The accounts are the stand-in `claude`'s
// (`harness/fake-claude.ts`). `CHOICE_SHOTS=<folder>` also writes screenshots.

import { mkdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { FrameLocator, Page } from "@playwright/test";
import type { JsonValue } from "pomade-kit/protocol";

import { BUILT_BACKEND } from "../harness/app.ts";
import { spawnBackend, type BackendProcess } from "../harness/backend-process.ts";
import { BUILT_IN, claudeLimits, fakeClaude, inMs, type FakeClaude } from "../harness/fake-claude.ts";
import { chatgptAccount, codexLimit, codexLimits, fakeCodex, month, type FakeCodex } from "../harness/fake-codex.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import type { Sandbox } from "../harness/sandbox.ts";
import { LIMITS_LIST_METHOD, LIMITS_REFRESH_METHOD, isLimitsAnswer, type LimitsAnswer } from "../src/shared/limits.ts";
import { MODELS_CHOOSE_METHOD, isModelChoice, type ChooseParams, type ModelChoice } from "../src/shared/model-choice.ts";
import { expect, test, type Shell } from "./fixtures.ts";
import { ROSTER_PROJECTS, seedRoster } from "./roster-fixtures.ts";

const SHOTS = process.env.CHOICE_SHOTS;
if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true });

/** The tab beside the 44 px strip and the 240 px side panel of the fake Pomade's window. */
const CHROME = 284;
const ME = "me@example.com";
const WORK = "me@work.example";
const FOLDERS = ["claude-broken", "claude-coder", "claude-libra", "claude-personal", "claude-pm", "claude-translation-quality-evaluation-harness-agent"];
const PERSONAL = [BUILT_IN, "claude-libra"];
const HOUR = 60 * 60_000;

const settingsFile = (sandbox: Sandbox): string => join(sandbox.workspace, "Apps", "pomade-agents", "settings.yaml");
const settingsText = (sandbox: Sandbox): Promise<string> => readFile(settingsFile(sandbox), "utf8").catch(() => "");

async function shoot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, `T-053-${name}.png`) });
}

/** The limits once a round has ended. */
async function settled(pomade: FakePomade, backend?: BackendProcess): Promise<LimitsAnswer> {
  let last: JsonValue = null;
  await expect
    .poll(
      async () => {
        last = await pomade.fake.callApi(LIMITS_LIST_METHOD).catch((err: unknown) => String(err));
        return isLimitsAnswer(last) && !last.reading && last.checkedAt !== null;
      },
      { message: `limits.list\n${backend?.output() ?? ""}`, timeout: 15_000 },
    )
    .toBe(true);
  return last as unknown as LimitsAnswer;
}
async function readAgain(pomade: FakePomade): Promise<LimitsAnswer> {
  await settled(pomade);
  await pomade.fake.callApi(LIMITS_REFRESH_METHOD);
  return settled(pomade);
}

/** What Crew, another app, is answered. */
async function choose(pomade: FakePomade, params: ChooseParams): Promise<ModelChoice> {
  const answer = await pomade.fake.callApi(MODELS_CHOOSE_METHOD, params, { from: "pomade-crew" });
  if (!isModelChoice(answer)) throw new Error(`not a models.choose answer: ${JSON.stringify(answer)}`);
  expect(answer.reason).not.toContain("@");
  return answer;
}

async function openSettings(page: Page, openShell: (page: Page) => Promise<Shell>, width = 856): Promise<{ tab: FrameLocator; panel: FrameLocator }> {
  await page.setViewportSize({ width: width + CHROME, height: 830 });
  const { panel, tabFrame } = await openShell(page);
  await panel.getByTestId("open-roster").click();
  const tab = tabFrame("agents");
  await tab.getByTestId("view-settings").click();
  await expect(tab.getByTestId("level-low")).toBeVisible();
  return { tab, panel };
}

/** The roster of `roster-fixtures.ts`, every agent signed out but those `signIn` signs in. */
const seed = (signIn: (claude: FakeClaude, codex: FakeCodex) => Promise<void>, settings?: string) => ({
  async into(sandbox: Sandbox) {
    await seedRoster(sandbox);
    const claude = await fakeClaude(sandbox);
    for (const agent of [BUILT_IN, ...FOLDERS]) await claude.signedOut(agent);
    const codex = await fakeCodex(sandbox);
    await codex.signedOut(BUILT_IN);
    await signIn(claude, codex);
    if (settings === undefined) return;
    await mkdir(join(settingsFile(sandbox), ".."), { recursive: true });
    await writeFile(settingsFile(sandbox), settings);
  },
});

test.use({ pomadeSeed: { projects: ROSTER_PROJECTS, activeProject: "agents" } });

test.describe("one account", () => {
  test.use({
    seed: seed(async (claude) => {
      await claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(15, 2, 0));
      await claude.signedIn("claude-libra", { email: ME }, claudeLimits(15, 2, 0));
    }),
  });

  test("another app gets the agent, the model and the reason; with the account spent it gets the refusal and the reset", async ({ pomade, sandbox, backend }) => {
    const { accounts } = await settled(pomade, backend);
    expect(await choose(pomade, { level: "high" })).toEqual({
      chosen: true,
      agent: "claude",
      model: "opus",
      account: accounts[0]?.id,
      level: "high",
      code: "level",
      band: "room",
      leftPercent: 85,
      reason: "Opus is the model for Hard; claude: 85% left.",
    });
    expect(await choose(pomade, { level: "low", agents: ["claude-libra"] })).toMatchObject({ agent: "claude-libra", model: "haiku" });
    expect(await choose(pomade, { model: "claude-opus-5-6" })).toMatchObject({ model: "claude-opus-5-6", code: "named", level: null });
    expect(await choose(pomade, { agents: ["codex"] })).toMatchObject({ chosen: false, code: "codex-unsupported" });
    expect(await choose(pomade, { agents: ["claude-coder"] })).toMatchObject({ chosen: false, code: "not-signed-in" });
    await expect(choose(pomade, { agents: ["claude-nobody"] })).rejects.toMatchObject({ code: "not-found" });
    await expect(choose(pomade, { level: "hard" } as unknown as ChooseParams)).rejects.toMatchObject({ code: "invalid-params" });

    const back = inMs(2 * HOUR);
    const claude = await fakeClaude(sandbox);
    await claude.signedIn(BUILT_IN, { email: ME }, claudeLimits({ used: 100, resets: back }, 46, 31));
    // A read under way is not waited for: the answer is from the limits as last read.
    await claude.slow(BUILT_IN, "usage", 2);
    await pomade.fake.callApi(LIMITS_REFRESH_METHOD);
    expect(await choose(pomade, {})).toMatchObject({ chosen: true, model: "sonnet" });
    await settled(pomade);
    expect(await choose(pomade, { level: "high" })).toEqual({ chosen: false, code: "used-up", resetsAt: back, reason: "The limits for Opus and Sonnet are used up on claude." });
    expect(await choose(pomade, { model: "opus" })).toMatchObject({ chosen: false, code: "used-up", resetsAt: back });
  });

  test("Settings shows it with its switch on, and what each difficulty would get; another model or switch changes the choice at once", async ({ page, openShell, pomade, sandbox, backend }) => {
    await settled(pomade, backend);
    const { tab } = await openSettings(page, openShell);
    const account = tab.getByTestId("account");
    await expect(account).toHaveCount(1);
    await expect(account).toContainText("ClaudeClaude Max · me@example.comclaude, claude-libra");
    await expect(account.getByTestId("account-automatic")).toHaveAttribute("aria-checked", "true");
    await expect(tab.getByTestId("level-now")).toHaveText(["Haiku on Claude", "Sonnet on Claude", "Opus on Claude", "Fable on Claude"]);
    await expect(tab.getByTestId("accounts")).toContainText("Allow automatic starts");
    await expect(tab.getByTestId("levels-not-connected")).toHaveText("Not connected yet");

    await tab.getByTestId("level-low").getByTestId("level-model").selectOption("Opus");
    await expect(tab.getByTestId("level-low").getByTestId("level-now")).toHaveText("Opus on Claude");
    expect(await choose(pomade, { level: "low" })).toMatchObject({ model: "opus", code: "level" });
    await account.getByTestId("account-automatic").click();
    await expect(tab.getByTestId("level-now").first()).toHaveText("No account may be used");
    expect(await choose(pomade, { agents: ["claude"] })).toMatchObject({ chosen: false, code: "none-automatic", resetsAt: null });
    expect(await settingsText(sandbox)).toMatch(/^levels:\n {2}low: opus\n/m);
    expect(await settingsText(sandbox)).toMatch(/^accounts:\n {2}claude-[0-9a-f]{16}:\n {4}automatic: false\n/m);

    // A hand edit of the file is followed.
    await writeFile(settingsFile(sandbox), (await settingsText(sandbox)).replace("automatic: false", "automatic: true"));
    await expect(account.getByTestId("account-automatic")).toHaveAttribute("aria-checked", "true");
    await expect(tab.getByTestId("level-now").first()).toHaveText("Opus on Claude");
  });

  test("a second account starts off; both switches and names outlive a sign-out and a restart", async ({ pomade, sandbox, backend }) => {
    await settled(pomade);
    await expect.poll(() => settingsText(sandbox)).toContain("automatic: true");
    const claude = await fakeClaude(sandbox);
    // The first signs out as the second comes: the second is alone, and still not the first.
    await claude.signedOut(BUILT_IN);
    await claude.signedOut("claude-libra");
    await claude.signedIn("claude-coder", { email: WORK }, claudeLimits(8, 12, 0));
    const second = (await readAgain(pomade)).accounts[0]?.id ?? "";
    expect(await choose(pomade, {})).toMatchObject({ chosen: false, code: "none-automatic" });
    await expect.poll(() => settingsText(sandbox)).toContain(`${second}:\n    automatic: false`);
    await pomade.fake.callApi("settings.setAccount", { account: second, name: "Work" });

    await backend.stop();
    const again = spawnBackend(sandbox, { entry: BUILT_BACKEND, pomade });
    try {
      await claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(60, 50, 0));
      const { accounts } = await readAgain(pomade);
      expect(accounts.map((a) => a.name)).toEqual([ME, "Work"]);
      expect(await choose(pomade, {})).toMatchObject({ agent: "claude" });
      expect(await choose(pomade, { agents: ["claude-coder"] })).toMatchObject({ code: "none-automatic" });
      const text = await settingsText(sandbox);
      expect(text).not.toContain("@");
    } finally {
      await again.stop();
    }
  });
});

test.describe("two accounts", () => {
  test.use({
    seed: seed(async (claude) => {
      await claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(40, 41, 22));
      await claude.signedIn("claude-coder", { email: WORK, plan: "team" }, claudeLimits(8, 12, 0));
      await claude.signedIn("claude-pm", { email: WORK, plan: "team" }, claudeLimits(8, 12, 0));
    }),
  });

  test("a name given in Settings shows everywhere the account does; Escape keeps the old one, an empty one brings the automatic one back", async ({ page, openShell, pomade, sandbox, backend }) => {
    await settled(pomade);
    const { tab, panel } = await openSettings(page, openShell);
    const names = tab.getByTestId("account-name");
    const input = tab.getByTestId("account-name-input");
    await expect(names).toHaveText([ME, WORK]);
    await expect(tab.getByTestId("account-automatic").nth(0)).toHaveAttribute("aria-checked", "true");
    await expect(tab.getByTestId("account-automatic").nth(1)).toHaveAttribute("aria-checked", "false");

    // Saved as it stands, an automatic name stays automatic: the e-mail reaches no file.
    await tab.getByTestId("account-rename").nth(0).click();
    await expect(input).toBeFocused();
    await input.press("Enter");
    await expect(input).toHaveCount(0);
    await expect(tab.getByTestId("account-rename").nth(0)).toBeFocused();
    await tab.getByTestId("account-rename").nth(1).click();
    await input.fill("Work");
    await shoot(page, "renaming");
    await input.press("Enter");
    await expect(names).toHaveText([ME, "Work"]);
    await tab.getByTestId("account-rename").nth(0).click();
    await input.fill("Personal");
    // Leaving the field saves.
    await tab.getByRole("heading", { name: "Accounts" }).click();
    await expect(names).toHaveText(["Personal", "Work"]);
    await expect(tab.getByTestId("level-now").first()).toHaveText("Haiku on Personal");
    // The page shows a name before it is written down.
    await expect.poll(async () => (await settled(pomade)).accounts.map((a) => a.name)).toEqual(["Personal", "Work"]);
    expect((await choose(pomade, {})).reason).toBe("Sonnet is the model for Normal; Personal: 59% left.");
    await expect(panel.getByTestId("limits-account-toggle").first()).toContainText("Personal");
    await tab.getByTestId("view-roster").click();
    await expect(tab.getByTestId("limits-block")).toContainText(["Personal", "Work"]);
    await expect(tab.getByTestId("agent-account-claude-coder")).toContainText("Work");
    await tab.getByTestId("view-settings").click();

    // With both on, the one with the most left gets the work.
    await tab.getByTestId("account-automatic").nth(1).click();
    await expect(tab.getByTestId("level-now")).toHaveText(["Haiku on Work", "Sonnet on Work", "Opus on Work", "Fable on Work"]);
    expect(await choose(pomade, { level: "premium" })).toMatchObject({ agent: "claude-coder", model: "fable" });

    await tab.getByTestId("account-rename").nth(1).click();
    await input.fill("Nothing");
    await input.press("Escape");
    await expect(names).toHaveText(["Personal", "Work"]);
    await tab.getByTestId("account-rename").nth(1).click();
    await input.fill("me@home.example");
    await input.press("Enter");
    await expect(tab.getByTestId("toast-text")).toHaveText("The account was not renamed. A name cannot be an e-mail address: names are kept in the settings file.");
    await expect(names).toHaveText(["Personal", "Work"]);
    await tab.getByTestId("account-rename").nth(1).click();
    await input.fill("");
    await input.press("Enter");
    await expect(names).toHaveText(["Personal", WORK]);
    expect(await settingsText(sandbox)).not.toContain("@");
    expect(await settingsText(sandbox)).not.toContain("Work");
    expect(backend.output()).not.toContain("@");
  });
});

test.describe("a Claude and a Codex account", () => {
  test.use({
    seed: seed(async (claude, codex) => {
      for (const agent of PERSONAL) await claude.signedIn(agent, { email: ME }, claudeLimits(40, 41, 22));
      await codex.signedIn(BUILT_IN, ME, codexLimits(codexLimit(month(3))));
    }),
  });

  test("Codex's has a name and no switch, and never gets a start, however much it has left", async ({ page, openShell, pomade, sandbox, backend }) => {
    const { accounts } = await settled(pomade, backend);
    expect(accounts.map((a) => a.provider)).toEqual(["claude", "codex"]);
    const { tab, panel } = await openSettings(page, openShell);
    const names = tab.getByTestId("account-name");
    await expect(names).toHaveText(["Claude", "Codex"]);
    await expect(tab.getByTestId("account").nth(1)).toContainText(`ChatGPT Go · ${ME}`);
    await expect(tab.getByTestId("account-automatic")).toHaveCount(1);
    await expect(tab.getByTestId("level-now")).toHaveText(["Haiku on Claude", "Sonnet on Claude", "Opus on Claude", "Fable on Claude"]);
    await shoot(page, "codex-w856");
    await page.setViewportSize({ width: 400 + CHROME, height: 830 });
    await shoot(page, "codex-w400");

    await tab.getByTestId("account-rename").nth(1).click();
    await tab.getByTestId("account-name-input").fill("Side work");
    await tab.getByTestId("account-name-input").press("Enter");
    await expect.poll(async () => (await settled(pomade)).accounts.map((a) => a.name)).toEqual(["Claude", "Side work"]);
    await expect(panel.getByTestId("limits-account-toggle").nth(1)).toContainText("Side work");

    expect(await choose(pomade, {})).toMatchObject({ chosen: true, agent: "claude", account: accounts[0]?.id });
    expect(await choose(pomade, { agents: ["codex"] })).toMatchObject({ chosen: false, code: "codex-unsupported", resetsAt: null });
    const claude = await fakeClaude(sandbox);
    for (const agent of PERSONAL) await claude.signedOut(agent);
    // Codex now names nobody: another account than before, with its own name.
    await (await fakeCodex(sandbox)).answers(BUILT_IN, "account", chatgptAccount(null));
    const after = (await readAgain(pomade)).accounts;
    expect(after).toMatchObject([{ provider: "codex", name: "Codex", email: null }]);
    expect(await choose(pomade, {})).toMatchObject({ chosen: false, code: "not-signed-in" });
    await expect(tab.getByTestId("level-now").first()).toHaveText("No Claude account is signed in");
    await tab.getByTestId("account-rename").click();
    await tab.getByTestId("account-name-input").fill("Nameless");
    await tab.getByTestId("account-name-input").press("Enter");
    await expect.poll(async () => (await settled(pomade)).accounts.map((a) => a.name)).toEqual(["Nameless"]);
    expect(await settingsText(sandbox)).not.toContain("@");
  });
});

test.describe("a settings file that cannot be read", () => {
  test.use({ seed: seed((claude) => claude.signedIn(BUILT_IN, { email: ME }, claudeLimits(15, 2, 0)), "accounts: [\n") });

  test("starts nothing on a guess, says why, and is not written over", async ({ page, openShell, pomade, sandbox, backend }) => {
    await settled(pomade, backend);
    const refused = await choose(pomade, {});
    expect(refused).toMatchObject({ chosen: false, code: "settings-unusable" });
    expect(refused.reason).toContain("Apps/pomade-agents/settings.yaml cannot be used");
    const { tab } = await openSettings(page, openShell);
    await expect(tab.getByTestId("folders-off")).toHaveCount(1);
    await expect(tab.getByTestId("models-off")).toHaveCount(0);
    await expect(tab.getByTestId("level-now").first()).toHaveText("The settings cannot be read");
    for (const id of ["account-rename", "account-automatic", "level-model"]) await expect(tab.getByTestId(id).first()).toBeDisabled();
    await expect(pomade.fake.callApi("settings.setLevelModel", { level: "low", model: "opus" })).rejects.toMatchObject({ code: "not-ready" });
    expect(await settingsText(sandbox)).toBe("accounts: [\n");
    await shoot(page, "unusable");
  });
});

/** The prototype's scenes of Settings, with its numbers and names. */
const SCENES: { name: string; seed: (claude: FakeClaude) => Promise<void>; widths: number[]; now: (string | RegExp)[] }[] = [
  {
    name: "now",
    seed: async (claude) => {
      for (const agent of PERSONAL) await claude.signedIn(agent, { email: ME }, claudeLimits(15, 2, 0));
    },
    widths: [856, 400],
    now: ["Haiku on Personal", "Sonnet on Personal", "Opus on Personal", "Fable on Personal"],
  },
  {
    name: "two",
    seed: async (claude) => {
      for (const agent of PERSONAL) await claude.signedIn(agent, { email: ME }, claudeLimits(64, 41, 22));
      for (const agent of ["claude-coder", "claude-pm"]) await claude.signedIn(agent, { email: WORK, plan: "team" }, claudeLimits(8, 12, 0));
    },
    widths: [856, 400, 316],
    now: ["Haiku on Personal", "Sonnet on Personal", "Opus on Personal", "Fable on Personal"],
  },
  {
    name: "low",
    seed: async (claude) => {
      for (const agent of PERSONAL) await claude.signedIn(agent, { email: ME }, claudeLimits(93, 78, 100));
    },
    widths: [856, 400],
    now: ["Haiku on Personallittle left", "Sonnet on Personallittle left", "Opus on Personallittle left", "Opus on PersonalFable is used up"],
  },
  {
    name: "spent",
    seed: async (claude) => {
      for (const agent of PERSONAL) await claude.signedIn(agent, { email: ME }, claudeLimits(100, 46, 31));
    },
    widths: [856, 400],
    now: Array.from({ length: 4 }, () => /^Waits until .*\d\d:\d\d$/),
  },
  { name: "none", seed: () => Promise.resolve(), widths: [856, 400], now: Array.from({ length: 4 }, () => "No account is signed in") },
];

for (const scene of SCENES) {
  test.describe(`the scene "${scene.name}"`, () => {
    test.use({ seed: seed(scene.seed) });

    test("shows what a start would get, inside the tab at every width", async ({ page, openShell, pomade, backend }) => {
      const { accounts } = await settled(pomade, backend);
      const names = ["Personal", "Work"];
      for (const [i, { id }] of accounts.entries()) await pomade.fake.callApi("settings.setAccount", { account: id, name: names[i] ?? null });
      const { tab } = await openSettings(page, openShell);
      for (const width of scene.widths) {
        await page.setViewportSize({ width: width + CHROME, height: 830 });
        await expect(tab.getByTestId("level-now")).toHaveText(scene.now);
        await expect(tab.getByTestId("no-accounts")).toHaveCount(accounts.length === 0 ? 1 : 0);
        for (const id of ["accounts", "levels"]) expect(await tab.getByTestId(id).evaluate((el) => el.scrollWidth - el.clientWidth), `${id} at ${width}px`).toBe(0);
        const overlap = await tab.getByTestId("level-low").evaluate((row) => {
          const boxes = [...row.children].map((el) => ({ wide: el.scrollWidth - el.clientWidth, box: el.getBoundingClientRect() }));
          return boxes.some(({ wide }, i) => wide > 0 && i !== 1) || boxes.some(({ box: a }, i) => boxes.slice(i + 1).some(({ box: b }) => a.right > b.left && b.right > a.left && a.bottom > b.top && b.bottom > a.top));
        });
        expect(overlap, `a level's row at ${width}px`).toBe(false);
        await shoot(page, `${scene.name}-w${width}`);
      }
    });
  });
}
