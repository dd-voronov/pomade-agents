// What became of a source at each step, with the time and tokens it took and the skill that did it.

import type { ReactElement } from "react";

import type { AnalysisResults } from "../../../shared/analysis-runs.ts";
import { durationText, tokensText } from "./format.ts";
import { stepsOf } from "./steps-model.ts";
import styles from "./Steps.module.css";

export function Steps({ results }: { results: AnalysisResults }): ReactElement {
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
          {stepsOf(results).map(({ name, gave, by, ms, tokens, at }) => (
            <tr key={name} data-at={at} data-testid="step">
              <td>
                {name}
                <small>{gave}</small>
              </td>
              <td className={styles.gave}>{gave}</td>
              <td>{by}</td>
              <td data-name="Time" title={ms === null ? "Not known" : undefined}>{ms === null ? "—" : durationText(ms)}</td>
              <td data-name="Tokens" title={tokens === null && by !== "The app" ? "Not known" : undefined}>{tokens === null ? "—" : tokensText(tokens)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
