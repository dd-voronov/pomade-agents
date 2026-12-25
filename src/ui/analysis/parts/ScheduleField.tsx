// When a Runner job runs, set in place: "daily at [03:00]". A single time is typed right there; a click on the words opens the editor of every
// repeating schedule in a popup, with Runner's own controls. What holds is saved by itself a moment after the last key, what does not stays in
// the editor until it is mended or closed.

import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";

import type { ScheduleFields } from "../../../shared/analysis-starting.ts";
import { CaretIcon } from "../../core/icons.tsx";
import { Popup } from "../../core/Popup.tsx";
import { useNow } from "../../core/useNow.ts";
import { ScheduleEditor } from "./ScheduleEditor.tsx";
import { draftOf, fieldsOf, jobWords, padTime, readDraft, wordsOf, type ScheduleDraft } from "./schedule.ts";
import styles from "./ScheduleField.module.css";

const POPUP_WIDTH = 392;
/** Half a number is a number too: "every 1 minutes" on the way to 15 must not reach the job. */
const SAVE_AFTER_MS = 600;
const CLOCK_MS = 30_000;

export interface ScheduleFieldProps {
  /** `JobSchedule.schedule`; `null`: the job has one that cannot be edited here. */
  schedule: ScheduleFields | null;
  /** `JobSchedule.words`, which tell such a one. */
  words: string;
  /** A schedule that `readRepeating` takes. */
  onChange: (schedule: ScheduleFields) => void;
  disabled?: boolean;
  /** What it is the time of: "When sessions are analyzed". */
  label: string;
  /** The parts are `<testId>-open`, `<testId>-time` and `<testId>-popup`. */
  testId: string;
}

export function ScheduleField({ schedule, words, onChange, disabled = false, label, testId }: ScheduleFieldProps): ReactElement {
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  /** What the editor has, while it is open; `null`: nothing was chosen yet in place of a schedule that cannot be edited here. */
  const [draft, setDraft] = useState<ScheduleDraft | null>(null);
  const save = useLater(onChange, SAVE_AFTER_MS);
  const now = useNow(CLOCK_MS);

  const shown = draft !== null && readDraft(draft).ok ? fieldsOf(draft) : schedule;
  const text = (shown === null ? null : wordsOf(shown)) ?? jobWords(words);
  const { shape, times } = draftOf(shown);
  const time = shown !== null && shape !== "every" && times.length === 1 ? (times[0] ?? null) : null;

  const change = (next: ScheduleDraft): void => {
    setDraft(next);
    if (readDraft(next).ok) save.later(fieldsOf(next));
    else save.forget();
  };
  const close = (): void => {
    save.now();
    setOpener(null);
    setDraft(null);
  };
  return (
    <span className={styles.field} data-testid={testId}>
      <button
        type="button"
        className={styles.opener}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={opener !== null}
        aria-label={`${label}: ${text}`}
        title={`${text}. Click to change how often`}
        data-testid={`${testId}-open`}
        onClick={(event) => {
          setDraft(schedule === null ? null : draftOf(schedule));
          setOpener(event.currentTarget);
        }}
      >
        <span>{time === null ? text : text.replace(/ at \d\d:\d\d$/, "")}</span>
        <CaretIcon size={12} />
      </button>
      {time !== null && (
        <>
          <span>at</span>
          <TimeInPlace key={time} time={time} disabled={disabled} label={label} testId={`${testId}-time`} onChange={(next) => onChange(fieldsOf({ ...draftOf(shown), times: [next] }))} />
        </>
      )}
      {opener !== null && (
        <Popup anchor={opener} label={label} testId={`${testId}-popup`} width={POPUP_WIDTH} onClose={close}>
          <ScheduleEditor draft={draft} otherwise={text} now={now} onChange={change} />
        </Popup>
      )}
    </span>
  );
}

/** Saved with Enter or when the field is left; Esc, or something that is no time, leaves it as it was. */
function TimeInPlace({ time, disabled, label, testId, onChange }: { time: string; disabled: boolean; label: string; testId: string; onChange: (time: string) => void }): ReactElement {
  const [typed, setTyped] = useState(time);
  const cancelled = useRef(false);
  const read = padTime(typed);
  return (
    <input
      className={`${styles.input} ${styles.time}`}
      disabled={disabled}
      value={typed}
      inputMode="numeric"
      aria-label={`${label}: time`}
      aria-invalid={read === null}
      data-bad={read === null ? "" : undefined}
      title={read === null ? "A time from 00:00 to 23:59" : "Type any time"}
      data-testid={testId}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={() => {
        const next = cancelled.current ? null : read;
        cancelled.current = false;
        setTyped(next ?? time);
        if (next !== null && next !== time) onChange(next);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.stopPropagation();
        cancelled.current = event.key === "Escape";
        event.currentTarget.blur();
      }}
    />
  );
}

interface Later<T> {
  /** Run with `value` a while after the last call. */
  later: (value: T) => void;
  /** Run at once what waits. */
  now: () => void;
  forget: () => void;
}

/** `run`, held back until nothing came for `ms`; what waits still runs when the field goes. */
function useLater<T>(run: (value: T) => void, ms: number): Later<T> {
  const latest = useRef(run);
  const waiting = useRef<{ value: T; timer: ReturnType<typeof setTimeout> } | null>(null);
  useEffect(() => {
    latest.current = run;
  });
  const forget = useCallback(() => {
    clearTimeout(waiting.current?.timer);
    waiting.current = null;
  }, []);
  const now = useCallback(() => {
    const held = waiting.current;
    forget();
    if (held !== null) latest.current(held.value);
  }, [forget]);
  const later = useCallback(
    (value: T) => {
      forget();
      waiting.current = { value, timer: setTimeout(now, ms) };
    },
    [forget, now, ms],
  );
  useEffect(() => now, [now]);
  return { later, now, forget };
}
