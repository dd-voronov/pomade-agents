// The methods by which an analysis is started (docs/CONTRACTS.md "Starting an analysis"): params are checked here, what they mean is `analysis/starting/`'s.

import type { ApiHandler } from "pomade-kit/sdk";

import { RUN_LIMIT_MAX } from "../../shared/analysis-runs.ts";
import {
  AIMS,
  ANALYSIS_AGAIN_METHOD,
  ANALYSIS_RUN_METHOD,
  ANALYSIS_SCHEDULE_METHOD,
  ANALYSIS_SET_SCHEDULE_METHOD,
  START_KINDS,
  WEEKDAYS,
  isAim,
  isScheduleTime,
  isStartKind,
  type Aim,
  type RunNowParams,
  type SetScheduleParams,
  type StartKind,
} from "../../shared/analysis-starting.ts";
import type { AnalysisService } from "../analysis/runs/service.ts";
import type { RunNow } from "../analysis/starting/run-now.ts";
import type { Schedules } from "../analysis/starting/schedules.ts";
import { answering, askParams, paramsOf, sourcesOf, textOf, wholeOf, wrong } from "./analysis-api.ts";

export interface AnalysisStarting {
  service: Pick<AnalysisService, "again">;
  runNow: Pick<RunNow, "run">;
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
    ...flag(params, "again"),
    ...aimOf(params),
    ...(params.agent === undefined ? {} : { agent: textOf(params, "agent") }),
    ...flag(params, "background"),
  };
}

function setParams(raw: unknown): SetScheduleParams {
  const params = paramsOf(raw);
  const what = whatOf(params);
  const { time } = params;
  if (time !== undefined && !isScheduleTime(time)) throw wrong(`"time" must be { "every": "day", "at": "HH:MM" } or { "every": "week", "day": one of ${WEEKDAYS.join(", ")}, "at": "HH:MM" }`);
  if (params.sessionsPerRun !== undefined && what !== "sessions") throw wrong('"sessionsPerRun" goes with what: sessions');
  if (params.aim !== undefined && what !== "work") throw wrong('"aim" goes with what: work');
  const change = {
    ...flag(params, "on"),
    ...(time === undefined ? {} : { time: time.every === "day" ? { every: time.every, at: time.at } : { every: time.every, day: time.day, at: time.at } }),
    ...(params.sessionsPerRun === undefined ? {} : { sessionsPerRun: wholeOf(params, "sessionsPerRun", RUN_LIMIT_MAX) }),
    ...aimOf(params),
  };
  if (Object.keys(change).length === 0) throw wrong('nothing to set: give one of "on", "time", "sessionsPerRun", "aim"');
  return { what, ...change };
}

/** `starting`: `null` when no workspace is open. */
export function analysisStartingHandlers(starting: AnalysisStarting | null): Record<string, ApiHandler> {
  const answer = answering(starting);
  return {
    [ANALYSIS_AGAIN_METHOD]: answer(({ service }, raw) => service.again(askParams(raw))),
    [ANALYSIS_RUN_METHOD]: answer(({ runNow }, raw) => runNow.run(runParams(raw ?? {}))),
    [ANALYSIS_SCHEDULE_METHOD]: answer(({ schedules }) => schedules.read()),
    [ANALYSIS_SET_SCHEDULE_METHOD]: answer(({ schedules }, raw) => schedules.set(setParams(raw))),
  };
}
