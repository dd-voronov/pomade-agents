// Under the text of a piece of knowledge: its reason, what was refused, and that it was said for one occasion only.

import type { ReactElement } from "react";

import type { Grounds } from "../../../shared/analysis-runs.ts";
import styles from "./GroundsText.module.css";

/** Nothing for a piece that has none of them. */
export function GroundsText({ of: { why, refused, once }, className = "" }: { of: Grounds; className?: string | undefined }): ReactElement | null {
  if (why === null && refused.length === 0 && !once) return null;
  return (
    <div className={`${styles.grounds} ${className}`} data-testid="grounds">
      {why !== null && (
        <p>
          <b>Why:</b> {why}
        </p>
      )}
      {refused.map((one) => (
        <p key={one}>
          <b>Refused:</b> {one}
        </p>
      ))}
      {once && (
        <p>
          <b>For one occasion only</b>
        </p>
      )}
    </div>
  );
}
