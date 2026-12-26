import type { AnalysisSchedule, SetScheduleParams } from "../../../shared/analysis-starting.ts";

/** What there is to show until the backend answers a change. Its words and the next run are the backend's to tell. */
export function withSchedule(now: AnalysisSchedule, { what, on, schedule, sessionsPerRun, aim, models, agents }: SetScheduleParams): AnalysisSchedule {
  return {
    ...now,
    [what]: { ...now[what], ...(on === undefined ? {} : { on }), ...(schedule === undefined ? {} : { schedule }) },
    ...(sessionsPerRun === undefined ? {} : { sessionsPerRun }),
    ...(aim === undefined ? {} : { aim }),
    ...(models === undefined ? {} : { models: { ...now.models, ...models } }),
    ...(agents === undefined ? {} : { agents }),
  };
}
