// The settings behind the choice of a model, kept current: asked through Pomade's broker
// (`settings.modelChoice`), then again whenever the settings or the limits change, and every
// `RENEW_MS`, since what a start would get also depends on the clock. While the backend does not
// answer, it asks again every second. A change shows at once and is asked for again when it fails.

import { useCallback, useEffect, useRef, useState } from "react";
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

const ANSWER_TIMEOUT_MS = 5000;
const RETRY_MS = 1000;
const RENEW_MS = 30_000;

export interface ModelSettingsState {
  /** `null` until the first answer. */
  settings: ModelSettings | null;
  /** Both reject as the call does. */
  setAccount: (params: SetAccountParams) => Promise<void>;
  setLevelModel: (params: SetLevelModelParams) => Promise<void>;
}

export function useModelSettings(host: HostClient): ModelSettingsState {
  const [settings, setSettings] = useState<ModelSettings | null>(null);
  const askRef = useRef<() => Promise<void>>(() => Promise.resolve());
  /** Counts the changes made here: an answer asked for before the latest one is out of date. */
  const changes = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let asking = false;
    let again = false;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const ask = async (): Promise<void> => {
      if (asking) {
        again = true;
        return;
      }
      asking = true;
      clearTimeout(retry);
      const at = changes.current;
      try {
        const next = await host.apps.call(host.welcome.appId, SETTINGS_MODEL_CHOICE_METHOD, {}, { timeoutMs: ANSWER_TIMEOUT_MS });
        if (cancelled) return;
        if (!isModelSettings(next)) throw new Error("malformed answer");
        if (at === changes.current) setSettings(next);
        else again = true;
      } catch {
        if (!cancelled) retry = setTimeout(() => void ask(), RETRY_MS);
      } finally {
        asking = false;
        if (again && !cancelled) {
          again = false;
          void ask();
        }
      }
    };
    askRef.current = ask;

    const subscriptions = [MODELS_CHANGED_EVENT, LIMITS_CHANGED_EVENT].map((event) => host.events.subscribe(`${host.welcome.appId}:${event}`, () => void ask()));
    // Asked once the subscriptions stand, so no change after the first answer goes unheard.
    void Promise.allSettled(subscriptions).then(() => {
      if (!cancelled) void ask();
    });
    const renew = setInterval(() => void ask(), RENEW_MS);
    return () => {
      cancelled = true;
      clearTimeout(retry);
      clearInterval(renew);
      for (const subscription of subscriptions) void subscription.then((s) => s.close()).catch(() => undefined);
    };
  }, [host]);

  const change = useCallback(
    async (method: string, params: JsonValue, shown: (now: ModelSettings) => ModelSettings): Promise<void> => {
      const mine = ++changes.current;
      setSettings((now) => (now === null ? null : shown(now)));
      try {
        const next = await host.apps.call(host.welcome.appId, method, params, { timeoutMs: ANSWER_TIMEOUT_MS });
        if (!isModelSettings(next)) throw new Error("The backend's answer was malformed.");
        if (mine === changes.current) setSettings(next);
      } catch (err) {
        void askRef.current();
        throw err;
      }
    },
    [host],
  );

  const setAccount = useCallback(
    (params: SetAccountParams) =>
      change(SETTINGS_SET_ACCOUNT_METHOD, params, (now) => ({
        ...now,
        automatic: params.automatic === undefined ? now.automatic : { ...now.automatic, [params.account]: params.automatic },
        limits: { ...now.limits, accounts: now.limits.accounts.map((a) => (a.id === params.account && params.name ? { ...a, name: params.name } : a)) },
      })),
    [change],
  );
  const setLevelModel = useCallback(
    (params: SetLevelModelParams) => change(SETTINGS_SET_LEVEL_MODEL_METHOD, params, (now) => ({ ...now, levels: { ...now.levels, [params.level]: params.model } })),
    [change],
  );

  return { settings, setAccount, setLevelModel };
}
