// The agents that agent providers reported (`provider.agents`), kept current in the UI: asked through
// Pomade's broker, then again at every `provider.changed`. While the backend does not answer, the UI
// asks again every second.

import { useEffect, useState } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { PROVIDER_AGENTS_METHOD, PROVIDER_CHANGED_EVENT, isProviderAgentsAnswer, type ReportedAgent } from "../../shared/providers.ts";

const ANSWER_TIMEOUT_MS = 5000;
const RETRY_MS = 1000;

/** Every provider's agent, present or not (`ReportedAgent.present`); `null` until the first answer. */
export function useProviderAgents(host: HostClient): readonly ReportedAgent[] | null {
  const [agents, setAgents] = useState<readonly ReportedAgent[] | null>(null);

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
        const answer = await host.apps.call(host.welcome.appId, PROVIDER_AGENTS_METHOD, {}, { timeoutMs: ANSWER_TIMEOUT_MS });
        if (cancelled) return;
        if (!isProviderAgentsAnswer(answer)) throw new Error("malformed answer");
        setAgents(answer.agents);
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

    const subscription = host.events.subscribe(`${host.welcome.appId}:${PROVIDER_CHANGED_EVENT}`, () => void ask());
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
  }, [host]);

  return agents;
}
