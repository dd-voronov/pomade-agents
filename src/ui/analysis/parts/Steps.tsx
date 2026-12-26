// What became of a source at each step, with the time and tokens it took and the skill that did it. The numbers of a session's merge lead to its
// pieces in the Graph, its language finds are read here.

import { useState, type ReactElement } from "react";

import type { AnalysisResults } from "../../../shared/analysis-runs.ts";
import { useOpenTarget } from "../../core/open-target.ts";
import type { MarkIt } from "../data/useMarking.ts";
import { durationText } from "./format.ts";
import { LanguagePopup } from "./LanguagePopup.tsx";
import { stepsOf, type MergePart, type StepRow } from "./steps-model.ts";
import styles from "./Steps.module.css";
import { Tokens } from "./Tokens.tsx";

export interface StepsProps {
  results: AnalysisResults;
  /** The source, as the page calls it. */
  title: string;
  mark: MarkIt;
  /** The Graph opens in a tab of its own, and the page stays. */
  apart?: boolean;
}

const MORE: Record<NonNullable<MergePart["outcome"]>, string> = {
  new: "",
  repeat: ". Known before, and added there as proof",
  replaces: ". What took the place of an older piece",
  contradicts: ". What says the opposite of another piece",
};

export function Steps({ results, title, mark, apart = false }: StepsProps): ReactElement {
  const open = useOpenTarget();
  const [reading, setReading] = useState<HTMLElement | null>(null);
  const rows = stepsOf(results);
  const finds = rows.find((row) => row.finds !== undefined)?.finds;

  const part = ({ outcome, count, text, rest }: MergePart): ReactElement => {
    const words = (
      <>
        {text}
        {rest !== "" && <span className={styles.rest}>{rest}</span>}
      </>
    );
    if (outcome === null) return words;
    return (
      <button
        type="button"
        className={styles.link}
        title={`Show ${count === 1 ? "it" : "them"} in the Graph${apart ? ", in a tab of its own" : ""}${MORE[outcome]}`}
        data-testid={`gave-${outcome}`}
        onClick={() => open({ kind: "graph", session: results.item.source.id, outcome, apart })}
      >
        {words}
      </button>
    );
  };
  const gaveOf = ({ gave, merged, finds }: StepRow): ReactElement => {
    if (merged !== undefined) {
      return (
        <>
          {merged.map((one, i) => (
            <span key={one.outcome}>
              {i > 0 && " · "}
              {part(one)}
            </span>
          ))}
        </>
      );
    }
    if (finds === undefined) return <>{gave}</>;
    return (
      <button type="button" className={styles.link} title="Read them here" aria-haspopup="dialog" aria-expanded={reading !== null} data-testid="gave-language" onClick={(event) => setReading(event.currentTarget)}>
        {gave}
      </button>
    );
  };
  return (
    <div className={styles.room}>
      <table className={styles.steps} data-testid="steps">
        <thead>
          <tr>
            <th scope="col">Step</th>
            <th scope="col" className={styles.gave}>
              Gave
            </th>
            <th scope="col">Done by</th>
            <th scope="col">Time</th>
            <th scope="col">Tokens</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const { name, by, on, ms, tokens, at } = row;
            return (
              <tr key={name} data-at={at} data-testid="step">
                <td>
                  {name}
                  <small>{gaveOf(row)}</small>
                </td>
                <td className={styles.gave}>{gaveOf(row)}</td>
                <td className={styles.by}>
                  {by}
                  {on !== "" && (
                    <span className={styles.on}>
                      <i> · </i>
                      {on}
                    </span>
                  )}
                </td>
                <td data-name="Time" title={ms === null ? "Not known" : undefined}>{ms === null ? "—" : durationText(ms)}</td>
                <td data-name="Tokens" title={tokens === null && by !== "The app" ? "Not known" : undefined}>{tokens === null ? "—" : <Tokens of={tokens} />}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {reading !== null && finds !== undefined && <LanguagePopup anchor={reading} title={title} finds={finds} mark={mark} onClose={() => setReading(null)} />}
    </div>
  );
}
