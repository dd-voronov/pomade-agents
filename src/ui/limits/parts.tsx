// The pieces every view of the limits is made of: a bar of the share used, an account in short, how old
// the reading is, and the button that has it read again.

import type { ReactElement } from "react";

import { RefreshIcon } from "../core/icons.tsx";
import type { LimitAccount, LimitsAnswer, LimitWindow } from "../../shared/limits.ts";
import { agoText, briefOf, toneOf, usedOf, type LimitTone } from "./limits-model.ts";
import styles from "./Limits.module.css";

export function LimitBar({ window, known }: { window: LimitWindow; known: boolean }): ReactElement {
  const tone: LimitTone = known ? toneOf(window) : "off";
  return (
    <span className={styles.bar} data-tone={tone}>
      <i style={{ width: `${usedOf(window)}%` }} />
    </span>
  );
}

/** "23% left · 3 d", or one word where no number stands. */
export function AccountBrief({ account, now, testId }: { account: LimitAccount; now: Date; testId: string }): ReactElement {
  const { tone, share, time, tip } = briefOf(account, now);
  if (tone === "off") {
    return (
      <span className={styles.brief} data-tone="off" data-testid={testId}>
        {share}
      </span>
    );
  }
  return (
    <span className={styles.brief} data-tone={tone} title={tip ?? undefined} data-testid={testId}>
      <b>{share}</b>
      {time !== null && <span data-fit="time"> · {time}</span>}
    </span>
  );
}

/** When the limits were last read, `prefix` before it; "Reading…" while they are; nothing with no account to read. */
export function LimitsAge({ answer, now, prefix = "" }: { answer: LimitsAnswer | null; now: Date; prefix?: string }): ReactElement {
  const reading = answer === null || answer.reading;
  const at = answer === null || answer.accounts.length === 0 ? null : answer.checkedAt;
  const text = reading ? "Reading…" : at === null ? "" : `${prefix}${agoText(at, now)}`;
  return (
    <span className={styles.age} data-testid="limits-age">
      {text}
    </span>
  );
}

export function RefreshButton({ answer, onRefresh }: { answer: LimitsAnswer | null; onRefresh: () => void }): ReactElement {
  const reading = answer?.reading === true;
  return (
    <button type="button" className={styles.refresh} data-reading={reading ? "" : undefined} title="Read the limits now" aria-label="Read the limits now" data-testid="limits-refresh" onClick={onRefresh}>
      <RefreshIcon size={14} />
    </button>
  );
}
