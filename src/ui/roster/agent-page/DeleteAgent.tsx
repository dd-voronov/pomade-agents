// The question before an agent is deleted, under the page's ⋯ button: what goes, what stays, Delete and
// Cancel. It stays open while the agent is deleted, and says why when it was not.

import { useState, type ReactElement } from "react";

import type { RosterEntry } from "../../../shared/roster.ts";
import { Button } from "../../core/Button.tsx";
import { Popup } from "../../core/Popup.tsx";
import styles from "./DeleteAgent.module.css";

const WIDTH = 360;

export interface DeleteAgentProps {
  entry: RosterEntry;
  anchor: HTMLElement;
  /** Deletes it; resolves with why it was not, or `null` once it is gone. */
  remove: () => Promise<string | null>;
  onClose: () => void;
}

export function DeleteAgent({ entry, anchor, remove, onClose }: DeleteAgentProps): ReactElement {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const close = (): void => {
    if (!busy) onClose();
  };
  return (
    <Popup anchor={anchor} label={`Delete ${entry.name}`} width={WIDTH} testId="delete-agent" onClose={close}>
      <div className={styles.body}>
        <h2 title={entry.name}>Delete {entry.name}?</h2>
        <p>
          Its folder <code>{entry.profile?.configDir}</code> goes to the Trash. Its profile, its alias in <code>~/.zshrc</code> and its project connections are deleted.
        </p>
        <p>Its sessions stay in Sessions, but can’t be resumed.</p>
        {problem !== null && (
          <p className={styles.problem} role="alert" data-testid="delete-agent-problem">
            {problem}
          </p>
        )}
        <div className={styles.buttons}>
          <Button
            data-first=""
            disabled={busy}
            data-testid="delete-agent-cancel"
            onClick={() => {
              onClose();
              anchor.focus();
            }}
          >
            Cancel
          </Button>
          <Button
            kind="danger"
            disabled={busy}
            data-testid="delete-agent-confirm"
            onClick={() => {
              setBusy(true);
              setProblem(null);
              void remove().then((why) => {
                setBusy(false);
                setProblem(why);
              });
            }}
          >
            {busy ? "Deleting…" : "Delete agent"}
          </Button>
        </div>
      </div>
    </Popup>
  );
}
