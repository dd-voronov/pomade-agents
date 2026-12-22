// The accounts' limits in a frame, kept current: asked through Pomade's broker (`limits.list`), then
// again whenever the backend's `limits.changed` says a newer revision is out. While the backend
// does not answer, the frame asks again every second.

import { useCallback, useEffect, useRef, useState } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { LIMITS_CHANGED_EVENT, LIMITS_LIST_METHOD, LIMITS_REFRESH_METHOD, isLimitsAnswer, isLimitsChanged, type LimitsAnswer } from "../../shared/limits.ts";

const ANSWER_TIMEOUT_MS = 5000;
const RETRY_MS = 1000;

export interface LimitsRead {
  /** `null` until the first answer. */
  answer: LimitsAnswer | null;
  /** Have the limits read now; the answers that follow say how it goes. */
  refresh: () => void;
}

export function useLimits(host: HostClient): LimitsRead {
  const [answer, setAnswer] = useState<LimitsAnswer | null>(null);
  const held = useRef<LimitsAnswer | null>(null);

  /** Take `next` unless a newer one of the same backend run is held already. */
  const take = useCallback((next: LimitsAnswer) => {
    if (held.current !== null && held.current.epoch === next.epoch && held.current.revision > next.revision) return;
    held.current = next;
    setAnswer(next);
  }, []);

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
      try {
        const next = await host.apps.call(host.welcome.appId, LIMITS_LIST_METHOD, {}, { timeoutMs: ANSWER_TIMEOUT_MS });
        if (cancelled) return;
        if (!isLimitsAnswer(next)) throw new Error("malformed answer");
        take(next);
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

    const subscription = host.events.subscribe(`${host.welcome.appId}:${LIMITS_CHANGED_EVENT}`, (payload) => {
      if (!isLimitsChanged(payload)) return;
      if (held.current === null || held.current.epoch !== payload.epoch || held.current.revision < payload.revision) void ask();
    });
    // Asked once the subscription stands, so no change after the first answer goes unheard.
    void subscription.then(
      () => ask(),
      () => ask(),
    );
    return () => {
      cancelled = true;
      clearTimeout(retry);
      void subscription.then((s) => s.close()).catch(() => undefined);
    };
  }, [host, take]);

  const refresh = useCallback(() => {
    host.apps
      .call(host.welcome.appId, LIMITS_REFRESH_METHOD, {}, { timeoutMs: ANSWER_TIMEOUT_MS })
      .then((next) => {
        if (isLimitsAnswer(next)) take(next);
      })
      // A backend that is away is what the Background line says.
      .catch(() => undefined);
  }, [host, take]);

  return { answer, refresh };
}
