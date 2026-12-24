// What a method of the app's own backend answers, kept current: asked through Pomade's broker, then again on each of
// `events` and every `RENEW_MS`, since the answer also depends on the clock and the disk. While the backend does not answer,
// it asks again every second. A change made here takes the answer of its own call.

import { useCallback, useEffect, useRef, useState } from "react";
import type { HostClient, JsonValue } from "pomade-kit/sdk";

const ANSWER_TIMEOUT_MS = 5000;
const RETRY_MS = 1000;
const RENEW_MS = 30_000;

/** What to keep; the same object on every render. */
export interface Asked<T> {
  method: string;
  isAnswer: (value: unknown) => value is T;
  /** The app's own events, unqualified, that say the answer changed. */
  events: readonly string[];
}

export interface Answer<T> {
  /** `null` until the first answer. */
  value: T | null;
  /** Why the last question got no answer; `null` once one came. */
  problem: unknown;
  /** Run `call`, which changes what the method answers and resolves the answer after it (`null`: nothing changed). `shown`: what to
   *  show meanwhile. Rejects as `call` does; the answer is asked for again then. */
  change: (call: () => Promise<T | null>, shown?: (now: T) => T) => Promise<void>;
}

export function useAnswer<T>(host: HostClient, asked: Asked<T>): Answer<T> {
  const [value, setValue] = useState<T | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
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
        const next = await host.apps.call(host.welcome.appId, asked.method, {}, { timeoutMs: ANSWER_TIMEOUT_MS });
        if (cancelled) return;
        if (!asked.isAnswer(next)) throw new Error("The backend's answer was malformed.");
        setProblem(null);
        if (at === changes.current) setValue(next);
        else again = true;
      } catch (err) {
        if (cancelled) return;
        setProblem(err);
        retry = setTimeout(() => void ask(), RETRY_MS);
      } finally {
        asking = false;
        if (again && !cancelled) {
          again = false;
          void ask();
        }
      }
    };
    askRef.current = ask;

    const subscriptions = asked.events.map((event) => host.events.subscribe(`${host.welcome.appId}:${event}`, () => void ask()));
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
  }, [host, asked]);

  const change = useCallback<Answer<T>["change"]>(async (call, shown) => {
    const mine = ++changes.current;
    if (shown !== undefined) setValue((now) => (now === null ? null : shown(now)));
    try {
      const next = await call();
      if (next !== null && mine === changes.current) setValue(next);
    } catch (err) {
      void askRef.current();
      throw err;
    }
  }, []);

  return { value, problem, change };
}

/** Call `method` of the app's own backend, its answer checked. */
export async function callOwn<T>(host: HostClient, method: string, params: JsonValue, isAnswer: (value: unknown) => value is T, timeoutMs = ANSWER_TIMEOUT_MS): Promise<T> {
  const answer = await host.apps.call(host.welcome.appId, method, params, { timeoutMs });
  if (!isAnswer(answer)) throw new Error("The backend's answer was malformed.");
  return answer;
}
