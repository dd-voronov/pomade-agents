// Choosing a model by difficulty and remaining limits (ARCHITECTURE §3.10, docs/contracts/models-and-limits.md "Model
// choice") as the UI, the backend and other apps know it: the levels and the models they stand for, what
// `models.choose` takes and answers, and the settings behind it.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import { isLimitsAnswer, type LimitsAnswer } from "./limits.ts";

/** Answers `ModelChoice` for `ChooseParams`. Never waits for a read of the limits. */
export const MODELS_CHOOSE_METHOD = "models.choose";

/** Answers `ModelSettings`: the settings the choice follows, and what a start would get now. */
export const SETTINGS_MODEL_CHOICE_METHOD = "settings.modelChoice";
/** Renames an account or turns its switch (`SetAccountParams`); answers `ModelSettings`. */
export const SETTINGS_SET_ACCOUNT_METHOD = "settings.setAccount";
/** Sets the model of a level (`SetLevelModelParams`); answers `ModelSettings`. */
export const SETTINGS_SET_LEVEL_MODEL_METHOD = "settings.setLevelModel";

/** Published by the backend, unqualified, whenever the settings behind the choice or the models of a Codex account change; payload `ModelsChanged`. */
export const MODELS_CHANGED_EVENT = "models.changed";

/** How difficult the work is. `premium` is reached only by a request that names it. */
export const LEVELS = ["low", "medium", "high", "premium"] as const;
export type Level = (typeof LEVELS)[number];

/** The level of a request that names none. */
export const DEFAULT_LEVEL: Level = "medium";

/** What a level is called on the screens and in a reason. */
export const LEVEL_NAMES: Record<Level, string> = { low: "Simple", medium: "Normal", high: "Hard", premium: "On demand" };

/** The models a level can stand for: Claude Code's aliases, each the latest of its family. */
export const LEVEL_MODELS = ["haiku", "sonnet", "opus", "fable"] as const;
export type LevelModel = (typeof LEVEL_MODELS)[number];

export const MODEL_NAMES: Record<LevelModel, string> = { haiku: "Haiku", sonnet: "Sonnet", opus: "Opus", fable: "Fable" };

export type LevelMap = Record<Level, LevelModel>;

/** The map until the user changes it. */
export const STARTING_MAP: LevelMap = { low: "haiku", medium: "sonnet", high: "opus", premium: "fable" };

/** The longest name an account can be given. */
export const ACCOUNT_NAME_MAX = 24;

export type ChooseParams = {
  /** A Pomade project id, or the Workspace project's: only agents it offers are chosen, hidden ones never. Absent: no such bound. */
  project?: string;
  /** Absent: `DEFAULT_LEVEL`. Not looked at when `model` is given. */
  level?: Level;
  /** Roster ids the choice is made among; absent: every signed-in Claude agent that is not hidden. */
  agents?: string[];
  /** This model and no other: an alias or a full name, as `claude --model` takes it. */
  model?: string;
};

/** How the chosen account stands for the model, best first:
 *  - `room` — lasts through its resets at the pace so far
 *  - `conserve` — would run out before a reset at the pace so far
 *  - `near-floor` — a tenth or less is left
 *  - `unknown` — no usable reading, or none its pace can be told from */
export const BANDS = ["room", "conserve", "near-floor", "unknown"] as const;
export type Band = (typeof BANDS)[number];

/** Why this model: the level's own, another level's because the asked one's is used up, or named by the caller. */
export type ChosenCode = "level" | "fallback" | "named";

/** Why nothing was chosen:
 *  - `used-up` — every account that may be used has spent its limits for every model that would do
 *  - `none-automatic` — agents are signed in, but none of their accounts may be used automatically
 *  - `not-signed-in` — no candidate is signed in to a Claude subscription
 *  - `not-read-yet` — who the candidates are signed in as is not known (yet)
 *  - `not-in-project` — the named project offers none of the candidates
 *  - `codex-unsupported` — every candidate is a Codex agent, which cannot be started this way yet
 *  - `unknown-model` — the named model is not a Claude model the app knows
 *  - `settings-unusable` — `settings.yaml` cannot be read, so which accounts may be used is not known */
export const REFUSED_CODES = ["used-up", "none-automatic", "not-signed-in", "not-read-yet", "not-in-project", "codex-unsupported", "unknown-model", "settings-unusable"] as const;
export type RefusedCode = (typeof REFUSED_CODES)[number];

