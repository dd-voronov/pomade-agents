// What the sessions cost and took in a period (docs/contracts/session-reads.md "Numbers"), in the user's own days and weeks.

import { useMemo } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { ANALYSIS_CHANGED_EVENT } from "../../../shared/analysis-runs.ts";
import { SESSIONS_NUMBERS_METHOD, isNumbersAnswer, type NumbersAnswer, type NumbersPeriod } from "../../../shared/numbers.ts";
import { SESSIONS_CHANGED_EVENT } from "../../../shared/sessions.ts";
import { useAnswer, type Answer, type Asked } from "../../core/useAnswer.ts";

/** Every session is added up, and while agents work one of them changes all the time. */
const TIMEOUT_MS = 20_000;
const APART_MS = 5000;

/** `project`: a project's id, `null` for every session. While another period is added up, the numbers before stay (`current`). */
export function useNumbers(host: HostClient, period: NumbersPeriod, project: string | null): Answer<NumbersAnswer> {
  const asked = useMemo<Asked<NumbersAnswer>>(() => {
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    return {
      method: SESSIONS_NUMBERS_METHOD,
      params: { period, timeZone, ...(project === null ? {} : { project }) },
      isAnswer: isNumbersAnswer,
      // The second: what was not counted yet is.
      events: [SESSIONS_CHANGED_EVENT, ANALYSIS_CHANGED_EVENT],
      apartMs: APART_MS,
      keep: true,
      timeoutMs: TIMEOUT_MS,
    };
  }, [period, project]);
  return useAnswer(host, asked);
}
