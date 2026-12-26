// When the analysis runs by itself (docs/contracts/analysis.md "Starting an analysis"): the two Runner jobs, how much a run takes, and what "how we
// work" optimizes for.

import { useCallback } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { isAnalysisSchedule } from "../../../shared/analysis-answers.ts";
import { ANALYSIS_CHANGED_EVENT } from "../../../shared/analysis-runs.ts";
import { ANALYSIS_SCHEDULE_METHOD, ANALYSIS_SET_SCHEDULE_METHOD, type AnalysisSchedule, type SetScheduleParams } from "../../../shared/analysis-starting.ts";
import { callOwn, useAnswer, type Answer, type Asked } from "../../core/useAnswer.ts";
import { withSchedule } from "./schedule-shown.ts";

const SCHEDULE: Asked<AnalysisSchedule> = { method: ANALYSIS_SCHEDULE_METHOD, isAnswer: isAnalysisSchedule, events: [ANALYSIS_CHANGED_EVENT] };

export interface ScheduleAnswer extends Pick<Answer<AnalysisSchedule>, "value" | "problem"> {
  /** Shows at once. Rejects with the backend's reason, and what there was comes back. */
  set: (params: SetScheduleParams) => Promise<void>;
}

export function useSchedule(host: HostClient): ScheduleAnswer {
  const { value, problem, change } = useAnswer(host, SCHEDULE);
  const set = useCallback<ScheduleAnswer["set"]>(
    (params) =>
      change(
        () => callOwn(host, ANALYSIS_SET_SCHEDULE_METHOD, params, isAnalysisSchedule),
        (now) => withSchedule(now, params),
      ),
    [host, change],
  );
  return { value, problem, set };
}
