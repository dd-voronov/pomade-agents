// The settings behind the choice of a model, kept current (`useAnswer.ts`): asked again when the settings or the
// limits change. A change shows at once.

import { useCallback } from "react";
import type { HostClient, JsonValue } from "pomade-kit/sdk";

import { LIMITS_CHANGED_EVENT } from "../../shared/limits.ts";
import {
  MODELS_CHANGED_EVENT,
  SETTINGS_MODEL_CHOICE_METHOD,
  SETTINGS_SET_ACCOUNT_METHOD,
  SETTINGS_SET_LEVEL_MODEL_METHOD,
  isModelSettings,
  type ModelSettings,
  type SetAccountParams,
  type SetLevelModelParams,
} from "../../shared/model-choice.ts";
import { callOwn, useAnswer, type Asked } from "../core/useAnswer.ts";

const ASKED: Asked<ModelSettings> = { method: SETTINGS_MODEL_CHOICE_METHOD, isAnswer: isModelSettings, events: [MODELS_CHANGED_EVENT, LIMITS_CHANGED_EVENT] };

export interface ModelSettingsState {
  /** `null` until the first answer. */
  settings: ModelSettings | null;
  /** Both reject as the call does. */
  setAccount: (params: SetAccountParams) => Promise<void>;
  setLevelModel: (params: SetLevelModelParams) => Promise<void>;
}

export function useModelSettings(host: HostClient): ModelSettingsState {
  const { value: settings, change } = useAnswer(host, ASKED);
  const set = useCallback(
    (method: string, params: JsonValue, shown: (now: ModelSettings) => ModelSettings) => change(() => callOwn(host, method, params, isModelSettings), shown),
    [host, change],
  );

  const setAccount = useCallback(
    (params: SetAccountParams) =>
      set(SETTINGS_SET_ACCOUNT_METHOD, params, (now) => ({
        ...now,
        automatic: params.automatic === undefined ? now.automatic : { ...now.automatic, [params.account]: params.automatic },
        limits: { ...now.limits, accounts: now.limits.accounts.map((a) => (a.id === params.account && params.name ? { ...a, name: params.name } : a)) },
      })),
    [set],
  );
  const setLevelModel = useCallback(
    (params: SetLevelModelParams) => set(SETTINGS_SET_LEVEL_MODEL_METHOD, params, (now) => ({ ...now, levels: { ...now.levels, [params.level]: params.model } })),
    [set],
  );

  return { settings, setAccount, setLevelModel };
}
