// `pomade-agents analysis run | leads | stop | schedule | again`: how a run is started now and stopped, started by Runner's schedule, and once more over what was read.

import {
  AIMS,
  ANALYSIS_AGAIN_METHOD,
  ANALYSIS_RUN_METHOD,
  ANALYSIS_SCHEDULE_METHOD,
  ANALYSIS_SET_SCHEDULE_METHOD,
  START_KINDS,
  isAim,
  isStartKind,
  readRepeating,
  type Aim,
  type ScheduleFields,
  type StartKind,
} from "../shared/analysis-starting.ts";
import { ANALYSIS_LEADS_METHOD, ANALYSIS_STOP_METHOD } from "../shared/analysis-leads.ts";
import { MODEL_STEPS } from "../shared/analysis-models.ts";
import { HELP, SOURCE_OPTIONS, agentsIn, asking, limitIn, parse, printed, sourcesIn, type Doing, type Options } from "./analysis-options.ts";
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
/** What each option for a schedule says, and the shape it makes of that. A list has commas, and `@` stands before the times. */
const SHAPES: Readonly<Record<string, { said: string; read: (text: string) => ScheduleFields | null }>> = {
  "--every": {
    said: "<n>m or <n>h, perhaps with a window like 30m@9:00-19:00",
    read(text) {
      const [, count, unit, from, to] = /^(\d+)([mh])(?:@([^-]+)-(.+))?$/.exec(text) ?? [];
      return count === undefined ? null : { every: { [unit === "h" ? "hours" : "minutes"]: Number(count), ...(from === undefined || to === undefined ? {} : { from, to }) } };
    },
  },
  "--daily": { said: "times like 9:00 or 9:00,21:00", read: (text) => ({ daily: { at: text.split(",") } }) },
  "--weekly": { said: "days and times like mon,thu@9:00", read: (text) => onDays("weekly", text) },
  "--monthly": { said: "days and times like 1,15@9:00, last@9:00 or first-mon@9:00", read: (text) => onDays("monthly", text) },
};
function onDays(shape: "weekly" | "monthly", text: string): ScheduleFields | null {
  const [days = "", at, ...more] = text.split("@");
  if (at === undefined || more.length > 0) return null;
  return { [shape]: { days: days.split(",").map((day) => (/^\d+$/.test(day) ? Number(day) : day.replace("-", " "))), at: at.split(",") } };
}
function scheduleIn(options: Options): { schedule?: ScheduleFields } {
  const only = options.one("--only");
  const [first, ...more] = Object.keys(SHAPES).filter((option) => options.one(option) !== undefined);
  if (first === undefined) {
    if (only !== undefined) throw usageFailure("--only goes with --every or --daily", HELP);
    return {};
  }
  if (more.length > 0) throw usageFailure(`give one of ${Object.keys(SHAPES).join(", ")}`, HELP);
  const { said, read } = SHAPES[first] ?? { said: "", read: () => null };
  const fields = read(options.one(first) ?? "");
  if (fields === null) throw usageFailure(`${first} needs ${said}`, HELP);
  const schedule = { ...fields, ...(only === undefined ? {} : { only }) };
  const checked = readRepeating(schedule);
  if (!checked.ok) throw usageFailure(`${first}: ${checked.errors.map(({ message }) => message).join("; ")}`, HELP);
  return { schedule };
}

export const STARTING_COMMANDS: Readonly<Record<string, (args: readonly string[], deps: CommandDeps) => Doing>> = {
  again: (args) => asking("again", ANALYSIS_AGAIN_METHOD, args),
  run(args) {
    const options = parse("run", args, ["--for", "--limit", "--aim", "--agent"], SOURCE_OPTIONS, ["--again"]);
    const sources = sourcesIn(options);
    if (options.has("--again") && sources.length === 0) throw usageFailure("--again needs the ones to read once more: --session <id>, --document <name> or --project <id>", HELP);
    const agent = options.one("--agent");
    return printed(ANALYSIS_RUN_METHOD, {
      ...whatIn(options),
      ...(sources.length === 0 ? {} : { sources }),
      ...limitIn(options),
      ...(options.has("--again") ? { again: true } : {}),
      ...aimIn(options),
      ...(agent === undefined ? {} : { agent }),
    });
  },
  leads(args) {
    parse("leads", args, []);
    return printed(ANALYSIS_LEADS_METHOD, {});
  },
  stop(args) {
    const lead = parse("stop", args, ["--lead"]).one("--lead");
    if (lead === undefined) throw usageFailure("stop needs --lead <id>, as leads tells it", HELP);
    return printed(ANALYSIS_STOP_METHOD, { lead });
  },
  schedule(args) {
    const options = parse("schedule", args, ["--for", ...Object.keys(SHAPES), "--only", "--limit", "--aim", "--agents"], ["--model"], ["--on", "--off"]);
    if (options.has("--on") && options.has("--off")) throw usageFailure("give --on or --off, not both", HELP);
    const { what } = whatIn(options);
    const { limit } = limitIn(options);
    const change = { ...(options.has("--on") ? { on: true } : options.has("--off") ? { on: false } : {}), ...scheduleIn(options), ...(limit === undefined ? {} : { sessionsPerRun: limit }), ...aimIn(options), ...agentsIn(options, MODEL_STEPS) };
    if (Object.keys(change).length === 0) return printed(ANALYSIS_SCHEDULE_METHOD, {});
    return printed(ANALYSIS_SET_SCHEDULE_METHOD, { what: what ?? "sessions", ...change });
  },
};
