// The live-state mark: a red disc with "!" for Needs you, a smaller amber dot for Waiting, a spinner while
// Working, a grey ring for Idle, nothing for Closed. Each has its own shape, so none rests on its colour
// alone, and all are round, so none reads as a status's square. Every surface that shows a
// live state uses it — Live now's rows, the Sessions tab's.

import type { ReactElement } from "react";

import { LIVE_LABELS, type ShownLiveState } from "./live.ts";
import styles from "./LiveMark.module.css";

export function LiveMark({ state, title }: { state: ShownLiveState; title?: string }): ReactElement {
  return (
    <span className={styles.mark} data-state={state} data-testid="live-mark" role="img" aria-label={LIVE_LABELS[state]} title={title ?? LIVE_LABELS[state]}>
      {state === "needs-you" && (
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M6 3v3.4M6 8.9v.01" />
        </svg>
      )}
    </span>
  );
}
