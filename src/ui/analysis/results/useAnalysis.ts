// What the part Analysis of a session's panel asks and starts: the one line about a session, how often a habit was found in all sessions, and
// an analysis by hand, of one session or several.

import { useCallback, useMemo } from "react";
import { HostError, type HostClient } from "pomade-kit/sdk";

import { isAnalysisGlance } from "../../../shared/analysis-answers.ts";
import { ANALYSIS_CHANGED_EVENT, ANALYSIS_GLANCE_METHOD, type AnalysisGlance, type Asked as Outcome, type LanguageFind, type SourceRef } from "../../../shared/analysis-runs.ts";
import { ANALYSIS_LANGUAGE_METHOD, type LanguageFinds } from "../../../shared/language.ts";
import { useAnswer, type Answer, type Asked } from "../../core/useAnswer.ts";
import type { ShowToast } from "../../core/useToast.ts";
import { useRunSteps } from "../data/useRuns.ts";
import { countText } from "../parts/format.ts";
import { refusalOf } from "../parts/problem.ts";
import { capital, type How } from "./results-model.ts";

/** `null`: nothing is asked. */
export function useGlance(host: HostClient, session: string | null): Answer<AnalysisGlance> {
  const asked = useMemo<Asked<AnalysisGlance> | null>(
    () => (session === null ? null : { method: ANALYSIS_GLANCE_METHOD, params: { kind: "session", id: session }, isAnswer: isAnalysisGlance, events: [ANALYSIS_CHANGED_EVENT] }),
    [session],
  );
  return useAnswer(host, asked);
}

type Habits = Pick<LanguageFinds, "habits">;
const isHabits = (v: unknown): v is Habits =>
  typeof v === "object" && v !== null && "habits" in v && Array.isArray(v.habits) && v.habits.every((one: unknown) => typeof one === "object" && one !== null && "habit" in one && typeof one.habit === "string" && "times" in one && typeof one.times === "number");
/** Of the finds the last one only: the habits count all of them. */
const HABITS: Asked<Habits> = { method: ANALYSIS_LANGUAGE_METHOD, params: { limit: 1 }, isAnswer: isHabits, events: [ANALYSIS_CHANGED_EVENT] };

/** How often a find's habit was found in all sessions and documents so far; at least as often as in this place. `wanted`: false: it is not asked. */
export function useHabitTimes(host: HostClient, wanted: boolean): (find: LanguageFind) => number {
  const { value } = useAnswer(host, wanted ? HABITS : null);
  return useMemo(() => {
    const keyOf = (type: string, habit: string): string => `${type} ${habit.toLowerCase()}`;
    const times = new Map(value?.habits.map((one) => [keyOf(one.type, one.habit), one.times]));
    return ({ type, habit, times: here }) => Math.max(here, (habit === null ? undefined : times.get(keyOf(type, habit))) ?? 0);
  }, [value]);
}

/** The backend names each stream before its reason; the first one says enough. */
const firstReason = (why: string): string => capital(why.split("; ")[0]?.replace(/^\w+: /, "") ?? why);

/** Starts an analysis of sessions, and tells what became of it in a toast. An agent reads them in a tab of its own, which does not come to the front.
 *  When no run can start now, one that goes on, or the next one, takes them first. */
export function useAnalyze(host: HostClient, show: ShowToast): (ids: readonly string[], how: How) => Promise<void> {
  const steps = useRunSteps(host);
  return useCallback(
    async (ids, how) => {
      const sources = ids.map((id): SourceRef => ({ kind: "session", id }));
      const [it, are] = ids.length === 1 ? ["it", "It is"] : ["them", `${countText(ids.length, "session")} are`];
      const leftOut = (outcome: Outcome["sources"]): { text: string; title?: string } => {
        const left = outcome.filter(({ why }) => why !== null);
        return left.length === 0 ? { text: "" } : { text: `. ${left.length} of them ${left.length === 1 ? "is" : "are"} left out`, title: left.map(({ why }) => firstReason(why ?? "")).join("\n") };
      };
      try {
        if (how === "facts") {
          await steps.retry({ sources });
          return show("The app counts them again", null);
        }
        try {
          const { sources: outcome } = await steps.runNow({ sources, background: true, ...(how === "again" ? { again: true } : {}) });
          const { text, title } = leftOut(outcome);
          return show(`An agent reads ${it} now, in a tab of its own${text}`, null, title);
        } catch (err) {
          if (!(err instanceof HostError) || err.code !== "not-ready") throw err;
          const { sources: outcome } = await (how === "again" ? steps.again({ sources }) : steps.ask({ sources }));
          const [first] = outcome;
          if (outcome.every(({ why }) => why !== null)) return show(`Nothing was started. ${firstReason(first?.why ?? err.message)}`, null, first?.why ?? err.message);
          const { text, title } = leftOut(outcome);
          show(`${are} read next. ${err.message}${text}`, null, title ?? err.message);
        }
      } catch (err) {
        const { text, title } = refusalOf(err, "Nothing was started.");
        show(text, null, title);
      }
    },
    [steps, show],
  );
}
