// The bars of the weeks, split by project or by kind, and the same as a table. One bar takes the Tab key, the arrows go along them; the week
// under the pointer or the focus has its numbers beside it.

import { useRef, useState, type CSSProperties, type KeyboardEvent, type ReactElement } from "react";

import type { NumbersAnswer } from "../../../shared/numbers.ts";
import { dayText } from "../parts/format.ts";
import styles from "./Numbers.module.css";
import { NONE, WEEKLY_LABELS, axisText, chartOf, labelEvery, measureText, weekLabel, weekText, type Chart, type Measure, type Series } from "./numbers-model.ts";
import type { Slots } from "./slots.ts";

/** The height of the plot, and what a part leaves free above the one under it. */
const PLOT = 168;
const GAP = 2;

export const colorOf = (slot: number): CSSProperties => ({ background: `var(--series-${slot})` });

export interface WeeksProps {
  answer: NumbersAnswer;
  measure: Measure;
  slots: Slots;
  /** Project names by id; `null`: not known yet. */
  names: ReadonlyMap<string, string> | null;
  now: Date;
}

export function Weeks({ answer, measure, slots, names, now }: WeeksProps): ReactElement {
  const [asTable, setAsTable] = useState(false);
  const chart = chartOf(answer, measure, slots, names);
  return (
    <section className={styles.section} data-testid="weeks">
      <div className={styles.sectionHead}>
        <h2>{WEEKLY_LABELS[measure]}</h2>
        <button type="button" className={styles.link} data-testid="weeks-table" onClick={() => setAsTable(!asTable)}>
          {asTable ? "Show as bars" : "Show as a table"}
        </button>
      </div>
      {asTable ? <WeekTable chart={chart} measure={measure} now={now} /> : <Bars chart={chart} measure={measure} now={now} />}
    </section>
  );
}

function Legend({ series, className = "" }: { series: readonly Series[]; className?: string | undefined }): ReactElement | null {
  if (series.length === 0) return null;
  return (
    <ul className={`${styles.legend} ${className}`} data-testid="legend">
      {series.map(({ key, name, slot }) => (
        <li key={key} title={name}>
          <i style={colorOf(slot)} />
          <span>{name}</span>
        </li>
      ))}
    </ul>
  );
}

interface ChartProps {
  chart: Chart;
  measure: Measure;
  now: Date;
}

function Bars({ chart: { weeks, series, max }, measure, now }: ChartProps): ReactElement {
  /** The Monday of the week that shows its numbers. */
  const [shown, setShown] = useState<string | null>(null);
  /** The one the Tab key goes to; absent: the last. */
  const [stop, setStop] = useState<string | null>(null);
  const bars = useRef<HTMLDivElement>(null);
  const columns = { gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` };
  const every = labelEvery(weeks.length);
  const on = weeks.findIndex(({ monday }) => monday === shown);
  const tab = weeks.some(({ monday }) => monday === stop) ? stop : weeks.at(-1)?.monday;
  const week = weeks[on];

  const go = (event: KeyboardEvent, i: number): void => {
    if (event.key === "Escape" && shown !== null) {
      event.stopPropagation();
      setShown(null);
      return;
    }
    const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: weeks.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    bars.current?.querySelectorAll("button")[Math.max(0, Math.min(to, weeks.length - 1))]?.focus();
  };

  return (
    <>
      <div className={styles.plot} onPointerLeave={() => setShown(null)}>
        <div className={styles.axis} style={{ height: PLOT }} aria-hidden="true">
          {[1, 0.5, 0].map((part) => (
            <span key={part} style={{ bottom: PLOT * part }}>
              {axisText(max * part, measure)}
            </span>
          ))}
        </div>
        <div ref={bars} className={styles.bars} style={{ height: PLOT, ...columns }} role="group" aria-label={WEEKLY_LABELS[measure]}>
          {[1, 0.5].map((part) => (
            <i key={part} className={styles.grid} style={{ bottom: PLOT * part }} />
          ))}
          {weeks.map((one, i) => (
            <button
              key={one.monday}
              type="button"
              className={styles.week}
              data-out={one.counted ? undefined : ""}
              data-testid="week"
              tabIndex={one.monday === tab ? 0 : -1}
              aria-label={weekText(one, measure, now)}
              onPointerEnter={() => setShown(one.monday)}
              onFocus={() => {
                setShown(one.monday);
                setStop(one.monday);
              }}
              onBlur={() => setShown(null)}
              onKeyDown={(event) => go(event, i)}
            >
              {[...one.parts].reverse().map(({ series: { key, slot }, value }) => (
                <i key={key} style={{ height: Math.max(1, (value / max) * PLOT - GAP), ...colorOf(slot) }} />
              ))}
            </button>
          ))}
          {week !== undefined && (
            <div className={styles.tip} aria-hidden="true" data-testid="week-tip" style={on < weeks.length / 2 ? { left: `calc(${((on + 1) / weeks.length) * 100}% + 4px)` } : { right: `calc(${((weeks.length - on) / weeks.length) * 100}% + 4px)` }}>
              <p>
                Week of {dayText(week.monday, now)}
                {on === weeks.length - 1 && ", so far"}
              </p>
              <dl>
                {week.parts.map(({ series: { key, name, slot }, value }) => (
                  <div key={key}>
                    <i style={colorOf(slot)} />
                    <dt>{measureText(measure, value)}</dt>
                    <dd>{name}</dd>
                  </div>
                ))}
                <div data-all="">
                  <i />
                  <dt>{measureText(measure, week.total)}</dt>
                  <dd>All</dd>
                </div>
              </dl>
            </div>
          )}
        </div>
        <div className={styles.names} style={columns} aria-hidden="true">
          {weeks.map(({ monday }, i) => (
            <span key={monday} data-label={i % every !== 0 ? undefined : i % (2 * every) === 0 ? "always" : "wide"}>
              {i % every === 0 && weekLabel(monday)}
            </span>
          ))}
        </div>
      </div>
      <Legend series={series} />
    </>
  );
}

function WeekTable({ chart: { weeks, series }, measure, now }: ChartProps): ReactElement {
  return (
    <>
      <div className={styles.wide}>
        <table className={`${styles.table} ${styles.weekTable}`}>
          <thead>
            <tr>
              <th scope="col">Week of</th>
              {series.map(({ key, name, slot }) => (
                <th key={key} scope="col" title={name} aria-label={name}>
                  <i style={colorOf(slot)} />
                  <span>{name}</span>
                </th>
              ))}
              <th scope="col">All</th>
            </tr>
          </thead>
          <tbody>
            {[...weeks].reverse().map(({ monday, parts, total }) => (
              <tr key={monday}>
                <th scope="row">{dayText(monday, now)}</th>
                {series.map(({ key }) => {
                  const part = parts.find((one) => one.series.key === key);
                  return <td key={key}>{part === undefined ? NONE : measureText(measure, part.value)}</td>;
                })}
                <td>
                  <b>{measureText(measure, total)}</b>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Legend series={series} className={styles.weekLegend} />
    </>
  );
}
