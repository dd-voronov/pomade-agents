// The mark "wrong" of a piece of knowledge or a language find: a button, then a field for a note, then the note with Undo.

import { useEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";

import type { Mark } from "../../../shared/analysis-runs.ts";
import { Button } from "../../core/Button.tsx";
import { FlagIcon } from "../../core/icons.tsx";
import styles from "./Finds.module.css";

/** As the backend takes it. */
const NOTE_MAX = 2000;

/** Marks it, or takes the mark back with `null`; the new state shows at once. */
export type OnMark = (mark: Mark | null) => void;

export interface Wrong<E extends HTMLElement> {
  /** What holds the three below: the focus stays in it. */
  root: RefObject<E>;
  /** Of the button that opens the field. */
  flag: { "aria-expanded": boolean; "data-flag": ""; "data-testid": string; onClick: () => void };
  /** The field, while it is asked for. */
  form: ReactElement | null;
  /** What was said, once it is marked. */
  note: ReactElement | null;
}

/** `noteClass`: another look of the note. */
export function useWrong<E extends HTMLElement>(mark: Mark | null, onMark: OnMark, noteClass = styles.note): Wrong<E> {
  const root = useRef<E>(null);
  const [asking, setAsking] = useState(false);
  const [text, setText] = useState("");
  const marked = mark !== null;
  /** What was pressed here is gone now, or goes once the change is refused: the focus goes to what stands in its place, and not to the page. */
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current || document.activeElement !== document.body) return;
    root.current?.querySelector<HTMLElement>(marked ? "[data-undo]" : "[data-flag]")?.focus();
  }, [marked, asking]);

  const leave = (): void => {
    moved.current = true;
    setAsking(false);
  };
  const form = asking && !marked && (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        leave();
        setText("");
        onMark({ note: text.trim() === "" ? null : text.trim(), markedAt: new Date().toISOString() });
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
        value={text}
        maxLength={NOTE_MAX}
        placeholder="What is wrong? You can leave this out"
        aria-label="What is wrong"
        data-testid="wrong-text"
        onChange={(event) => setText(event.target.value)}
      />
      <Button type="submit" data-testid="wrong-save">
        Mark as wrong
      </Button>
      <Button onClick={leave}>Cancel</Button>
    </form>
  );
  const note = marked && (
    <p className={noteClass} data-testid="wrong-note">
      <FlagIcon size={12} />
      <span>
        <b>Marked as wrong</b>
        {mark.note !== null && `: ${mark.note}`}{" "}
        <button
          type="button"
          className={styles.undo}
          data-undo=""
          data-testid="wrong-undo"
          onClick={() => {
            moved.current = true;
            onMark(null);
          }}
        >
          Undo
        </button>
      </span>
    </p>
  );
  return { root, flag: { "aria-expanded": asking, "data-flag": "", "data-testid": "mark-wrong", onClick: () => setAsking(!asking) }, form: form || null, note: note || null };
}

export interface MarkedItemProps {
  mark: Mark | null;
  onMark: OnMark;
  /** Left of the button. */
  head: ReactNode;
  children: ReactNode;
  testId: string;
}

/** One find in its list, with its mark. */
export function MarkedItem({ mark, onMark, head, children, testId }: MarkedItemProps): ReactElement {
  const { root, flag, form, note } = useWrong<HTMLLIElement>(mark, onMark);
  return (
    <li ref={root} className={styles.item} data-wrong={mark === null ? undefined : ""} data-testid={testId}>
      <div className={styles.head}>
        {head}
        {mark === null && (
          <button type="button" className={styles.flag} title="Mark as wrong" aria-label="Mark as wrong" {...flag}>
            <FlagIcon />
          </button>
        )}
      </div>
      {children}
      {form}
      {note}
    </li>
  );
}
