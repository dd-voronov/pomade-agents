// The finds in the user's language in one session, over the page that tells how many there are: to be read, marked and copied.

import type { ReactElement } from "react";

import type { LanguageFind } from "../../../shared/analysis-runs.ts";
import { CloseIcon } from "../../core/icons.tsx";
import { Popup } from "../../core/Popup.tsx";
import type { MarkIt } from "../data/useMarking.ts";
import { countText } from "./format.ts";
import { LanguageItem } from "./LanguageItem.tsx";
import styles from "./LanguagePopup.module.css";

const WIDTH = 620;

export interface LanguagePopupProps {
  anchor: HTMLElement;
  /** Whose finds they are. */
  title: string;
  finds: readonly LanguageFind[];
  mark: MarkIt;
  onClose: () => void;
}

export function LanguagePopup({ anchor, title, finds, mark, onClose }: LanguagePopupProps): ReactElement {
  return (
    <Popup anchor={anchor} label={`Language in ${title}`} width={WIDTH} testId="language-popup" onClose={onClose}>
      <div className={styles.popup}>
        <header className={styles.head}>
          <h2 title={title}>{title}</h2>
          <span>{countText(finds.length, "language find")}</span>
          <button
            type="button"
            className={styles.close}
            title="Close (Esc)"
            aria-label="Close"
            data-testid="language-close"
            onClick={() => {
              onClose();
              anchor.focus();
            }}
          >
            <CloseIcon />
          </button>
        </header>
        <ul className={styles.list} tabIndex={0} data-first="" aria-label="Language finds" data-testid="language-list">
          {finds.map((find) => (
            <LanguageItem key={find.id} find={find} times={null} copies onMark={(to) => mark({ kind: "language", id: find.id }, to, find.mark)} />
          ))}
        </ul>
      </div>
    </Popup>
  );
}
