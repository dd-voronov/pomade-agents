// What the user starts: all that waits, or the analysis of chosen sources. Those are asked for first, so that they stand first in line also when no agent
// can be started now or the start fails halfway; then an agent is started for them. A toast says what became of it.

import { useCallback, useRef, useState } from "react";
import type { HostClient } from "pomade-kit/sdk";

import type { Asked, SourceRef } from "../../../shared/analysis-runs.ts";
import type { RunNowAnswer } from "../../../shared/analysis-starting.ts";
import type { ShowToast } from "../../core/useToast.ts";
import { keyOf } from "../parts/item.ts";
import { refusalOf, whyText } from "../parts/problem.ts";
import { useRunSteps } from "./useRuns.ts";

const ALL = "all";

/** What a stream that cannot run now leaves out. */
const LEFT: Partial<Record<string, string>> = { knowledge: "Knowledge is left out", language: "Your language is left out" };

/** `again`: from its beginning, though it was read to its end; `facts`: they alone failed, and the app counts them once more, without an agent. */
export type How = "now" | "again" | "facts";

export interface Analyze {
  /** Whether a step for this one, or for all, is on its way. */
  isBusy: (source?: SourceRef) => boolean;
  runAll: () => void;
  analyze: (sources: readonly SourceRef[], how: How) => void;
}

/** Hover text: the reasons, one a line. */
const lines = (whys: readonly string[]): string | undefined => (whys.length === 0 ? undefined : whys.join("\n"));
const leftText = ({ left }: RunNowAnswer): string => left.map(({ stream }) => ` ${LEFT[stream] ?? stream} for now.`).join("");
const reasonsOf = (sources: Asked["sources"]): string[] => sources.flatMap(({ why }) => (why === null ? [] : [whyText(why)]));

/** `openIs`: where the button is that opens the agent's session, for the toasts. */
export function useAnalyze(host: HostClient, show: ShowToast, openIs = "“Open” in Analysis › Runs"): Analyze {
  const { runNow, ask, again, retry } = useRunSteps(host);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const going = useRef(new Set<string>());

  /** One step at a time for each of `keys`. */
  const step = useCallback(
    (keys: readonly string[], unchanged: string, run: () => Promise<void>): void => {
      if (keys.some((key) => going.current.has(key))) return;
      for (const key of keys) going.current.add(key);
      setBusy(new Set(going.current));
      run()
        .catch((err: unknown) => {
          const { text, title } = refusalOf(err, unchanged);
          show(text, null, title);
        })
        .finally(() => {
          for (const key of keys) going.current.delete(key);
          setBusy(new Set(going.current));
        });
    },
    [show],
  );

  const runAll = useCallback(() => {
    step([ALL], "No run was started.", async () => {
      const answer = await runNow({});
      show(`An agent works on what waits. ${openIs} shows it.${leftText(answer)}`, null, lines(answer.left.map(({ why }) => why)));
    });
  }, [step, runNow, show, openIs]);

  const analyze = useCallback<Analyze["analyze"]>(
    (sources, how) => {
      const one = sources.length === 1;
      const unchanged = how === "facts" ? "Its facts are not counted again." : one ? "It is not analyzed." : "They are not analyzed.";
      step(sources.map(keyOf), unchanged, async () => {
        const { sources: asked } = await { now: ask, again, facts: retry }[how]({ sources: [...sources] });
        const taken = asked.flatMap(({ source, why }) => (why === null ? [source] : []));
        const refused = reasonsOf(asked);
        if (taken.length === 0) return show(`${unchanged} ${refused[0] ?? ""}`.trim(), null, lines(refused));
        if (how === "facts") return show("Its facts are counted again.", null);
        const without = refused.length === 0 ? "" : ` ${refused.length} of them ${refused.length === 1 ? "is" : "are"} left out.`;
        try {
          const answer = await runNow({ sources: taken });
          show(`An agent works on ${one ? "it" : "them"}. ${openIs} shows it.${without}${leftText(answer)}`, null, lines([...refused, ...answer.left.map(({ why }) => why)]));
        } catch (err) {
          const { text, title } = refusalOf(err, `${one ? "It is" : "They are"} first in line.${without}`);
          show(text, null, lines([...refused, title]));
        }
      });
    },
    [step, ask, again, retry, runNow, show, openIs],
  );

  return { isBusy: useCallback((source) => busy.has(source === undefined ? ALL : keyOf(source)), [busy]), runAll, analyze };
}
