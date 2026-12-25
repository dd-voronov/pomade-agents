// A schedule as its editor keeps it (`ScheduleField.tsx`): what was typed, of every shape, so that going from one shape to another and back
// loses nothing. It is read by the same function as in the backend (`readRepeating`), and told in words and next runs by `pomade-kit/schedule`.

import { WEEKDAYS, describeSchedule, formatTime, nextOccurrence, parseTime, type MonthDay, type Nth, type ScheduleParseResult, type Weekday } from "pomade-kit/schedule";

import { readRepeating, type ScheduleFields } from "../../../shared/analysis-starting.ts";
import { clockOf, dayInWeek } from "./format.ts";

export type Shape = "every" | "daily" | "weekly" | "monthly";
export type DayFilter = "all" | "weekdays" | "weekends";
export type ScheduleDraft = {
  shape: Shape;
  every: string;
  unit: "minutes" | "hours";
  /** Only between `from` and `to`. */
  within: boolean;
  from: string;
  to: string;
  times: string[];
  days: Weekday[];
  monthDays: MonthDay[];
  /** Of `every` and `daily`. */
  filter: DayFilter;
};

const FIRST: ScheduleDraft = { shape: "daily", every: "6", unit: "hours", within: false, from: "09:00", to: "21:00", times: ["03:00"], days: ["fri"], monthDays: [1], filter: "all" };

/** Hours stand with two digits, as everywhere in the app. */
const pad = (text: string): string => text.replace(/\b(\d):(\d\d)\b/g, "0$1:$2");
/** A typed time as it is shown; `null`: it is none. */
export function padTime(text: string): string | null {
  const time = parseTime(text.trim());
  return time === null ? null : pad(formatTime(time));
}

/** What the editor opens with; a shape's parts that `schedule` does not have are as in the first proposal. `null`: nothing that can be edited here. */
export function draftOf(schedule: ScheduleFields | null): ScheduleDraft {
  const read = schedule === null ? null : readRepeating(schedule);
  if (read === null || !read.ok) return FIRST;
  const { rule, only } = read.schedule;
  const draft: ScheduleDraft = { ...FIRST, filter: only ?? "all" };
  const times = (at: readonly { hour: number; minute: number }[]): string[] => at.map((time) => pad(formatTime(time)));
  switch (rule.kind) {
    case "every":
      return {
        ...draft,
        shape: "every",
        every: String(rule.count),
        unit: rule.unit,
        ...(rule.from === null && rule.to === null ? {} : { within: true, from: rule.from === null ? "00:00" : pad(formatTime(rule.from)), to: rule.to === null ? "23:59" : pad(formatTime(rule.to)) }),
      };
    case "daily":
      return { ...draft, shape: "daily", times: times(rule.at) };
    case "weekly":
      return { ...draft, shape: "weekly", days: sortDays(rule.days), times: times(rule.at) };
    case "monthly":
      return { ...draft, shape: "monthly", monthDays: sortMonthDays(rule.days), times: times(rule.at) };
    case "once":
    case "always":
    case "after-completion":
      return FIRST;
  }
}

/** The fields of the job's `schedule:` that a draft makes; whether they are any good is for `readDraft` to say. */
export function fieldsOf(draft: ScheduleDraft): ScheduleFields {
  const at = draft.times.map((time) => time.trim());
  const only: ScheduleFields = draft.filter === "all" ? {} : { only: draft.filter };
  switch (draft.shape) {
    case "every": {
      const typed = draft.every.trim();
      const within = draft.within ? { from: draft.from.trim(), to: draft.to.trim() } : {};
      return { every: { [draft.unit]: /^\d+$/.test(typed) ? Number(typed) : typed, ...within }, ...only };
    }
    case "daily":
      return { daily: { at }, ...only };
    case "weekly":
      return { weekly: { days: sortDays(draft.days), at } };
    case "monthly":
      return { monthly: { days: sortMonthDays(draft.monthDays).map((day) => (typeof day === "number" ? day : monthDayText(day))), at } };
  }
}

