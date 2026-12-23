// On how many calendar days of the user's a session spent anything (`sessions.usageByDay`): asked when the
// session is chosen and again when what it spent changes; while the backend does not answer, every second.

import { useEffect, useState } from "react";
import type { HostClient } from "pomade-kit/sdk";

import type { Session } from "../../shared/sessions.ts";
import { SESSIONS_USAGE_BY_DAY_METHOD, daysSpent, isUsageByDayAnswer, type UsageByDayParams } from "../../shared/usage-by-day.ts";

const ANSWER_TIMEOUT_MS = 5000;
const RETRY_MS = 1000;

/** The days of `session`; `null` while not known, and for no session. */
export function useDaysActive(host: HostClient, session: Session | null): number | null {
  const [known, setKnown] = useState<{ id: string; days: number | null } | null>(null);
  const id = session?.id ?? null;
  const spent = session === null ? "" : JSON.stringify([session.summary.tokens, session.summary.costUsd]);

  useEffect(() => {
    if (id === null) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const ask = async (): Promise<void> => {
      const params: UsageByDayParams = { ids: [id], timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
      try {
        const answer = await host.apps.call(host.welcome.appId, SESSIONS_USAGE_BY_DAY_METHOD, params, { timeoutMs: ANSWER_TIMEOUT_MS });
        if (cancelled) return;
        if (!isUsageByDayAnswer(answer)) throw new Error("malformed answer");
        const usage = answer.sessions.find((s) => s.id === id);
        setKnown({ id, days: usage === undefined ? null : daysSpent(usage.days) });
      } catch {
        if (!cancelled) retry = setTimeout(() => void ask(), RETRY_MS);
      }
    };
    void ask();
    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, [host, id, spent]);

  return known !== null && known.id === id ? known.days : null;
}