export type ModelChosen = {
  chosen: true;
  /** Roster id. */
  agent: string;
  /** What to start it on: an alias, or the named model as given. */
  model: string;
  /** The agent's account, an id of `limits.list`. */
  account: string;
  /** The level whose model it is; `null` for a named model. */
  level: Level | null;
  code: ChosenCode;
  band: Band;
  /** The share left of the limit with the least left, 0 to 100, unrounded; `null` when it is not known. */
  leftPercent: number | null;
  /** One plain sentence; holds no e-mail. */
  reason: string;
};

export type ModelRefused = {
  chosen: false;
  code: RefusedCode;
  /** ISO 8601: when the first of the spent limits that would allow a start is back; `null` when none is known. */
  resetsAt: string | null;
  /** One plain sentence; holds no e-mail. */
  reason: string;
};

export type ModelChoice = ModelChosen | ModelRefused;

export type ModelSettings = {
  /** Why the settings cannot be changed now; `null` while they can. */
  off: string | null;
  levels: LevelMap;
  /** By account id: it may be chosen automatically. Claude accounts only. */
  automatic: Record<string, boolean>;
  /** What `models.choose` answers now for each level alone. */
  now: Record<Level, ModelChoice>;
  /** The accounts, as `limits.list` answers them. */
  limits: LimitsAnswer;
};

export type SetAccountParams = {
  /** An id of `limits.list`. */
  account: string;
  /** `null` or empty: its automatic name again. */
  name?: string | null;
  /** Claude accounts only. */
  automatic?: boolean;
};

export type SetLevelModelParams = { level: Level; model: LevelModel };

/** `models.changed` payload: ask `settings.modelChoice`, or `roster.options`, again. */
export type ModelsChanged = { epoch: string; revision: number };

export const isLevel = (value: unknown): value is Level => (LEVELS as readonly unknown[]).includes(value);
export const isLevelModel = (value: unknown): value is LevelModel => (LEVEL_MODELS as readonly unknown[]).includes(value);

/** The model a name stands for — an alias, a full name (`claude-opus-5-6`), one with a suffix
 *  (`opus[1m]`), a provider's word (`Fable`); `null` when it names none of `LEVEL_MODELS`. */
export function modelOf(name: string): LevelModel | null {
  const words = name.toLowerCase().split(/[^a-z]+/);
  return LEVEL_MODELS.find((model) => words.includes(model)) ?? null;
}

/** Why `name` (trimmed, not empty) cannot be an account's; `null` when it can. An e-mail is kept in no file. */
export function accountNameProblem(name: string): string | null {
  if (/[\r\n]/.test(name) || name.length > ACCOUNT_NAME_MAX) return `A name is one line of at most ${ACCOUNT_NAME_MAX} characters.`;
  return name.includes("@") ? "A name cannot be an e-mail address: names are kept in the settings file." : null;
}

// ── Checks for values that crossed the broker ──────────────────────────────

type Shape = Record<string, unknown>;

const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";

/** True for a well-formed `models.choose` answer. */
export function isModelChoice(value: unknown): value is ModelChoice {
  if (!isObject(value) || !isText(value.reason)) return false;
  if (value.chosen === false) return (REFUSED_CODES as readonly unknown[]).includes(value.code) && (value.resetsAt === null || isText(value.resetsAt));
  return (
    value.chosen === true &&
    isText(value.agent) &&
    isText(value.model) &&
    isText(value.account) &&
    (value.level === null || isLevel(value.level)) &&
    (value.code === "level" || value.code === "fallback" || value.code === "named") &&
    (BANDS as readonly unknown[]).includes(value.band) &&
    (value.leftPercent === null || typeof value.leftPercent === "number")
  );
}

/** True for a well-formed `settings.modelChoice` answer. */
export function isModelSettings(value: unknown): value is ModelSettings {
  if (!isObject(value)) return false;
  const { off, levels, automatic, now, limits } = value;
  return (
    (off === null || isText(off)) &&
    isObject(levels) &&
    LEVELS.every((level) => isLevelModel(levels[level])) &&
    isObject(automatic) &&
    Object.values(automatic).every((on) => typeof on === "boolean") &&
    isObject(now) &&
    LEVELS.every((level) => isModelChoice(now[level])) &&
    isLimitsAnswer(limits)
  );
}