export const readDraft = (draft: ScheduleDraft): ScheduleParseResult => readRepeating(fieldsOf(draft));

/** "daily at 03:00", "weekdays at 07:00 and 14:00", "every 6 hours"; `null`: it cannot be read. */
export function wordsOf(schedule: ScheduleFields): string | null {
  const read = readRepeating(schedule);
  return read.ok ? pad(describeSchedule(read.schedule)) : null;
}

/** Words the backend made, with the app's hours. */
export const jobWords = (words: string): string => pad(words);

/** What is wrong with a draft, as a sentence for the user; `null`: nothing. */
export function draftProblem(draft: ScheduleDraft): string | null {
  const read = readDraft(draft);
  if (read.ok) return null;
  if ((draft.shape === "weekly" && draft.days.length === 0) || (draft.shape === "monthly" && draft.monthDays.length === 0)) return "Choose at least one day.";
  if (draft.shape !== "every") return "A time goes from 00:00 to 23:59, and each stands once.";
  if (!/^[1-9]\d*$/.test(draft.every.trim())) return "Type a whole number from 1 on.";
  if (draft.within && (padTime(draft.from) === null || padTime(draft.to) === null)) return "A time goes from 00:00 to 23:59.";
  if (draft.within && read.errors.some((error) => /(from|to)$/.test(error.field))) return "The first time must come before the second.";
  return draft.unit === "minutes" ? "Type fewer minutes, or choose hours." : "Type fewer hours, or choose Daily.";
}

/** The next `count` runs after `now`. */
export function nextRuns(draft: ScheduleDraft, count: number, now: Date): Date[] {
  const read = readDraft(draft);
  const runs: Date[] = [];
  let after = now;
  while (read.ok && runs.length < count) {
    const next = nextOccurrence(read.schedule, after);
    if (next === null) break;
    runs.push(next);
    after = next;
  }
  return runs;
}

/** A run in the list of the next ones: "tomorrow 03:00", "Fri, Jan 1, 2027 09:00". */
export const runText = (at: Date, now: Date): string => `${dayInWeek(at, now)} ${clockOf(at)}`;

/** The time another one is proposed at: seven hours after the last, when that is still the same day; else none. */
export function timeAfter(times: readonly string[]): string {
  const last = parseTime(times.at(-1)?.trim() ?? "");
  if (last === null) return "";
  const minutes = last.hour * 60 + last.minute + 7 * 60;
  return minutes < 24 * 60 ? pad(formatTime({ hour: Math.floor(minutes / 60), minute: minutes % 60 })) : "";
}

// ── Days ──

export const WEEKDAY_SHORT: Record<Weekday, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
export const WEEKDAY_LONG: Record<Weekday, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
/** Those that can be set (`readRepeating`). */
export const MONTH_NTHS: readonly Nth[] = [1, 2, 3, 4, "last"];
const NTH_TEXT: Record<Nth, string> = { 1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth", last: "last" };
export const nthText = (nth: Nth): string => NTH_TEXT[nth];

export const sortDays = (days: readonly Weekday[]): Weekday[] => WEEKDAYS.filter((day) => days.includes(day));

/** As the job's file has it: "15", "last", "first mon". */
export function monthDayText(day: MonthDay): string {
  if (typeof day === "object") return `${nthText(day.nth)} ${day.weekday}`;
  return String(day);
}
export const sameMonthDay = (a: MonthDay, b: MonthDay): boolean => monthDayText(a) === monthDayText(b);

function monthOrder(day: MonthDay): number {
  if (typeof day === "number") return day;
  if (day === "last") return 40;
  return 50 + (day.nth === "last" ? 6 : day.nth) * 7 + WEEKDAYS.indexOf(day.weekday);
}
export const sortMonthDays = (days: readonly MonthDay[]): MonthDay[] => [...days].sort((a, b) => monthOrder(a) - monthOrder(b));
