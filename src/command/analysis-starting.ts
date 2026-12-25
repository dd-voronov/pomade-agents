// `pomade-agents analysis run | schedule | again`: how a run is started now, by Runner's schedule, and once more over what was read.

import { RUN_LIMIT_MAX } from "../shared/analysis-runs.ts";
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
  type ScheduleTime,
  type StartKind,
} from "../shared/analysis-starting.ts";
import { HELP, SOURCE_OPTIONS, asking, parse, printed, sourcesIn, type Doing, type Options } from "./analysis-options.ts";
import { usageFailure, type CommandDeps } from "./calls.ts";

function whatIn(options: Options): { what?: StartKind } {
  const what = options.one("--for");
  if (what === undefined) return {};
  if (!isStartKind(what)) throw usageFailure(`--for is ${START_KINDS.join(" or ")}`, HELP);
  return { what };
}
function aimIn(options: Options): { aim?: Aim } {
  const aim = options.one("--aim");
  if (aim === undefined) return {};
  if (!isAim(aim)) throw usageFailure(`--aim is one of ${AIMS.join(", ")}`, HELP);
  return { aim };
}
function timeIn(options: Options): { time?: ScheduleTime } {
  const [daily, weekly] = [options.one("--daily"), options.one("--weekly")];
  if (daily === undefined && weekly === undefined) return {};
  if (daily !== undefined && weekly !== undefined) throw usageFailure("give --daily or --weekly, not both", HELP);
  const [day, at] = weekly?.split("@") ?? [];
  const time = daily === undefined ? { every: "week", day, at } : { every: "day", at: daily };
  if (!isScheduleTime(time)) throw usageFailure(daily === undefined ? `--weekly needs <day>@<hh:mm>, the day one of ${WEEKDAYS.join(", ")}` : "--daily needs a time like 03:00", HELP);
  return { time };
}

export const STARTING_COMMANDS: Readonly<Record<string, (args: readonly string[], deps: CommandDeps) => Doing>> = {
  again: (args) => asking("again", ANALYSIS_AGAIN_METHOD, args),
  run(args) {
    const options = parse("run", args, ["--for", "--aim", "--agent"], SOURCE_OPTIONS, ["--again", "--background"]);
    const sources = sourcesIn(options);
    if (options.has("--again") && sources.length === 0) throw usageFailure("--again needs the ones to read once more: --session <id>, --document <name> or --project <id>", HELP);
    const agent = options.one("--agent");
    return printed(ANALYSIS_RUN_METHOD, {
      ...whatIn(options),
      ...(sources.length === 0 ? {} : { sources }),
      ...(options.has("--again") ? { again: true } : {}),
      ...aimIn(options),
      ...(agent === undefined ? {} : { agent }),
      ...(options.has("--background") ? { background: true } : {}),
    });
  },
  schedule(args) {
    const options = parse("schedule", args, ["--for", "--daily", "--weekly", "--limit", "--aim"], [], ["--on", "--off"]);
    if (options.has("--on") && options.has("--off")) throw usageFailure("give --on or --off, not both", HELP);
    const { what } = whatIn(options);
    const limit = options.number("--limit", RUN_LIMIT_MAX);
    const change = { ...(options.has("--on") ? { on: true } : options.has("--off") ? { on: false } : {}), ...timeIn(options), ...(limit === undefined ? {} : { sessionsPerRun: limit }), ...aimIn(options) };
    if (Object.keys(change).length === 0) return printed(ANALYSIS_SCHEDULE_METHOD, {});
    return printed(ANALYSIS_SET_SCHEDULE_METHOD, { what: what ?? "sessions", ...change });
  },
};
