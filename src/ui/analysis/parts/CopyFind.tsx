// The copy icon of a language find, left of its flag.

import type { ReactElement } from "react";

import { CheckIcon, CopyIcon } from "../../core/icons.tsx";
import { copyLabel, useCopy } from "../../core/useCopy.ts";
import styles from "./Finds.module.css";

export function CopyFind({ text, label: idle }: { text: string; label: string }): ReactElement {
  const { outcome, copy } = useCopy(text);
  const label = copyLabel(outcome, idle);
  return (
    <button type="button" className={styles.copy} title={label} aria-label={label} data-outcome={outcome ?? undefined} data-testid="copy-find" onClick={copy}>
      {outcome === "copied" ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
      {outcome !== null && <span role="status">{label}</span>}
    </button>
  );
}
