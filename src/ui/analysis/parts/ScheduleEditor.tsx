// The editor of a repeating schedule, with the controls of Runner's job form: how it repeats, then the times and days of that shape, then what
// it comes to in words with the next runs, or what is wrong. Every change gives a new draft; what of it is saved is `ScheduleField`'s to say.

import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { WEEKDAYS, parseTime, type MonthDay, type Nth, type Weekday } from "pomade-kit/schedule";

import { CaretIcon, CheckIcon, CloseIcon, PlusIcon, TimerIcon, WarningIcon } from "../../core/icons.tsx";
import { Switch } from "../../core/Switch.tsx";
import {
  MONTH_NTHS,
  WEEKDAY_LONG,
  WEEKDAY_SHORT,
  draftOf,
  draftProblem,
  fieldsOf,
  monthDayText,
  nextRuns,
  nthText,
  padTime,
  runText,
  sameMonthDay,
  sortDays,
  sortMonthDays,
  timeAfter,
  wordsOf,
  type DayFilter,
  type ScheduleDraft,
  type Shape,
} from "./schedule.ts";
import styles from "./ScheduleField.module.css";

const NEXT_RUNS = 3;

const SHAPES: readonly Choice<Shape>[] = [
  { id: "every", label: "Every…", title: "Every so many minutes or hours" },
  { id: "daily", label: "Daily", title: "At the same times each day" },
  { id: "weekly", label: "Weekly", title: "On days of the week" },
  { id: "monthly", label: "Monthly", title: "On days of the month" },
];
const FILTERS: readonly Choice<DayFilter>[] = [
  { id: "all", label: "Every day" },
  { id: "weekdays", label: "Weekdays only" },
  { id: "weekends", label: "Weekends only" },
];
const UNITS: readonly Choice<ScheduleDraft["unit"]>[] = [
  { id: "minutes", label: "minutes" },
  { id: "hours", label: "hours" },
];

export interface ScheduleEditorProps {
  /** `null`: the schedule cannot be edited here, and nothing was chosen in its place yet. */
  draft: ScheduleDraft | null;
  /** The words of such a one. */
  otherwise: string;
  now: Date;
  onChange: (draft: ScheduleDraft) => void;
}

interface PartProps {
  draft: ScheduleDraft;
  set: (patch: Partial<ScheduleDraft>) => void;
}

export function ScheduleEditor({ draft, otherwise, now, onChange }: ScheduleEditorProps): ReactElement {
  const set = (patch: Partial<ScheduleDraft>): void => onChange({ ...(draft ?? draftOf(null)), ...patch });
  return (
    <div className={styles.editor}>
      <Field label="Repeats">
        <Segments label="Repeats" options={SHAPES} value={draft?.shape ?? null} first testId="shape" onChange={(shape) => set({ shape })} />
      </Field>
      {draft !== null && (
        <div className={styles.sub}>
          <Shaped draft={draft} set={set} />
        </div>
      )}
      <Summary draft={draft} otherwise={otherwise} now={now} />
    </div>
  );
}

function Shaped({ draft, set }: PartProps): ReactElement {
  switch (draft.shape) {
    case "every":
      return <Every draft={draft} set={set} />;
    case "daily":
      return (
        <>
          <Times draft={draft} set={set} />
          <Days draft={draft} set={set} />
        </>
      );
    case "weekly":
      return (
        <>
          <Field label="On">
            <div className={styles.days} role="group" aria-label="Days of the week">
              {WEEKDAYS.map((day) => {
                const on = draft.days.includes(day);
                return (
                  <button key={day} type="button" className={styles.day} aria-pressed={on} data-testid={`day-${day}`} onClick={() => set({ days: on ? draft.days.filter((one) => one !== day) : sortDays([...draft.days, day]) })}>
                    {WEEKDAY_SHORT[day]}
                  </button>
                );
              })}
            </div>
          </Field>
          <Times draft={draft} set={set} />
        </>
      );
    case "monthly":
      return <Monthly draft={draft} set={set} />;
  }
}

