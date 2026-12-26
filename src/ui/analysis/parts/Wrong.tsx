// The mark "wrong" of a piece of knowledge or a language find: a button, then a field for a note, then the note with Undo.

import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import type { Mark } from "../../../shared/analysis-runs.ts";
import { Button } from "../../core/Button.tsx";
import { FlagIcon } from "../../core/icons.tsx";
import styles from "./SessionResults.module.css";

/** As the backend takes it. */
const NOTE_MAX = 2000;

export interface MarkedItemProps {
  mark: Mark | null;
  /** Marks it, or takes the mark back; the new state shows at once. */
  onMark: (wrong: boolean, note: string) => void;
  /** Left of the button. */
  head: ReactNode;
  children: ReactNode;
  testId: string;
}

/** One find in its list, with its mark. */
export function MarkedItem({ mark, onMark, head, children, testId }: MarkedItemProps): ReactElement {
  const item = useRef<HTMLLIElement>(null);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const marked = mark !== null;
  /** What was pressed here is gone now: the focus goes to what stands in its place, and not to the page. */
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    item.current?.querySelector<HTMLElement>(marked ? "[data-undo]" : "[data-flag]")?.focus();
  }, [marked, asking]);

  const leave = (): void => {
    moved.current = true;
    setAsking(false);
  };
  return (
    <li ref={item} className={styles.item} data-wrong={marked ? "" : undefined} data-testid={testId}>
      <div className={styles.itemHead}>
        {head}
        {!marked && (
          <button type="button" className={styles.flag} title="Mark as wrong" aria-label="Mark as wrong" aria-expanded={asking} data-flag="" data-testid="mark-wrong" onClick={() => setAsking(!asking)}>
            <FlagIcon />
          </button>
        )}
      </div>
      {children}
      {asking && !marked && (
        <form
          className={styles.wrongForm}
          onSubmit={(event) => {
            event.preventDefault();
            leave();
            setNote("");
            onMark(true, note.trim());
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            // It closes the field, and nothing around it.
            event.preventDefault();
            event.stopPropagation();
            leave();
          }}
        >
          <input
            className={styles.input}
            autoFocus
            value={note}
            maxLength={NOTE_MAX}
            placeholder="What is wrong? You can leave this out"
            aria-label="What is wrong"
            data-testid="wrong-text"
            onChange={(event) => setNote(event.target.value)}
          />
          <Button type="submit" data-testid="wrong-save">
            Mark as wrong
          </Button>
          <Button onClick={leave}>Cancel</Button>
        </form>
      )}
      {mark !== null && (
        <p className={styles.wrongNote} data-testid="wrong-note">
          <FlagIcon size={12} />
          <span>
            <b>Marked as wrong</b>
            {mark.note !== null && `: ${mark.note}`}{" "}
            <button
              type="button"
              className={styles.link}
              data-undo=""
              data-testid="wrong-undo"
              onClick={() => {
                moved.current = true;
                onMark(false, "");
              }}
            >
              Undo
            </button>
          </span>
        </p>
      )}
    </li>
  );
}
