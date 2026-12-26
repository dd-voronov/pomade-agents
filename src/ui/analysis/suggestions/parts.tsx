// Small parts of the cards: how strong a proof is, a quote, the link to a session, and where the keys go when a card leaves its list.

import type { ReactElement } from "react";

import type { Session } from "../../../shared/sessions.ts";
import type { Strength } from "../../../shared/suggestions.ts";
import { useOpenTarget } from "../../core/open-target.ts";
import { rowName } from "../../sessions/table-model.ts";
import { dayText } from "../parts/format.ts";
import { STRENGTH_LABELS } from "./model.ts";
import styles from "./Suggestions.module.css";

/** Three bars and a word. */
export function ProofStrength({ strength }: { strength: Strength }): ReactElement {
  return (
    <span className={styles.strength} data-strength={strength}>
      <svg width="12" height="10" viewBox="0 0 12 10" aria-hidden="true">
        <rect x="0" y="6" width="3" height="4" rx=".75" />
        <rect x="4.5" y="3" width="3" height="7" rx=".75" />
        <rect x="9" y="0" width="3" height="10" rx=".75" />
      </svg>
      {STRENGTH_LABELS[strength]}
    </span>
  );
}

export function Quote({ title, children }: { title?: string; children: string }): ReactElement {
  return (
    <blockquote className={styles.quote} title={title}>
      “{children}”
    </blockquote>
  );
}

export interface SessionLinkProps {
  id: string;
  /** The sessions the app knows. */
  known: ReadonlyMap<string, Session>;
  /** What to call one the app does not know. */
  name?: string;
  /** Beside it: when something was said; `null`: not known. Absent: no date. */
  date?: string | null;
  /** Open it with what the analysis found in it. */
  results?: boolean;
  now: Date;
}

export function SessionLink({ id, known, name, date, results = false, now }: SessionLinkProps): ReactElement {
  const open = useOpenTarget();
  const session = known.get(id);
  const text = session === undefined ? (name ?? `Session ${id.slice(0, 8)}`) : rowName(session).text;
  return (
    <span className={styles.from}>
      <button type="button" className={styles.link} title={`Open “${text}”`} data-testid="session-link" onClick={() => open({ kind: "session", id, ...(results ? { results } : {}) })}>
        {text}
      </button>
      {date !== undefined && <span className={styles.faint}>{dayText(date, now)}</span>}
    </span>
  );
}

/** Before `from` leaves the list: the keys go on at the next one, else the one before, else the list. */
export function focusNext(from: HTMLElement | null): void {
  const list = from?.closest<HTMLElement>("[data-list]");
  if (from === null || list === null || list === undefined) return;
  const others = [...list.querySelectorAll<HTMLElement>("[data-landing]")].filter((one) => !from.contains(one));
  const next = others.find((one) => (from.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) ?? others.at(-1) ?? list;
  next.focus({ preventScroll: true });
}
