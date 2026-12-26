// The methods by which an analysis is started (docs/contracts/analysis.md "Starting an analysis"): params are checked here, what they mean is `analysis/starting/`'s.

import type { ApiHandler } from "pomade-kit/sdk";

import {
  AIMS,
  ANALYSIS_AGAIN_METHOD,
  ANALYSIS_RUN_METHOD,
  ANALYSIS_SCHEDULE_METHOD,
  ANALYSIS_SET_SCHEDULE_METHOD,
  START_KINDS,
  isAim,
  isStartKind,
  type Aim,
  type RunNowParams,
  type ScheduleFields,
  type SetScheduleParams,
  type StartKind,
} from "../../shared/analysis-starting.ts";
import { ANALYSIS_LEADS_METHOD, ANALYSIS_STOP_METHOD } from "../../shared/analysis-leads.ts";
import type { AnalysisService } from "../analysis/runs/service.ts";
import type { LeadsRead } from "../analysis/leads/read.ts";
import type { RunNow } from "../analysis/starting/run-now.ts";
import type { Schedules } from "../analysis/starting/schedules.ts";
import { agentsOf, answering, askParams, isObject, limitOf, paramsOf, sourcesOf, textOf, wrong } from "./analysis-api.ts";

export interface AnalysisStarting {
  service: Pick<AnalysisService, "again">;
  runNow: Pick<RunNow, "run">;
  leads: Pick<LeadsRead, "read" | "stop">;
  schedules: Pick<Schedules, "read" | "set">;
}

type Params = Record<string, unknown>;

function whatOf({ what }: Params): StartKind {
  if (!isStartKind(what)) throw wrong(`"what" must be ${START_KINDS.join(" or ")}`);
  return what;
}
function flag<K extends string>(params: Params, key: K): Partial<Record<K, boolean>> {
  const value = params[key];
  if (value === undefined) return {};
  if (typeof value !== "boolean") throw wrong(`"${key}" must be true or false`);
  return { [key]: value } as Record<K, boolean>;
}
function aimOf({ aim }: Params): { aim?: Aim } {
  if (aim === undefined) return {};
  if (!isAim(aim)) throw wrong(`"aim" must be one of ${AIMS.join(", ")}`);
  return { aim };
}

function runParams(raw: unknown): RunNowParams {
  const params = paramsOf(raw);
  return {
    ...(params.what === undefined ? {} : { what: whatOf(params) }),
    ...(params.sources === undefined ? {} : { sources: sourcesOf(params) }),
    ...limitOf(params, "limit"),
    ...flag(params, "again"),
    ...aimOf(params),
    ...(params.agent === undefined ? {} : { agent: textOf(params, "agent") }),
  };
}

function setParams(raw: unknown): SetScheduleParams {
  const params = paramsOf(raw);
  const what = whatOf(params);
  const { schedule } = params;
  if (schedule !== undefined && !isObject(schedule)) throw wrong('"schedule" must be an object as the schedule of a Runner job has it, like { "daily": { "at": "3:00" } }');
  if (params.sessionsPerRun !== undefined && what !== "sessions") throw wrong('"sessionsPerRun" goes with what: sessions');
  if (params.aim !== undefined && what !== "work") throw wrong('"aim" goes with what: work');
  const change = {
    ...flag(params, "on"),
    ...(schedule === undefined ? {} : { schedule: schedule as ScheduleFields }),
    ...limitOf(params, "sessionsPerRun"),
    ...aimOf(params),
    ...agentsOf(params),
  };
  if (Object.keys(change).length === 0) throw wrong('nothing to set: give one of "on", "schedule", "sessionsPerRun", "aim", "models", "agents"');
  return { what, ...change };
}

/** `starting`: `null` when no workspace is open. */
export function analysisStartingHandlers(starting: AnalysisStarting | null): Record<string, ApiHandler> {
  const answer = answering(starting);
  return {
    [ANALYSIS_AGAIN_METHOD]: answer(({ service }, raw) => service.again(askParams(raw))),
    [ANALYSIS_RUN_METHOD]: answer(({ runNow }, raw) => runNow.run(runParams(raw ?? {}))),
    [ANALYSIS_LEADS_METHOD]: answer(({ leads }) => leads.read()),
    [ANALYSIS_STOP_METHOD]: answer(({ leads }, raw) => leads.stop(textOf(paramsOf(raw), "lead"))),
    [ANALYSIS_SCHEDULE_METHOD]: answer(({ schedules }) => schedules.read()),
    [ANALYSIS_SET_SCHEDULE_METHOD]: answer(({ schedules }, raw) => schedules.set(setParams(raw))),
  };
}
