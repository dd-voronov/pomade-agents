// What the user starts from the Runs page: all that waits, or one source. One source is asked for first, so it is read by the next run also when
// no agent can be started now; then an agent is started for it. A toast says what became of it.

import { useCallback, useRef, useState } from "react";
import type { HostClient } from "pomade-kit/sdk";

import type { ListItem, SourceRef } from "../../../shared/analysis-runs.ts";
import type { RunNowAnswer } from "../../../shared/analysis-starting.ts";
import type { ShowToast } from "../../core/useToast.ts";
import { useRunSteps } from "../data/useRuns.ts";
import { refusalOf } from "../parts/problem.ts";
import { keyOf, whyText } from "./runs-model.ts";

const ALL = "all";

/** What a stream that cannot run now leaves out. */
const LEFT: Partial<Record<string, string>> = { knowledge: "Knowledge is left out", language: "Your language is left out" };
const leftText = ({ left }: RunNowAnswer): string => left.map(({ stream }) => ` ${LEFT[stream] ?? stream} for now.`).join("");
const whys = ({ left }: RunNowAnswer): string | undefined => (left.length === 0 ? undefined : left.map(({ why }) => why).join("\n"));

export interface Analyze {
  /** Whether a step for this one, or for all, is on its way. */
  isBusy: (source?: SourceRef) => boolean;
  runAll: () => void;
  /** `again`: from its beginning, though it was read to its end. `runs`: a run is on already. */
  one: (source: SourceRef, how: { again?: boolean; runs: boolean }) => void;
  /** Its facts alone failed: the app counts them once more, without an agent. */
  countAgain: (source: SourceRef) => void;
}

/** Only the facts of `item` failed. */
export const onlyFactsFailed = ({ streams }: ListItem): boolean => streams.filter(({ state }) => state === "failed").every(({ stream }) => stream === "facts");

export function useAnalyze(host: HostClient, show: ShowToast): Analyze {
  const { runNow, ask, again: readAgain, retry } = useRunSteps(host);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const going = useRef(new Set<string>());

  /** One step at a time for each key. */
  const step = useCallback(
    (key: string, unchanged: string, run: () => Promise<void>): void => {
      if (going.current.has(key)) return;
      going.current.add(key);
      setBusy(new Set(going.current));
      run()
        .catch((err: unknown) => {
          const { text, title } = refusalOf(err, unchanged);
          show(text, null, title);
        })
        .finally(() => {
          going.current.delete(key);
          setBusy(new Set(going.current));
        });
    },
    [show],
  );

  const runAll = useCallback(() => {
    step(ALL, "No run was started.", async () => {
      const answer = await runNow({ background: true });
      show(`An agent reads what waits, in a tab of the Workspace.${leftText(answer)}`, null, whys(answer));
    });
  }, [step, runNow, show]);

  const one = useCallback<Analyze["one"]>(
    (source, { again = false, runs }) => {
      step(keyOf(source), "It is not analyzed.", async () => {
        const [asked] = (await (again ? readAgain : ask)({ sources: [source] })).sources;
        if (asked !== undefined && asked.why !== null) {
          show(`It is not analyzed. ${whyText(asked.why)}`, null, asked.why);
          return;
        }
        if (runs) {
          show("It is first in line: a run is on already.", null);
          return;
        }
        try {
          const answer = await runNow({ sources: [source], background: true });
          show(`An agent reads it, in a tab of the Workspace.${leftText(answer)}`, null, whys(answer));
        } catch (err) {
          const { text, title } = refusalOf(err, "It is first in line for the next run.");
          show(text, null, title);
        }
      });
    },
    [step, ask, readAgain, runNow, show],
  );

  const countAgain = useCallback(
    (source: SourceRef) => {
      step(keyOf(source), "Its facts are not counted again.", async () => {
        const [asked] = (await retry({ sources: [source] })).sources;
        show(asked === undefined || asked.why === null ? "Its facts are counted again." : `Its facts are not counted again. ${whyText(asked.why)}`, null);
      });
    },
    [step, retry, show],
  );

  return { isBusy: useCallback((source) => busy.has(source === undefined ? ALL : keyOf(source)), [busy]), runAll, one, countAgain };
}
