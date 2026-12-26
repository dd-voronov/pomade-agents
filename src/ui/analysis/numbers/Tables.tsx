// The tables of the Numbers page: by project, and, until asked for only their names, by model, agent and tool.

import { useState, type ReactElement, type ReactNode } from "react";

import type { Cost, NumbersAnswer } from "../../../shared/numbers.ts";
import { ChevronIcon } from "../../core/icons.tsx";
import { anyTokens, costText, numberText } from "../parts/format.ts";
import { Tokens } from "../parts/Tokens.tsx";
import styles from "./Numbers.module.css";
import { NONE, measureText, projectNameOf, shownValue, slotOf, toolRows, unpricedTitle, valueOf, wordsText, type Measure } from "./numbers-model.ts";
import type { Slots } from "./slots.ts";
import { colorOf } from "./Weeks.tsx";

const NOTHING = "No session in this time.";

interface Cell {
  text: ReactNode;
  title?: string | undefined;
}

const costCell = (cost: Cost): Cell => ({ text: cost.costUsd === null ? NONE : costText(cost.costUsd), title: unpricedTitle(cost) });

export interface ProjectsProps {
  rows: NumbersAnswer["projects"];
  measure: Measure;
  slots: Slots;
  names: ReadonlyMap<string, string> | null;
}

/** The projects, those with the most of the chosen total first. */
export function Projects({ rows, measure, slots, names }: ProjectsProps): ReactElement {
  const sorted = [...rows].sort((a, b) => valueOf(measure, b) - valueOf(measure, a));
  return (
    <section className={styles.section} data-testid="projects">
      <h2>By project</h2>
      {rows.length === 0 ? (
        <p className={styles.nothing}>{NOTHING}</p>
      ) : (
        <table className={`${styles.table} ${styles.projects}`}>
          <thead>
            <tr>
              <th scope="col">Project</th>
              <th scope="col">Cost</th>
              <th scope="col">Agent work</th>
              <th scope="col">Messages</th>
              <th scope="col" className={styles.wordsColumn}>
                Words
              </th>
              <th scope="col">Sessions</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => {
              const name = projectNameOf(row.project, names);
              return (
                <tr key={row.project}>
                  <th scope="row">
                    <span className={styles.key}>
                      <i style={colorOf(slotOf(row.project, slots))} />
                      <span title={name}>{name}</span>
                    </span>
                  </th>
                  <td title={unpricedTitle(row)}>{costCell(row).text}</td>
                  <td>{shownValue("work", row)}</td>
                  <td>{shownValue("effort", row)}</td>
                  <td className={styles.wordsColumn}>{wordsText(row)}</td>
                  <td>{numberText(row.sessions)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function Splits({ answer: { models, agents, tools } }: { answer: NumbersAnswer }): ReactElement {
  return (
    <section className={styles.splits}>
      <Split name="By model" testId="by-model">
        <SplitTable
          head={["Model", "Cost", "Tokens", "Sessions"]}
          rows={models.map((row) => ({
            name: row.model ?? "Not told by model",
            cells: [costCell(row), { text: anyTokens(row.tokens) ? <Tokens of={row.tokens} /> : NONE }, { text: numberText(row.sessions) }],
          }))}
        />
      </Split>
      <Split name="By agent" testId="by-agent">
        <SplitTable
          head={["Agent", "Cost", "Tokens", "Agent work", "Sessions"]}
          rows={agents.map((row) => ({ name: row.agent, cells: [costCell(row), { text: <Tokens of={row.tokens} /> }, { text: shownValue("work", row) }, { text: numberText(row.sessions) }] }))}
        />
      </Split>
      <Split name="By tool" testId="by-tool">
        <SplitTable
          head={["Tool", "Calls", "Time"]}
          titles={{ Time: "With the waits for a permission or an answer" }}
          rows={toolRows(tools).map(({ name, calls, ms }) => ({ name, cells: [{ text: numberText(calls) }, { text: measureText("work", ms) }] }))}
        />
      </Split>
    </section>
  );
}

function Split({ name, testId, children }: { name: string; testId: string; children: ReactNode }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <div className={styles.split}>
      <button type="button" aria-expanded={open} data-testid={testId} onClick={() => setOpen(!open)}>
        <span className={styles.chevron}>
          <ChevronIcon size={12} />
        </span>
        {name}
      </button>
      {open && children}
    </div>
  );
}

interface SplitTableProps {
  head: readonly [string, ...string[]];
  /** Tooltips of columns. */
  titles?: Readonly<Record<string, string>>;
  rows: readonly { name: string; cells: readonly Cell[] }[];
}

function SplitTable({ head, titles = {}, rows }: SplitTableProps): ReactElement {
  if (rows.length === 0) return <p className={styles.nothing}>{NOTHING}</p>;
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          {head.map((name) => (
            <th key={name} scope="col" title={titles[name]} data-column={name}>
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ name, cells }) => (
          <tr key={name}>
            <th scope="row" title={name}>
              {name}
            </th>
            {cells.map(({ text, title }, i) => (
              <td key={head[i + 1]} title={title}>
                {text}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
