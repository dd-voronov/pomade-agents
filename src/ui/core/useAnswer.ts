// What a method of the app's own backend answers, kept current: asked through Pomade's broker, then again on each of
// `events` and every `renewMs`, since the answer also depends on the clock and the disk. While the backend does not answer,
// it asks again every second; one that refuses is asked again more slowly. A change made here takes the answer of its own call.
//
// `useAnswer` is for one call; `useSource` for an answer put together of several.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HostError, type HostClient, type JsonValue } from "pomade-kit/sdk";

const ANSWER_TIMEOUT_MS = 5000;
const RETRY_ABSENT_MS = 1000;
const RETRY_REFUSED_MS = 10_000;
const RENEW_MS = 30_000;

/** What to keep; the same object on every render as long as it is the same question. */
export interface Source<T> {
  ask: (host: HostClient) => Promise<T>;
  /** The app's own events, unqualified, that say the answer changed. */
  events: readonly string[];
  /** Until the first answer to this question `value` is that of the question before, and `current` is false. Absent: it is `null`. */
  keep?: boolean;
  /** Absent: 30 s. */
  renewMs?: number;
  /** For an answer that is dear and changes often: an event asks again only when this long has passed since the last question. Absent: at once. */
  apartMs?: number;
}

/** One method, asked with `params`. */
export interface Asked<T> extends Omit<Source<T>, "ask"> {
  method: string;
  /** Absent: none. */
  params?: JsonValue;
  isAnswer: (value: unknown) => value is T;
  /** How long an answer may take; absent: 5 s. */
  timeoutMs?: number;
}

export interface Answer<T> {
  /** `null` until the first answer. */
  value: T | null;
  /** `value` answers this question, and not the one before (`Source.keep`). */
  current: boolean;
  /** Why the last question got no answer; `null` once one came. */
  problem: unknown;
  /** Run `call`, which changes what is answered and resolves the answer after it (`null`: ask again). `shown`: what to
   *  show meanwhile. Rejects as `call` does; what the backend
   *  said last shows again then, and the answer is asked for again. */
  change: (call: () => Promise<T | null>, shown?: (now: T) => T) => Promise<void>;
  /** Ask again now. */
  refresh: () => void;
}

/** An answer or a failure, with the question it belongs to. */
interface Kept<T> {
  of: Source<T>;
  it: T;
}

/** Whether nobody was there to answer; else the backend itself said no. */
const isAbsent = (err: unknown): boolean => !(err instanceof HostError) || err.code === "app-absent" || err.code === "app-not-responding";

/** `null`: nothing is asked. */
export function useSource<T>(host: HostClient, source: Source<T> | null): Answer<T> {
  const [kept, setKept] = useState<Kept<T> | null>(null);
  const [failed, setFailed] = useState<{ of: Source<T>; err: unknown } | null>(null);
  const askRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const sourceRef = useRef(source);
  /** Counts the changes made here: an answer asked for before the latest one is out of date. */
  const changes = useRef(0);
  /** The last the backend said: what comes back when a change shown before its answer fails. */
  const said = useRef<Kept<T> | null>(null);

  useEffect(() => {
    sourceRef.current = source;
    if (source === null) {
      askRef.current = () => Promise.resolve();
      return;
    }
    let cancelled = false;
    let asking = false;
    let again = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let heard: ReturnType<typeof setTimeout> | undefined;
    let askedAt = 0;

    const ask = async (): Promise<void> => {
      if (asking) {
        again = true;
        return;
      }
      asking = true;
      askedAt = Date.now();
      clearTimeout(retry);
      clearTimeout(heard);
      heard = undefined;
      const at = changes.current;
      try {
        const next = await source.ask(host);
        if (cancelled) return;
        setFailed(null);
        if (at === changes.current) {
          said.current = { of: source, it: next };
          setKept(said.current);
        } else again = true;
      } catch (err) {
        if (cancelled) return;
        setFailed({ of: source, err });
        retry = setTimeout(() => void ask(), isAbsent(err) ? RETRY_ABSENT_MS : RETRY_REFUSED_MS);
      } finally {
        asking = false;
        if (again && !cancelled) {
          again = false;
          void ask();
        }
      }
    };
    askRef.current = ask;
    const onEvent = (): void => {
      const wait = askedAt + (source.apartMs ?? 0) - Date.now();
      if (wait <= 0) void ask();
      else heard ??= setTimeout(() => void ask(), wait);
    };

    const subscriptions = source.events.map((event) => host.events.subscribe(`${host.welcome.appId}:${event}`, onEvent));
    // Asked once the subscriptions stand, so no change after the first answer goes unheard.
    void Promise.allSettled(subscriptions).then(() => {
      if (!cancelled) void ask();
    });
    const renew = setInterval(() => void ask(), source.renewMs ?? RENEW_MS);
    return () => {
      cancelled = true;
      clearTimeout(retry);
      clearTimeout(heard);
      clearInterval(renew);
      for (const subscription of subscriptions) void subscription.then((s) => s.close()).catch(() => undefined);
    };
  }, [host, source]);

  const change = useCallback<Answer<T>["change"]>(async (call, shown) => {
    const mine = ++changes.current;
    const of = sourceRef.current;
    if (shown !== undefined) setKept((now) => (now === null || now.of !== of ? now : { of, it: shown(now.it) }));
    try {
      const next = await call();
      if (next === null) void askRef.current();
      else if (of !== null && of === sourceRef.current) {
        said.current = { of, it: next };
        if (mine === changes.current) setKept(said.current);
      }
    } catch (err) {
      // The question asked now may go unanswered for the same reason, so it is not waited for.
      const before = said.current;
      if (shown !== undefined && mine === changes.current && before !== null && before.of === sourceRef.current) setKept(before);
      void askRef.current();
      throw err;
    }
  }, []);
  const refresh = useCallback(() => void askRef.current(), []);

  const current = source !== null && kept?.of === source;
  return {
    value: kept !== null && (current || (source?.keep ?? false)) ? kept.it : null,
    current,
    problem: failed !== null && failed.of === source ? failed.err : null,
    change,
    refresh,
  };
}

/** `null`: nothing is asked. */
export function useAnswer<T>(host: HostClient, asked: Asked<T> | null): Answer<T> {
  const source = useMemo<Source<T> | null>(() => {
    if (asked === null) return null;
    const { method, params, isAnswer, timeoutMs, ...rest } = asked;
    return { ...rest, ask: (from) => callOwn(from, method, params ?? {}, isAnswer, timeoutMs) };
  }, [asked]);
  return useSource(host, source);
}

/** Call `method` of the app's own backend, its answer checked. */
export async function callOwn<T>(host: HostClient, method: string, params: JsonValue, isAnswer: (value: unknown) => value is T, timeoutMs = ANSWER_TIMEOUT_MS): Promise<T> {
  const answer = await host.apps.call(host.welcome.appId, method, params, { timeoutMs });
  if (!isAnswer(answer)) throw new Error("The backend's answer was malformed.");
  return answer;
}
