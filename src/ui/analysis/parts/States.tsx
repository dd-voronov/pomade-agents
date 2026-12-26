// The states of a list in a row, each with its number, one of them always on. Where the row has no room it is one button with a menu; the row's
// width is measured all the same, so it comes back when there is room.

import { useLayoutEffect, useRef, useState, type ReactElement } from "react";

import { CaretIcon } from "../../core/icons.tsx";
import { Menu, type MenuAnchor } from "../../core/Menu.tsx";
import { numberText } from "./format.ts";
import styles from "./States.module.css";

export interface StateOption<T extends string> {
  id: T;
  label: string;
  count: number;
  title: string;
  /** Something is wrong when there are any: the number is red, and in the one button this state is named beside the chosen one. */
  bad?: boolean;
}

export interface StatesProps<T extends string> {
  /** What the states are of, for a screen reader. */
  label: string;
  options: readonly StateOption<T>[];
  value: T;
  onChange: (value: T) => void;
}

const isAlarm = (option: StateOption<string>): boolean => option.bad === true && option.count > 0;

function Words({ option }: { option: StateOption<string> }): ReactElement {
  return (
    <>
      <span className={styles.word} data-text={option.label}>
        {option.label}
      </span>
      <span className={styles.count} data-bad={isAlarm(option) ? "" : undefined}>
        {numberText(option.count)}
      </span>
    </>
  );
}

export function States<T extends string>({ label, options, value, onChange }: StatesProps<T>): ReactElement {
  const room = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(true);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);

  useLayoutEffect(() => {
    const [has, wants] = [room.current, row.current];
    if (has === null || wants === null) return;
    const look = (): void => setFits(wants.offsetWidth <= has.clientWidth);
    look();
    const watch = new ResizeObserver(look);
    watch.observe(has);
    watch.observe(wants);
    return () => watch.disconnect();
  }, []);

  const chosen = options.find((option) => option.id === value);
  const alarm = options.find((option) => isAlarm(option) && option.id !== value);
  return (
    <div ref={room} className={styles.room}>
      <div ref={row} className={`${styles.row} ${styles.measured}`} aria-hidden="true">
        {options.map((option) => (
          <span key={option.id} className={styles.state}>
            <Words option={option} />
          </span>
        ))}
      </div>
      {fits ? (
        <div className={styles.row} role="group" aria-label={label} data-testid="states">
          {options.map((option) => (
            <button key={option.id} type="button" className={styles.state} aria-pressed={option.id === value} title={option.title} data-testid={`state-${option.id}`} onClick={() => onChange(option.id)}>
              <Words option={option} />
            </button>
          ))}
        </div>
      ) : (
        <button type="button" className={styles.one} aria-haspopup="menu" aria-expanded={anchor !== null} title={chosen?.title} data-testid="states-menu" onClick={(event) => setAnchor(event.currentTarget.getBoundingClientRect())}>
          {chosen !== undefined && <Words option={chosen} />}
          {alarm !== undefined && (
            <span className={styles.alarm}>
              {numberText(alarm.count)} {alarm.label.toLowerCase()}
            </span>
          )}
          <CaretIcon size={12} />
        </button>
      )}
      {anchor !== null && (
        <Menu
          label={label}
          testId="states-list"
          anchor={anchor}
          onClose={() => setAnchor(null)}
          entries={options.map((option) => ({ kind: "item", id: `state-${option.id}`, label: option.label, checked: option.id === value, trail: numberText(option.count), run: () => onChange(option.id) }))}
        />
      )}
    </div>
  );
}