function Summary({ draft, otherwise, now }: { draft: ScheduleDraft | null; otherwise: string; now: Date }): ReactElement {
  const problem = draft === null ? null : draftProblem(draft);
  const words = draft === null ? otherwise : wordsOf(fieldsOf(draft));
  const under =
    problem ??
    (draft === null
      ? "It was set in Runner, in a way that cannot be shown here. What you choose above takes its place."
      : `Next: ${nextRuns(draft, NEXT_RUNS, now)
          .map((run) => runText(run, now))
          .join(" · ")}`);
  return (
    <div className={styles.words} data-bad={problem === null ? undefined : ""} role="status" data-testid="schedule-words">
      {problem === null ? <TimerIcon size={14} /> : <WarningIcon size={14} />}
      <div>
        <b>{problem === null ? `Runs ${words ?? ""}` : "Not saved yet"}</b>
        <span>{under}</span>
      </div>
    </div>
  );
}

function Every({ draft, set }: PartProps): ReactElement {
  const problem = draftProblem(draft) !== null;
  const { from, to } = draft;
  const wrong = { from: padTime(from) === null, to: padTime(to) === null };
  /** Both hold, and together they do not. */
  const order = draft.within && !wrong.from && !wrong.to && problem && draftProblem({ ...draft, within: false }) === null;
  return (
    <>
      <div className={styles.line}>
        Every
        <input
          className={`${styles.input} ${styles.number}`}
          inputMode="numeric"
          value={draft.every}
          aria-label="How many"
          aria-invalid={draftProblem({ ...draft, within: false }) !== null}
          data-bad={draftProblem({ ...draft, within: false }) === null ? undefined : ""}
          data-testid="every-count"
          onChange={(event) => set({ every: event.target.value })}
        />
        <Select label="Unit" options={UNITS} value={draft.unit} onChange={(unit) => set({ unit })} />
      </div>
      <div className={styles.line}>
        <Switch on={draft.within} title="Only in these hours of the day" label="Only between" testId="within" onChange={(within) => set({ within })} />
        Only between
        {draft.within && (
          <>
            <Time label="From" value={from} bad={wrong.from || order} onChange={(next) => set({ from: next })} />
            and
            <Time label="To" value={to} bad={wrong.to || order} onChange={(next) => set({ to: next })} />
          </>
        )}
      </div>
      <Days draft={draft} set={set} />
    </>
  );
}

function Days({ draft, set }: PartProps): ReactElement {
  return (
    <Field label="Days">
      <Segments label="Days" options={FILTERS} value={draft.filter} testId="days" onChange={(filter) => set({ filter })} />
    </Field>
  );
}

function Times({ draft: { times }, set }: PartProps): ReactElement {
  const list = useRef<HTMLDivElement>(null);
  const [added, setAdded] = useState(0);
  useEffect(() => {
    if (added > 0) [...(list.current?.querySelectorAll("input") ?? [])].at(-1)?.focus();
  }, [added]);
  const twice = (time: string): boolean => times.filter((one) => padTime(one) === padTime(time)).length > 1;
  return (
    <Field label="At">
      <div ref={list} className={styles.times} data-testid="times">
        {times.map((time, i) => (
          // A time has no identity but its place in the row.
          <span key={i} className={styles.timeItem} data-many={times.length > 1 ? "" : undefined}>
            <Time label={`Time ${i + 1}`} value={time} bad={parseTime(time.trim()) === null || twice(time)} onChange={(next) => set({ times: times.map((one, k) => (k === i ? next : one)) })} />
            {times.length > 1 && (
              <button type="button" className={styles.remove} aria-label={`Remove time ${i + 1}`} title="Remove" onClick={() => set({ times: times.filter((_, k) => k !== i) })}>
                <CloseIcon size={10} />
              </button>
            )}
          </span>
        ))}
        <button
          type="button"
          className={styles.add}
          data-testid="add-time"
          onClick={() => {
            set({ times: [...times, timeAfter(times)] });
            setAdded((n) => n + 1);
          }}
        >
          <PlusIcon size={12} />
          Add time
        </button>
      </div>
    </Field>
  );
}

