// What a Claude Code agent can run on: the models and the effort levels, kept here and in
// `model-choice.ts` (`LEVEL_MODELS`, the one list of models) alone, so a new one is added in one place.
//
// Two lists of efforts, since Claude Code takes them in two places that differ: the levels saved in
// `settings.json`, which the agent's page writes, and `claude --effort`, which another app starts with.

import { LEVEL_MODELS, type LevelModel } from "./model-choice.ts";

/** The default models the agent's page offers, the strongest first: Claude Code's aliases, each the latest
 *  of its family. A model the file names that is not here is still shown and kept. */
export const CLAUDE_MODEL_CHOICES: readonly LevelModel[] = [...LEVEL_MODELS].reverse();

/** The model each alias stands for on the Anthropic API
 *  (https://code.claude.com/docs/en/model-config "Model aliases"). */
export const CLAUDE_ALIASES: Record<LevelModel, string> = {
  haiku: "claude-haiku-5-5",
  sonnet: "claude-sonnet-5-6",
  opus: "claude-opus-5-6",
  fable: "claude-fable-5-2",
};

/** A model's major and minor version. */
export type ModelVersion = readonly [major: number, minor: number];

/** The first version of each family that ignores the top-level `effortLevel` of the user's `settings.json`
 *  and takes its level from `modelSettings` alone
 *  (https://code.claude.com/docs/en/settings-reference "effortLevel"). */
export const OWN_EFFORT_SINCE: Record<LevelModel, ModelVersion> = {
  haiku: [5, 5],
  sonnet: [5, 5],
  opus: [5, 5],
  fable: [5, 2],
};

/** The values `effortLevel` takes, in a `modelSettings` entry and at the top level: `max` is not one of them
 *  (https://code.claude.com/docs/en/model-config "Adjust effort level"). */
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh"] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

export function isEffortLevel(value: unknown): value is EffortLevel {
  return (EFFORT_LEVELS as readonly unknown[]).includes(value);
}

const EVERY_EFFORT = ["low", "medium", "high", "xhigh", "max"] as const;

/** The efforts `claude --effort` takes for each alias, by the model it stands for (`CLAUDE_ALIASES`)
 *  (https://code.claude.com/docs/en/model-config "Adjust effort level"). `ultracode`,
 *  which the flag takes too, is a way of working and not an effort. */
export const CLAUDE_EFFORTS: Record<LevelModel, readonly string[]> = {
  haiku: EVERY_EFFORT,
  sonnet: EVERY_EFFORT,
  opus: EVERY_EFFORT,
  fable: EVERY_EFFORT,
};
