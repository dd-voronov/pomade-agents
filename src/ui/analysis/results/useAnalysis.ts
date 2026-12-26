// What the part Analysis of a session's panel asks: the one line about a session, and how often a habit was found in all sessions.

import { useMemo } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { isAnalysisGlance } from "../../../shared/analysis-answers.ts";
import { ANALYSIS_CHANGED_EVENT, ANALYSIS_GLANCE_METHOD, type AnalysisGlance, type LanguageFind } from "../../../shared/analysis-runs.ts";
import { ANALYSIS_LANGUAGE_METHOD, type LanguageFinds } from "../../../shared/language.ts";
import { useAnswer, type Answer, type Asked } from "../../core/useAnswer.ts";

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