function Monthly({ draft, set }: PartProps): ReactElement {
  const [nth, setNth] = useState<Nth>(1);
  const [weekday, setWeekday] = useState<Weekday>("mon");
  const { monthDays } = draft;
  const has = (day: MonthDay): boolean => monthDays.some((one) => sameMonthDay(one, day));
  const turn = (day: MonthDay): void => set({ monthDays: has(day) ? monthDays.filter((one) => !sameMonthDay(one, day)) : sortMonthDays([...monthDays, day]) });
  const named = monthDays.filter((day) => typeof day === "object");
  return (
    <>
      <Field label="On day">
        <div className={styles.month} role="group" aria-label="Days of the month">
          {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
            <button key={day} type="button" className={styles.day} aria-pressed={has(day)} data-testid={`month-${day}`} onClick={() => turn(day)}>
              {day}
            </button>
          ))}
          <button type="button" className={`${styles.day} ${styles.lastDay}`} aria-pressed={has("last")} data-testid="month-last" onClick={() => turn("last")}>
            Last day
          </button>
        </div>
      </Field>
      <Field label="Or on a weekday of the month">
        <div className={styles.line}>
          The
          <Select label="Which" options={MONTH_NTHS.map((one) => ({ id: String(one), label: nthText(one) }))} value={String(nth)} onChange={(id) => setNth(MONTH_NTHS.find((one) => String(one) === id) ?? 1)} />
          <Select label="Weekday" options={WEEKDAYS.map((day) => ({ id: day, label: WEEKDAY_LONG[day] }))} value={weekday} onChange={setWeekday} />
          <button type="button" className={styles.addDay} disabled={has({ nth, weekday })} data-testid="add-weekday" onClick={() => turn({ nth, weekday })}>
            <PlusIcon size={12} />
            Add
          </button>
        </div>
        {named.length > 0 && (
          <div className={styles.checks}>
            {named.map((day) => (
              <button key={monthDayText(day)} type="button" className={styles.check} title="Remove" onClick={() => turn(day)}>
                <i>
                  <CheckIcon size={10} />
                </i>
                the {nthText(day.nth)} {WEEKDAY_LONG[day.weekday]}
              </button>
            ))}
          </div>
        )}
      </Field>
      <Times draft={draft} set={set} />
    </>
  );
}

// ── Controls ──

interface Choice<T extends string> {
  id: T;
  label: string;
  title?: string;
}

function Field({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <div className={styles.group}>
      <span className={styles.label}>{label}</span>
      {children}
    </div>
  );
}

interface SegmentsProps<T extends string> {
  label: string;
  options: readonly Choice<T>[];
  /** `null`: none is on. */
  value: T | null;
  /** The popup opens with the focus in it. */
  first?: boolean;
  testId: string;
  onChange: (value: T) => void;
}

function Segments<T extends string>({ label, options, value, first = false, testId, onChange }: SegmentsProps<T>): ReactElement {
  return (
    <div className={styles.seg} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={option.id === value}
          title={option.title}
          data-first={first && option.id === value ? "" : undefined}
          data-testid={`${testId}-${option.id}`}
          onClick={() => {
            if (option.id !== value) onChange(option.id);
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function Time({ label, value, bad, onChange }: { label: string; value: string; bad: boolean; onChange: (value: string) => void }): ReactElement {
  return (
    <input
      className={`${styles.input} ${styles.time}`}
      inputMode="numeric"
      placeholder="13:00"
      value={value}
      aria-label={label}
      aria-invalid={bad}
      data-bad={bad ? "" : undefined}
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => {
        const padded = padTime(value);
        if (padded !== null && padded !== value) onChange(padded);
      }}
    />
  );
}

function Select<T extends string>({ label, options, value, onChange }: { label: string; options: readonly Choice<T>[]; value: T; onChange: (value: T) => void }): ReactElement {
  return (
    <span className={styles.select}>
      <select
        className={styles.input}
        aria-label={label}
        value={value}
        onChange={(event) => {
          const picked = options.find((option) => option.id === event.target.value);
          if (picked !== undefined) onChange(picked.id);
        }}
      >
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
      <CaretIcon size={12} />
    </span>
  );
}
