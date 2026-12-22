// The limits in the Live now panel (ARCHITECTURE §3.9): a section under the list, above the Background
// line. It folds as a whole — remembered on this Mac — and each account in it folds on its own and
// starts folded: in short, then with a line per limit.

import { useState, type ReactElement } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { ChevronIcon } from "../core/icons.tsx";
import { readingKnown, type LimitAccount, type LimitsAnswer, type LimitWindow } from "../../shared/limits.ts";
import { noAccounts, planText, readText, timeLeft, toneOf, usedOf, windowShort, windowTip } from "./limits-model.ts";
import { AccountBrief, LimitBar, LimitsAge, RefreshButton } from "./parts.tsx";
import { useLimits } from "./useLimits.ts";
import shared from "./Limits.module.css";
import styles from "./LimitsFooter.module.css";

const STORAGE_KEY = "pomade-agents.limits.folded";

function storedOpen(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "true";
  } catch {
    return true;
  }
}

function WindowLine({ window, known, now }: { window: LimitWindow; known: boolean; now: Date }): ReactElement {
  const left = !known ? "unknown" : window.resetsAt === null ? (window.usedPercent > 0 ? "" : "not started") : timeLeft(window.resetsAt, now);
  return (
    <div className={styles.window} data-tone={known ? toneOf(window) : "off"} title={known ? windowTip(window, now) : undefined} data-testid="limit-window" data-window={window.id}>
      <span className={styles.label}>{windowShort(window)}</span>
      <LimitBar window={window} known={known} />
      <span className={styles.used}>
        <span className={shared.percent}>{usedOf(window)}%</span> used
      </span>
      <span className={styles.left}>{left}</span>
    </div>
  );
}

/** What stands at the right of an unfolded account: its plan, or when it was last read once that matters. */
function unfoldedText(account: LimitAccount, now: Date): string {
  if (account.state === "pending") return "reading…";
  if (account.readAt === null) return "could not read";
  return account.state === "unreadable" || !readingKnown(account, now) ? `last read ${readText(account.readAt, now)}` : planText(account);
}

function Account({ account, now }: { account: LimitAccount; now: Date }): ReactElement {
  const [open, setOpen] = useState(false);
  const known = readingKnown(account, now);
  return (
    <div data-testid="limits-account" data-account={account.id}>
      <button type="button" className={styles.account} aria-expanded={open} data-testid="limits-account-toggle" onClick={() => setOpen(!open)}>
        <span className={shared.chevron}>
          <ChevronIcon size={12} />
        </span>
        <span className={styles.name} title={account.name}>
          {account.name}
        </span>
        <span className={shared.spacer} />
        {open ? (
          <span className={shared.plan} data-testid="limits-plan">
            {unfoldedText(account, now)}
          </span>
        ) : (
          <AccountBrief account={account} now={now} testId="limits-brief" />
        )}
      </button>
      {open && account.windows.map((window) => <WindowLine key={window.id} window={window} known={known} now={now} />)}
    </div>
  );
}

function noneText(answer: LimitsAnswer | null): string {
  switch (noAccounts(answer).state) {
    case "reading":
      return "Reading the limits…";
    case "problem":
      return answer?.problem ?? "";
    case "unknown":
      return "The limits could not be read.";
    case "signed-out":
      return "No agent is signed in.";
  }
}

export function LimitsFooter({ host, now }: { host: HostClient; now: Date }): ReactElement {
  const { answer, refresh } = useLimits(host);
  const [open, setOpen] = useState(storedOpen);
  const accounts = answer?.accounts ?? [];
  const toggle = (): void => {
    setOpen(!open);
    try {
      localStorage.setItem(STORAGE_KEY, String(open));
    } catch {
      // Not remembered; the choice holds until the frame reloads.
    }
  };
  return (
    <section className={styles.section} aria-label="Limits" data-testid="limits-footer">
      <div className={shared.head}>
        <button type="button" className={styles.toggle} aria-expanded={open} data-testid="limits-toggle" onClick={toggle}>
          <span className={shared.chevron}>
            <ChevronIcon size={12} />
          </span>
          <span className={shared.sectionTitle}>Limits</span>
        </button>
        <span className={shared.spacer} />
        <LimitsAge answer={answer} now={now} />
        <RefreshButton answer={answer} onRefresh={refresh} />
      </div>
      {open && (
        <div className={styles.list}>
          {accounts.map((account) => (
            <Account key={account.id} account={account} now={now} />
          ))}
          {accounts.length === 0 && (
            <div className={styles.none} data-testid="limits-none">
              {noneText(answer)}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
