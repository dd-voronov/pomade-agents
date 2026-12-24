// The bulk bar (ARCHITECTURE §2.7 "Selecting several"): while rows are checked it takes the toolbar's
// place — "N selected", Set status with the five statuses, Kind, which opens its menu, Clear. Bulk sets no
// note. Another bulk action is one more button after Kind. In a
// narrow tab the buttons take a line of their own, and in a narrower one the statuses' words leave.

import type { ReactElement } from "react";
import { SESSION_STATUSES, type SessionStatus } from "pomade-kit/protocol";

import { CaretIcon } from "../core/icons.tsx";
import { Checkbox } from "./Checkbox.tsx";
import { StatusMark } from "./StatusGroup.tsx";
import { STATUS_LABELS, STATUS_SHORT_LABELS, statusKey } from "./table-model.ts";
import styles from "./BulkBar.module.css";

export interface BulkBarProps {
  count: number;
  onSetStatus: (status: SessionStatus) => void;
  /** Open the Kind menu under `anchor`, the button's box. */
  onOpenKind: (anchor: DOMRect) => void;
  kindOpen: boolean;
  onClear: () => void;
}

export function BulkBar({ count, onSetStatus, onOpenKind, kindOpen, onClear }: BulkBarProps): ReactElement {
  const them = count === 1 ? "the checked session" : `the ${count} checked sessions`;
  return (
    <div className={styles.box}>
      <div className={styles.bar} role="toolbar" aria-label="Checked sessions" data-testid="bulk-bar">
        <div className={styles.head}>
          <Checkbox checked label="Clear the checks" testId="bulk-clear-box" onToggle={onClear} />
          <span className={styles.count} data-testid="bulk-count">
            {count} selected
          </span>
        </div>
        <div className={styles.actions}>
          <span className={styles.label}>Set status</span>
          {SESSION_STATUSES.map((status) => (
            <button
              key={status}
              type="button"
              className={styles.button}
              title={`Set ${them} to ${STATUS_LABELS[status]} (${statusKey(status)})`}
              aria-label={STATUS_LABELS[status]}
              data-testid={`bulk-status-${status}`}
              onClick={() => onSetStatus(status)}
            >
              <StatusMark status={status} />
              <span className={styles.buttonLabel}>{STATUS_SHORT_LABELS[status]}</span>
            </button>
          ))}
          <span className={styles.divider} />
          <button
            type="button"
            className={styles.button}
            aria-haspopup="menu"
            aria-expanded={kindOpen}
            title={`Change the kind of ${them}`}
            data-testid="bulk-kind"
            onClick={(event) => onOpenKind(event.currentTarget.getBoundingClientRect())}
          >
            Kind
            <CaretIcon size={12} />
          </button>
        </div>
        <button type="button" className={`${styles.button} ${styles.clear}`} title="Clear the checks (Esc)" data-testid="bulk-clear" onClick={onClear}>
          Clear
        </button>
      </div>
    </div>
  );
}
