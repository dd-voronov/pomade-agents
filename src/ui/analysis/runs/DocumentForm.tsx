// The two questions about a document the user dropped: for whom it was and in what situation. Both can be left out.

import { useState, type FormEvent, type ReactElement } from "react";

import { Button } from "../../core/Button.tsx";
import { DocIcon } from "../../core/icons.tsx";
import styles from "./runs.module.css";

const WHOM = ["A friend", "Someone I work with", "A client", "A stranger"];

export interface DocumentFormProps {
  name: string;
  /** How many more wait to be asked about. */
  more: number;
  /** Resolves true once it was added; else the form stays with what was typed. */
  onAdd: (answers: { for?: string; situation?: string }) => Promise<boolean>;
  onCancel: () => void;
}

export function DocumentForm({ name, more, onAdd, onCancel }: DocumentFormProps): ReactElement {
  const [whom, setWhom] = useState("");
  const [situation, setSituation] = useState("");
  const [adding, setAdding] = useState(false);
  const add = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (adding) return;
    setAdding(true);
    const [forWhom, where] = [whom.trim(), situation.trim()];
    if (!(await onAdd({ ...(forWhom === "" ? {} : { for: forWhom }), ...(where === "" ? {} : { situation: where }) }))) setAdding(false);
  };
  return (
    <form
      className={styles.form}
      aria-label={`Add ${name}`}
      data-testid="doc-form"
      onSubmit={(event) => void add(event)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !adding) onCancel();
      }}
    >
      <p>
        <DocIcon size={14} />
        <b title={name}>{name}</b>
        {more > 0 && <span>and {more} more after it</span>}
      </p>
      <label>
        <span>For whom was it?</span>
        <input className={styles.input} autoFocus value={whom} list="runs-whom" placeholder="A client, a friend…" data-testid="doc-for" onChange={(event) => setWhom(event.target.value)} />
      </label>
      <datalist id="runs-whom">
        {WHOM.map((one) => (
          <option key={one} value={one} />
        ))}
      </datalist>
      <label>
        <span>In what situation?</span>
        <input className={styles.input} value={situation} placeholder="An offer after the first call…" data-testid="doc-situation" onChange={(event) => setSituation(event.target.value)} />
      </label>
      <div className={styles.formEnd}>
        <span>You can leave both out. It is read for your language only.</span>
        <Button disabled={adding} data-testid="doc-cancel" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" kind="primary" aria-disabled={adding} data-testid="doc-add">
          {adding ? "Adding…" : "Add"}
        </Button>
      </div>
    </form>
  );
}
